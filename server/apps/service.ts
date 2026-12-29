import { createHash, randomBytes } from 'node:crypto';
import type { ConnectedApp } from '../../shared/apps.js';
import type { Db } from '../db.js';
import type { MessageRow } from '../team/store.js';
import { TeamError, type TeamService } from '../team/service.js';

/*
 * Other programs on this computer can write to chosen bots over MCP (docs/OTHER-APPS.md). They are
 * never the owner: a bot sees who wrote, and they can approve, change and read nothing else.
 */

const MAX_APPS = 10;
/** Also what ends a loop when a bot's own CLI has this server among its settings. */
const PER_HOUR = 30;
const MAX_OPEN = 5;
const MAX_WAIT_S = 50;
const HOUR = 3_600_000;

interface AppRow {
  id: number;
  project_id: number;
  name: string;
  bots_json: string;
  created_at: string;
  used_at: string | null;
}
const hash = (key: string) => createHash('sha256').update(key).digest('hex');
const botsOf = (app: AppRow) => JSON.parse(app.bots_json) as number[];

export const APP_TOOLS = [
  {
    name: 'list_bots',
    description: 'The bots of a ProjectBot project that you may write to, and what each is for.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'send_message',
    description:
      'Asks a bot something or gives it work. It knows nothing of your conversation, so say all it needs. Returns a messageId at once; read the answer with check_message. The bot treats you as another program, not as its owner.',
    inputSchema: {
      type: 'object',
      properties: {
        bot: { type: 'string', description: 'A name from list_bots' },
        text: { type: 'string' },
      },
      required: ['bot', 'text'],
      additionalProperties: false,
    },
  },
  {
    name: 'check_message',
    description:
      'How far a message of yours is, and the answer once there is one. With waitSeconds it returns as soon as the work is over. Work can take many minutes.',
    inputSchema: {
      type: 'object',
      properties: {
        messageId: { type: 'integer' },
        waitSeconds: { type: 'integer', minimum: 0, maximum: MAX_WAIT_S },
      },
      required: ['messageId'],
      additionalProperties: false,
    },
  },
];

export class ConnectedApps {
  constructor(
    private readonly db: Db,
    private readonly team: TeamService,
    private readonly clock: () => number = Date.now,
  ) {}

  // ---- The owner's side ----

  list(projectId: number): ConnectedApp[] {
    return (
      this.db
        .prepare('SELECT * FROM team_apps WHERE project_id = ? ORDER BY id')
        .all(projectId) as unknown as AppRow[]
    ).map((a) => this.view(a));
  }

  create(projectId: number, name: string, bots: number[]): { app: ConnectedApp; key: string } {
    if (this.list(projectId).length >= MAX_APPS)
      throw new TeamError(409, `A project can have ${MAX_APPS} other apps`);
    this.check(projectId, null, name, bots);
    const key = newKey();
    const { lastInsertRowid } = this.db
      .prepare(
        'INSERT INTO team_apps (project_id, name, key_hash, bots_json, created_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(projectId, name, hash(key), JSON.stringify(bots), this.at());
    return { app: this.view(this.row(Number(lastInsertRowid))), key };
  }

  update(id: number, name: string, bots: number[]): ConnectedApp {
    const app = this.row(id);
    this.check(app.project_id, id, name, bots);
    this.db
      .prepare('UPDATE team_apps SET name = ?, bots_json = ? WHERE id = ?')
      .run(name, JSON.stringify(bots), id);
    this.team.cancelFromApp(id, bots);
    return this.view(this.row(id));
  }

  /** The key before stops working at once, and what it sent and nobody began is withdrawn. */
  renew(id: number): { app: ConnectedApp; key: string } {
    const app = this.row(id);
    const key = newKey();
    this.db.prepare('UPDATE team_apps SET key_hash = ? WHERE id = ?').run(hash(key), id);
    this.team.cancelFromApp(id, []);
    return { app: this.view(app), key };
  }

  remove(id: number): void {
    this.row(id);
    this.db.prepare('DELETE FROM team_apps WHERE id = ?').run(id);
    this.team.cancelFromApp(id, []);
  }

  // ---- The app's side ----

  /** Null for a key that was never given or no longer counts. */
  byKey(key: string): number | null {
    const app = this.db.prepare('SELECT id FROM team_apps WHERE key_hash = ?').get(hash(key)) as
      { id: number } | undefined;
    return app?.id ?? null;
  }

  async call(id: number, tool: string, args: Record<string, unknown>): Promise<unknown> {
    this.db.prepare('UPDATE team_apps SET used_at = ? WHERE id = ?').run(this.at(), id);
    switch (tool) {
      case 'list_bots':
        return { bots: this.bots(this.row(id)).map((b) => ({ name: b.name, about: b.title })) };
      case 'send_message':
        return this.send(id, args);
      case 'check_message':
        return this.checkMessage(id, args);
      default:
        throw new TeamError(400, `There is no tool ${tool}`);
    }
  }

  private send(id: number, args: Record<string, unknown>) {
    const app = this.row(id);
    const { bot: name, text } = args;
    if (typeof name !== 'string' || typeof text !== 'string')
      throw new TeamError(400, 'send_message needs a bot and a text');
    const bot = this.bots(app).find((b) => b.name.toLowerCase() === name.trim().toLowerCase());
    if (!bot) throw new TeamError(404, 'There is no such bot for you. list_bots has the names.');
    const recent = this.team.store.fromApp(id, new Date(this.clock() - HOUR).toISOString());
    if (recent.length >= PER_HOUR) throw new TeamError(429, `At most ${PER_HOUR} messages an hour`);
    if (this.team.store.openFromApp(id).length >= MAX_OPEN)
      throw new TeamError(429, `${MAX_OPEN} of your messages are still open. Wait for an answer.`);
    const m = this.team.sendAsApp({ id, name: app.name }, bot.id, text);
    return {
      messageId: m.id,
      note: m.held
        ? 'The owner of ProjectBot has to allow this message first.'
        : 'Sent. Read the answer with check_message.',
    };
  }

  private async checkMessage(id: number, args: Record<string, unknown>) {
    const until =
      this.clock() + Math.min(MAX_WAIT_S, Math.max(0, Number(args.waitSeconds) || 0)) * 1000;
    for (;;) {
      this.row(id); // Removed while it waited.
      const m = this.team.store.message(Number(args.messageId) || 0);
      if (!m || m.app_id !== id) throw new TeamError(404, 'You sent no such message');
      const now = this.progress(m);
      if (now.over || this.clock() >= until) return now;
      await new Promise((r) => setTimeout(r, 500));
    }
  }

  private progress(m: MessageRow) {
    if (m.reply !== null) return { over: true, answer: m.reply };
    return { over: false, now: this.team.stateForApp(m) };
  }

  private bots(app: AppRow) {
    const may = botsOf(app);
    return this.team.store.agents(app.project_id).filter((a) => may.includes(a.id));
  }
  private check(projectId: number, self: number | null, name: string, bots: number[]): void {
    if (this.list(projectId).some((a) => a.id !== self && same(a.name, name)))
      throw new TeamError(409, `There is already an app called ${name}`);
    const known = this.team.store.agents(projectId).map((a) => a.id);
    if (!bots.length || bots.some((b) => !known.includes(b)))
      throw new TeamError(400, 'Choose at least one bot of this project');
  }
  private view(a: AppRow): ConnectedApp {
    return {
      id: a.id,
      name: a.name,
      bots: this.bots(a).map((b) => b.id),
      createdAt: a.created_at,
      usedAt: a.used_at,
    };
  }
  private row(id: number): AppRow {
    const app = this.db.prepare('SELECT * FROM team_apps WHERE id = ?').get(id) as
      AppRow | undefined;
    if (!app) throw new TeamError(404, 'This app is no longer connected');
    return app;
  }
  private at(): string {
    return new Date(this.clock()).toISOString();
  }
}

const newKey = () => `pb_${randomBytes(32).toString('base64url')}`;
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
