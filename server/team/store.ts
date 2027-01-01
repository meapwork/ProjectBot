import { sameName, byName, compareNames } from '../../shared/names.js';
import { quoteText } from '../../shared/team.js';
import { cleanBody } from '../../shared/teamMessage.js';
import { linkProjectLabel } from '../../shared/teamLinks.js';
import type { Noted } from '../../shared/memory.js';
import { fileWords, type MessageFile } from '../../shared/messageFiles.js';
import type { Db } from '../db.js';
import { Changes } from './changes.js';
import { Steps } from './steps.js';
import { targetKey } from './models.js';
import type { RoomInput } from '../../shared/rooms.js';
import type {
  DeliveryKind,
  DeliveryStatus,
  MessagePart,
  MessagePin,
  ChatQuote,
  Reaction,
  PublicReply,
  ModelTarget,
  BotRules,
  BotPlace,
  TeamAgentInput,
  TeamDelivery,
  TurnSteps,
  TurnWork,
  Past,
} from '../../shared/team.js';

// All SQL for agents, threads and messages. The rules live in service.ts.

export interface AgentRow {
  id: number;
  project_id: number;
  name: string;
  title: string;
  instructions: string;
  avatar_index: number | null;
  avatar_image: string | null;
  color: string | null;
  targets_json: string;
  inherit_models: number;
  switch_at_percent: number | null;
  rules_json: string | null;
  browser_override: BotRules['signIns'] | null;
  place: BotPlace;
  position: number | null;
  folder: string | null;
  created_at: string;
}

export interface ThreadRow {
  id: number;
  agent_id: number;
  title: string;
  is_main: number;
  archived_at: string | null;
  session_id: number | null;
  briefed_session: number | null;
  target_json: string | null;
  handoff: string | null;
  compacting_since: string | null;
  compact_fails: number;
  read_at: string;
  /** When its session was stopped to make room, in milliseconds; 0 when it was not. */
  asleep: number;
  /** Its thread for a room: it is in no list of the bot's own threads. */
  room_id: number | null;
  heard_at: string | null;
  /** The bot's notes it was last told of. */
  memory_told: string | null;
  /** A model chosen for this thread alone. */
  own_target_json: string | null;
  created_at: string;
}

export interface RoomRow {
  id: number;
  project_id: number;
  name: string;
  purpose: string;
  lead_agent: number | null;
  read_at: string;
  created_at: string;
}

export interface MessageRow {
  id: number;
  kind: DeliveryKind;
  from_thread: number | null;
  from_name: string | null;
  to_thread: number;
  body: string;
  pictures_json: string | null;
  tool_labels: string | null;
  copy_of: number | null;
  first: number;
  commands: number;
  status: DeliveryStatus;
  reason: string | null;
  answer: string | null;
  answer_id: string | null;
  quote_id: number | null;
  quote_part: string | null;
  replies_json: string | null;
  reply_to: number | null;
  group_id: number | null;
  origin_id: number | null;
  project_link: number | null;
  lead_id: number | null;
  root_id: number | null;
  hops: number;
  held: number;
  context: string | null;
  /** 1: the clock sent it. Stored as an update, because the table knows no fourth kind. */
  routine: number;
  quiet: number;
  /** Another program sent it (server/apps), and `reply` is what that one can read. */
  app_id: number | null;
  reply: string | null;
  failure: string | null;
  answered_at: string | null;
  retry_at: string | null;
  tried_json: string;
  resumed: number;
  again_id: number | null;
  /** 1: it went on once after the app was restarted. */
  restarted: number;
  /** Automatic attempts after an empty or transient result, independent of model holds. */
  recovery_attempts: number;
  send_id: string | null;
  send_hash: string | null;
  created_at: string;
  sent_at: string | null;
  started_at: string | null;
  ended_at: string | null;
}

export type NewMessage = Pick<
  MessageRow,
  'kind' | 'from_thread' | 'from_name' | 'to_thread' | 'body'
> &
  Partial<
    Pick<
      MessageRow,
      | 'reply_to'
      | 'quote_id'
      | 'quote_part'
      | 'group_id'
      | 'origin_id'
      | 'project_link'
      | 'root_id'
      | 'pictures_json'
      | 'hops'
      | 'held'
      | 'context'
      | 'routine'
      | 'app_id'
      | 'resumed'
      | 'send_id'
      | 'send_hash'
    >
  >;

/** After the name of another program, so that it cannot pass for a bot. */
export const APP_SUFFIX = ' (another app)';

/** The app itself, telling the owner something in a bot's chat. Not a name a bot can have. */
export const NOTICE_FROM = 'ProjectBot';
/** More than this in one conversation would be slow to draw. */
const MOST_SHOWN = 5000;
interface Said {
  room_id: number | null;
  room_name: string | null;
  project_name: string;
  /** The words are in what was written, not in the answer. */
  in_body: number;
}

export const kindOf = (m: MessageRow): DeliveryKind => (m.routine ? 'routine' : m.kind);

export class TeamStore {
  readonly changes: Changes;
  readonly steps: Steps;
  constructor(readonly db: Db) {
    this.changes = new Changes(db);
    this.steps = new Steps(db);
  }

  /** Reading a thread asks the same few questions once per message. */
  private statements = new Map<string, ReturnType<Db['prepare']>>();
  private prepared(sql: string): ReturnType<Db['prepare']> {
    let statement = this.statements.get(sql);
    if (!statement) this.statements.set(sql, (statement = this.db.prepare(sql)));
    return statement;
  }
  private all<T>(sql: string, ...args: (string | number | null)[]): T[] {
    return this.prepared(sql).all(...args) as unknown as T[];
  }
  private one<T>(sql: string, ...args: (string | number | null)[]): T | null {
    return (this.prepared(sql).get(...args) as unknown as T | undefined) ?? null;
  }

  // ---- Agents ----

  /** Folder names can contain punctuation. Keep message headers on one line within their limit. */
  linkedName(agent: AgentRow): string {
    const projects = this.all<{ id: number; name: string }>('SELECT id, name FROM projects');
    const project = projects.find((p) => p.id === agent.project_id)!;
    const label = linkProjectLabel(project, projects, 80 - agent.name.length - 3);
    return cleanBody(`${agent.name} (${label})`).replace(/\s+/g, ' ');
  }

  /** Where a thread's bot works. */
  folderOf(threadId: number): string {
    return this.one<{ path: string }>(
      `SELECT p.path FROM team_threads t JOIN team_agents a ON a.id = t.agent_id
       JOIN projects p ON p.id = a.project_id WHERE t.id = ?`,
      threadId,
    )!.path;
  }
  projectsWithAgents(): { projectId: number; projectName: string }[] {
    return this.all<{ projectId: number; projectName: string }>(
      `SELECT id AS projectId, name AS projectName FROM projects
       WHERE id IN (SELECT project_id FROM team_agents)`,
    ).sort((a, b) => compareNames(a.projectName, b.projectName));
  }
  agents(projectId: number): AgentRow[] {
    return this.all(
      'SELECT * FROM team_agents WHERE project_id = ? ORDER BY COALESCE(position, id), id',
      projectId,
    );
  }
  agent(id: number): AgentRow | null {
    return this.one('SELECT * FROM team_agents WHERE id = ?', id);
  }
  everyAgent(): AgentRow[] {
    return this.all('SELECT * FROM team_agents ORDER BY project_id, COALESCE(position, id), id');
  }
  agentNamed(projectId: number, name: string): AgentRow | null {
    // The database ignores case for A to Z only.
    const all = this.all<AgentRow>('SELECT * FROM team_agents WHERE project_id = ?', projectId);
    return all.find((a) => a.name === name) ?? all.find((a) => sameName(a.name, name)) ?? null;
  }
  setPlace(id: number, place: BotPlace): void {
    this.patch('team_agents', id, { place });
  }
  /** They change places. */
  swap(a: AgentRow, b: AgentRow): void {
    this.db
      .prepare(
        'UPDATE team_agents SET position = CASE id WHEN ? THEN ? ELSE ? END WHERE id IN (?, ?)',
      )
      .run(a.id, b.position ?? b.id, a.position ?? a.id, a.id, b.id);
  }
  setFolder(id: number, folder: string | null): void {
    this.patch('team_agents', id, { folder });
  }
  /** A browser choice never saves an old copy of the rest of the bot's settings. */
  setBrowser(agent: AgentRow, rules: BotRules, choice: BotRules['signIns'] | null): void {
    this.patch('team_agents', agent.id, {
      rules_json: agent.rules_json ? JSON.stringify(rules) : null,
      browser_override: agent.rules_json ? null : choice,
    });
    this.db
      .prepare('UPDATE team_threads SET briefed_session = NULL WHERE agent_id = ?')
      .run(agent.id);
  }
  insertAgent(projectId: number, input: TeamAgentInput, at: string): AgentRow {
    const id = Number(
      this.db.prepare('INSERT INTO team_agent_numbers DEFAULT VALUES').run().lastInsertRowid,
    );
    this.db
      .prepare(
        `INSERT INTO team_agents
           (id, project_id, name, title, instructions, avatar_index, avatar_image, color,
            targets_json, switch_at_percent, rules_json, inherit_models, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        projectId,
        input.name,
        input.title,
        input.instructions,
        input.avatar ?? null,
        input.avatarImage ?? null,
        input.color ?? null,
        JSON.stringify(input.targets),
        input.switchAtPercent,
        input.rules && JSON.stringify(input.rules),
        Number(!!input.inheritModels),
        at,
      );
    return this.agent(id)!;
  }
  updateAgent(id: number, input: TeamAgentInput): void {
    const existing = this.agent(id);
    const avatarIndex =
      input.avatar !== undefined ? input.avatar : (existing?.avatar_index ?? null);
    const avatarImage =
      input.avatarImage !== undefined ? input.avatarImage : (existing?.avatar_image ?? null);
    const color = input.color !== undefined ? input.color : (existing?.color ?? null);
    this.db
      .prepare(
        `UPDATE team_agents SET name = ?, title = ?, instructions = ?, avatar_index = ?,
           avatar_image = ?, color = ?, targets_json = ?,
           switch_at_percent = ?, rules_json = ?, browser_override = ?, inherit_models = ? WHERE id = ?`,
      )
      .run(
        input.name,
        input.title,
        input.instructions,
        avatarIndex,
        avatarImage,
        color,
        JSON.stringify(input.targets),
        input.switchAtPercent,
        input.rules && JSON.stringify(input.rules),
        input.rules ? null : (existing?.browser_override ?? null),
        Number(!!input.inheritModels),
        id,
      );
    // Its running sessions hear about the change with their next message.
    this.db.prepare('UPDATE team_threads SET briefed_session = NULL WHERE agent_id = ?').run(id);
  }
  /** The project's rules changed: its bots hear of it with their next message. */
  forgetBriefings(projectId: number): void {
    this.db
      .prepare(
        `UPDATE team_threads SET briefed_session = NULL
         WHERE agent_id IN (SELECT id FROM team_agents WHERE project_id = ?)`,
      )
      .run(projectId);
  }
  /** Messages of a thread that wait for the owner's OK. */
  heldFrom(threadId: number): boolean {
    return !!this.one(
      `SELECT 1 FROM team_messages WHERE held = 1 AND status = 'queued'
         AND (from_thread = ?1 OR (to_thread = ?1 AND app_id IS NOT NULL)) LIMIT 1`,
      threadId,
    );
  }
  deleteAgent(id: number): void {
    this.db.prepare('DELETE FROM team_agents WHERE id = ?').run(id);
  }

  /** What a new session is told it can call (server/specialists has the rest). */
  subagents(projectId: number): { name: string; purpose: string }[] {
    return byName(
      this.all<{ name: string; purpose: string }>(
        'SELECT name, purpose FROM specialists WHERE project_id IS NULL OR project_id = ?',
        projectId,
      ),
    );
  }

  // ---- Threads ----
  threads(agentId: number): ThreadRow[] {
    return this.all(
      'SELECT * FROM team_threads WHERE agent_id = ? AND room_id IS NULL ORDER BY is_main DESC, id',
      agentId,
    );
  }
  /** Where the runs of a bot's routines are written. */
  routineThreads(agentId: number): Set<number> {
    const rows = this.all<{ thread_id: number }>(
      'SELECT thread_id FROM routines WHERE agent_id = ? AND thread_id IS NOT NULL',
      agentId,
    );
    return new Set(rows.map((r) => r.thread_id));
  }
  /** Whether the owner wrote anything in it. */
  ownerIn(threadId: number): boolean {
    return !!this.one(
      'SELECT id FROM team_messages WHERE to_thread = ? AND from_name IS NULL LIMIT 1',
      threadId,
    );
  }
  /** Those in rooms as well. */
  everyThread(agentId: number): ThreadRow[] {
    return this.all('SELECT * FROM team_threads WHERE agent_id = ?', agentId);
  }
  thread(id: number): ThreadRow | null {
    return this.one('SELECT * FROM team_threads WHERE id = ?', id);
  }
  mainThread(agentId: number): ThreadRow {
    return this.one<ThreadRow>(
      'SELECT * FROM team_threads WHERE agent_id = ? AND is_main = 1',
      agentId,
    )!;
  }
  threadsWithSession(): (ThreadRow & { project_id: number })[] {
    return this.all(
      `SELECT t.*, a.project_id FROM team_threads t JOIN team_agents a ON a.id = t.agent_id
       WHERE t.session_id IS NOT NULL`,
    );
  }
  threadOfSession(sessionId: number): ThreadRow | null {
    return this.one('SELECT * FROM team_threads WHERE session_id = ?', sessionId);
  }
  insertThread(
    agentId: number,
    title: string,
    main: boolean,
    at: string,
    roomId: number | null = null,
  ): ThreadRow {
    const { lastInsertRowid } = this.db
      .prepare(
        'INSERT INTO team_threads (agent_id, title, is_main, read_at, created_at, room_id) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(agentId, title, main ? 1 : 0, at, at, roomId);
    return this.thread(Number(lastInsertRowid))!;
  }
  forgetCompactFails(): void {
    this.db.exec('UPDATE team_threads SET compact_fails = 0 WHERE compact_fails > 0');
  }

  patchThread(
    id: number,
    patch: Partial<Omit<ThreadRow, 'id' | 'agent_id' | 'is_main' | 'created_at'>>,
  ): void {
    this.patch('team_threads', id, patch);
  }
  recordSession(threadId: number, sessionId: number, at: string): void {
    this.db
      .prepare(
        `INSERT INTO team_sessions (session_id, thread_id, started_at) VALUES (?, ?, ?)
         ON CONFLICT (session_id) DO UPDATE SET thread_id = excluded.thread_id`,
      )
      .run(sessionId, threadId, at);
  }

  // ---- Rooms ----
  rooms(projectId: number): RoomRow[] {
    return this.all('SELECT * FROM team_rooms WHERE project_id = ? ORDER BY id', projectId);
  }
  room(id: number): RoomRow | null {
    return this.one('SELECT * FROM team_rooms WHERE id = ?', id);
  }
  insertRoom(projectId: number, input: RoomInput, at: string): RoomRow {
    const { lastInsertRowid } = this.db
      .prepare(
        'INSERT INTO team_rooms (project_id, name, purpose, lead_agent, read_at, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(projectId, input.name, input.purpose, input.leadId, at, at);
    return this.room(Number(lastInsertRowid))!;
  }
  updateRoom(id: number, input: RoomInput): void {
    this.db
      .prepare('UPDATE team_rooms SET name = ?, purpose = ?, lead_agent = ? WHERE id = ?')
      .run(input.name, input.purpose, input.leadId, id);
  }
  readRoom(id: number, at: string): void {
    this.db.prepare('UPDATE team_rooms SET read_at = ? WHERE id = ?').run(at, id);
  }
  deleteRoom(id: number): void {
    this.db.prepare('DELETE FROM team_rooms WHERE id = ?').run(id);
  }
  /** A thread of a bot that left is archived. */
  roomThreads(roomId: number, withFormer = false): ThreadRow[] {
    return this.all(
      `SELECT * FROM team_threads WHERE room_id = ? ${withFormer ? '' : 'AND archived_at IS NULL'} ORDER BY id`,
      roomId,
    );
  }
  roomMessages(roomId: number, limit: number, past?: Past | null): MessageRow[] {
    if (past)
      limit = this.reach(
        past,
        limit,
        'team_messages m JOIN team_threads t ON t.id = m.to_thread WHERE t.room_id = ?',
        roomId,
      );
    return this.all<MessageRow>(
      // The numbers first: sorting whole messages reads all their texts.
      `SELECT * FROM team_messages WHERE id IN (
         SELECT m.id FROM team_messages m JOIN team_threads t ON t.id = m.to_thread
         WHERE t.room_id = ? ORDER BY m.id DESC LIMIT ?) ORDER BY id`,
      roomId,
      limit,
    );
  }
  /** Whether something the owner asked there goes on, and how much of it ended since then. */
  roomWork(roomId: number, since: string): { busy: boolean; unread: number } {
    const roots = this.all<{ open: number; ended: string | null; quiet: number }>(
      `SELECT SUM(m.status NOT IN ('completed', 'failed', 'interrupted', 'cancelled')) AS open,
              MAX(m.ended_at) AS ended, MAX(m.quiet) AS quiet
       FROM team_messages m JOIN team_threads t ON t.id = m.to_thread
       WHERE t.room_id = ? GROUP BY m.root_id`,
      roomId,
    );
    return {
      busy: roots.some((r) => r.open > 0),
      unread: roots.filter((r) => !r.open && !r.quiet && (r.ended ?? '') > since).length,
    };
  }
  keepPosts(roomId: number, posts: { key: string; post: string; wentOut: boolean }[]): void {
    const insert = this.db.prepare(
      'INSERT OR IGNORE INTO team_room_kept (room_id, key, post, went_out) VALUES (?, ?, ?, ?)',
    );
    for (const p of posts) insert.run(roomId, p.key, p.post, p.wentOut ? 1 : 0);
  }
  keptPosts(roomId: number): { key: string; post: string; went_out: number }[] {
    return this.all('SELECT key, post, went_out FROM team_room_kept WHERE room_id = ?', roomId);
  }
  /** Nothing to tell: what was said for it is hidden, also once its first message is gone. */
  quietAll(rootId: number): void {
    this.db.prepare('UPDATE team_messages SET quiet = 1 WHERE root_id = ?').run(rootId);
  }
  /** Whether anything in a room goes on for what began with this message. */
  openFor(rootId: number): boolean {
    return (
      this.one(
        `SELECT 1 FROM team_messages WHERE root_id = ?
           AND status NOT IN ('completed', 'failed', 'interrupted', 'cancelled') LIMIT 1`,
        rootId,
      ) !== null
    );
  }
  /** Messages between bots for one thing the owner wrote, or one run of a routine. */
  partsOf(rootId: number): number {
    return this.one<{ n: number }>(
      "SELECT COUNT(*) AS n FROM team_messages WHERE root_id = ? AND kind != 'result' AND from_name IS NOT NULL AND routine = 0",
      rootId,
    )!.n;
  }

  // ---- Messages ----
  /** The messages with files that a thread was given, or that everyone in its channel can see. */
  filesFor(thread: ThreadRow): MessageRow[] {
    return this.all(
      `SELECT m.* FROM team_messages m JOIN team_threads t ON t.id = m.to_thread
       WHERE m.pictures_json IS NOT NULL AND (t.id = ? OR t.room_id = ?)`,
      thread.id,
      thread.room_id,
    );
  }
  message(id: number): MessageRow | null {
    return this.one('SELECT * FROM team_messages WHERE id = ?', id);
  }
  sentFromChat(threadId: number, requestId: string): MessageRow | null {
    return this.one(
      'SELECT * FROM team_messages WHERE to_thread = ? AND send_id = ?',
      threadId,
      requestId,
    );
  }
  fromApp(appId: number, since: string): MessageRow[] {
    return this.all(
      'SELECT * FROM team_messages WHERE app_id = ? AND created_at >= ? ORDER BY id',
      appId,
      since,
    );
  }
  openFromApp(appId: number): MessageRow[] {
    return this.all('SELECT * FROM team_messages WHERE app_id = ? AND reply IS NULL', appId);
  }
  /** The thread of a bot that an app's messages go to. */
  appThread(appId: number, agentId: number): ThreadRow | null {
    return this.one(
      `SELECT t.* FROM team_threads t JOIN team_messages m ON m.to_thread = t.id
       WHERE m.app_id = ? AND t.agent_id = ? ORDER BY m.id DESC LIMIT 1`,
      appId,
      agentId,
    );
  }
  insertMessage(m: NewMessage, at: string): MessageRow {
    const { lastInsertRowid } = this.db
      .prepare(
        `INSERT INTO team_messages
           (kind, from_thread, from_name, to_thread, body, reply_to, group_id, origin_id, hops,
            held, context, routine, app_id, root_id, pictures_json, resumed, created_at, send_id, send_hash,
            quote_id, quote_part, project_link)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        m.kind,
        m.from_thread,
        m.from_name,
        m.to_thread,
        m.body,
        m.reply_to ?? null,
        m.group_id ?? null,
        m.origin_id ?? null,
        m.hops ?? 0,
        m.held ?? 0,
        m.context ?? null,
        m.routine ?? 0,
        m.app_id ?? null,
        m.root_id ?? null,
        m.pictures_json ?? null,
        m.resumed ?? 0,
        at,
        m.send_id ?? null,
        m.send_hash ?? null,
        m.quote_id ?? null,
        m.quote_part ?? null,
        m.project_link ?? null,
      );
    return this.message(Number(lastInsertRowid))!;
  }
  /** What a thread was told and answered, up to and with this message, for another thread to begin with. */
  copyMessages(from: number, until: number, to: number): void {
    this.db
      .prepare(
        `INSERT INTO team_messages
           (kind, from_name, to_thread, body, status, reason, answer, routine, quiet, pictures_json,
            copy_of, created_at, sent_at, started_at, ended_at, replies_json, answer_id, quote_id, quote_part, project_link)
         SELECT kind, from_name, ?, body,
                CASE status WHEN 'failed' THEN 'interrupted' ELSE status END, reason, answer, routine, quiet, pictures_json,
                COALESCE(copy_of, id), created_at, sent_at, started_at, ended_at, replies_json, answer_id, quote_id, quote_part, project_link
         FROM team_messages
         WHERE to_thread = ? AND id <= ?
           AND (status IN ('completed', 'interrupted') OR (status = 'failed' AND (answer IS NOT NULL OR replies_json IS NOT NULL)))
           AND (kind != 'update' OR routine = 1 OR answer IS NOT NULL)
         ORDER BY id`,
      )
      .run(to, from, until);
    // A branch may refer only to its own copies, including when branching a second time.
    this.prepared(
      `UPDATE team_messages AS m SET quote_id = (
        SELECT copy.id FROM team_messages source JOIN team_messages copy
        ON copy.copy_of = COALESCE(source.copy_of, source.id)
        WHERE source.id = m.quote_id AND copy.to_thread = ?
      ) WHERE m.to_thread = ? AND m.quote_id IS NOT NULL`,
    ).run(to, to);
  }
  /** A message, its copies in other threads, and all that bots asked and answered each other for it. */
  withCopies(id: number): MessageRow[] {
    return this.all(
      `WITH RECURSIVE said(id) AS (
         SELECT id FROM team_messages
         WHERE COALESCE(copy_of, id) = (SELECT COALESCE(copy_of, id) FROM team_messages WHERE id = ?)
         UNION
         SELECT m.id FROM team_messages m JOIN said ON m.origin_id = said.id
       )
       SELECT * FROM team_messages
       WHERE id IN (SELECT id FROM said) OR copy_of IN (SELECT id FROM said)
       ORDER BY id`,
      id,
    );
  }
  /** A message of the owner in a room, to whomever it went, with all that was said for it. */
  exchange(m: MessageRow): MessageRow[] {
    return this.all(
      `WITH own AS (
         SELECT id FROM team_messages WHERE id = ?1 OR (from_name IS NULL AND group_id = ?2)
       )
       SELECT * FROM team_messages
       WHERE id IN (SELECT id FROM own) OR root_id IN (SELECT id FROM own) ORDER BY id`,
      m.id,
      m.group_id,
    );
  }
  /** Ids of what a thread was told from this message on. */
  since(threadId: number, id: number): number[] {
    return this.all<{ id: number }>(
      'SELECT id FROM team_messages WHERE to_thread = ? AND id >= ?',
      threadId,
      id,
    ).map((r) => r.id);
  }
  /** Deletes them for good, and what went along from these threads to others since then as background. */
  removeMessages(
    ids: number[],
    threads: number[],
    since: string,
    room: number | null = null,
  ): void {
    const some = (list: number[]) => list.map(() => '?').join(',');
    // Overwritten in the file too, not only let go.
    this.db.exec('PRAGMA secure_delete = ON; BEGIN IMMEDIATE');
    try {
      this.db
        .prepare(
          `UPDATE team_messages SET context = NULL
           WHERE from_thread IN (${some(threads)}) AND created_at >= ?`,
        )
        .run(...threads, since);
      this.db.prepare(`DELETE FROM team_messages WHERE id IN (${some(ids)})`).run(...ids);
      // It was written from what was said there.
      this.db
        .prepare(`DELETE FROM team_skill_drafts WHERE thread_id IN (${some(threads)})`)
        .run(...threads);
      // What was kept of them when another bot of the room was deleted.
      if (room !== null)
        for (const { key, post } of this.keptPosts(room)) {
          const p = JSON.parse(post) as { ids: number[]; root?: number | null };
          if ([Number(key.slice(1)), p.root, ...p.ids].some((id) => id && ids.includes(id)))
            this.db
              .prepare('DELETE FROM team_room_kept WHERE room_id = ? AND key = ?')
              .run(room, key);
        }
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  }
  threadIds(): number[] {
    return this.all<{ id: number }>('SELECT id FROM team_threads').map((t) => t.id);
  }
  /** What a thread was told and is done with, oldest first: the newest 200 of it. */
  told(threadId: number): MessageRow[] {
    return this.all<MessageRow>(
      `SELECT * FROM team_messages WHERE to_thread = ?
         AND (status IN ('completed', 'interrupted') OR (status = 'failed' AND (answer IS NOT NULL OR replies_json IS NOT NULL)))
         AND (kind != 'update' OR routine = 1 OR answer IS NOT NULL)
       ORDER BY id DESC LIMIT 200`,
      threadId,
    ).reverse();
  }
  patchMessage(id: number, patch: Partial<Omit<MessageRow, 'id'>>): void {
    this.patch('team_messages', id, patch);
  }
  /** A turn and its follow-ups must all move together, even across a restart. */
  messageBatch<T>(write: () => T): T {
    this.db.exec('SAVEPOINT message_batch');
    try {
      const result = write();
      this.db.exec('RELEASE message_batch');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK TO message_batch; RELEASE message_batch');
      throw error;
    }
  }
  /** Threads with anything still to do. */
  openThreadIds(): number[] {
    return this.all<{ id: number }>(
      `SELECT DISTINCT to_thread AS id FROM team_messages
       WHERE status IN ('queued', 'starting', 'running', 'unconfirmed') AND lead_id IS NULL
       UNION SELECT id FROM team_threads WHERE compacting_since IS NOT NULL`,
    ).map((r) => r.id);
  }
  /** The message a thread is on, if any. Results typed along with it carry its id as lead_id. */
  inFlight(threadId: number): MessageRow | null {
    // +id: in the order of an index it would go through the whole chat to find that there is none.
    return this.one(
      `SELECT * FROM team_messages WHERE to_thread = ? AND status IN ('starting', 'running')
         AND lead_id IS NULL ORDER BY +id LIMIT 1`,
      threadId,
    );
  }
  lastBegun(threadId: number): MessageRow | null {
    return this.one(
      `SELECT * FROM team_messages WHERE to_thread = ? AND started_at IS NOT NULL
         ORDER BY started_at DESC, id DESC LIMIT 1`,
      threadId,
    );
  }
  /** Everything of a thread that is not over. */
  openIn(threadId: number): MessageRow[] {
    return this.all(
      `SELECT * FROM team_messages WHERE to_thread = ?
         AND status IN ('queued', 'starting', 'running', 'waiting', 'unconfirmed')`,
      threadId,
    );
  }
  followers(leadId: number): MessageRow[] {
    return this.all('SELECT * FROM team_messages WHERE lead_id = ? ORDER BY id', leadId);
  }
  /** The owner's messages first: a person never waits behind agents. */
  queue(threadId: number): MessageRow[] {
    return this.all(
      `SELECT * FROM team_messages WHERE to_thread = ? AND status = 'queued'
       ORDER BY first DESC, from_name IS NOT NULL, id`,
      threadId,
    );
  }
  waitingForLater(): MessageRow[] {
    return this.all(
      "SELECT * FROM team_messages WHERE status = 'queued' AND retry_at IS NOT NULL ORDER BY id",
    );
  }
  /** Before everything else that waits in its thread, also what was put first earlier. */
  putFirst(id: number, threadId: number): void {
    this.db
      .prepare(
        `UPDATE team_messages SET first =
           (SELECT MAX(first) + 1 FROM team_messages WHERE to_thread = ?) WHERE id = ?`,
      )
      .run(threadId, id);
  }
  unconfirmed(threadId: number): MessageRow[] {
    return this.all(
      `SELECT * FROM team_messages WHERE to_thread = ? AND status = 'unconfirmed' ORDER BY id`,
      threadId,
    );
  }
  /** Requests of a group nobody has answered yet. */
  groupOpen(groupId: number): number {
    return this.one<{ n: number }>(
      `SELECT COUNT(*) AS n FROM team_messages WHERE group_id = ? AND kind = 'request'
         AND answered_at IS NULL AND status NOT IN ('failed', 'interrupted', 'cancelled')`,
      groupId,
    )!.n;
  }
  /** Requests this thread sent that are still unanswered. */
  awaited(threadId: number): MessageRow[] {
    return this.all(
      `SELECT * FROM team_messages WHERE from_thread = ? AND kind = 'request'
         AND answered_at IS NULL AND status NOT IN ('failed', 'interrupted', 'cancelled') ORDER BY id`,
      threadId,
    );
  }
  /** Requests whose turn is over while teammates still owe answers for them. */
  waitingWork(): MessageRow[] {
    return this.all("SELECT * FROM team_messages WHERE status = 'waiting' ORDER BY id");
  }
  /** Whether anything done for a request is still to come: a question unanswered, or an answer unread. */
  hasOpenWork(requestId: number): boolean {
    return (
      this.one(
        `SELECT 1 FROM team_messages WHERE origin_id = ? AND (
           (kind = 'request' AND answered_at IS NULL AND status NOT IN ('failed', 'interrupted', 'cancelled'))
           OR (kind = 'result' AND status IN ('queued', 'starting', 'running', 'unconfirmed'))
         ) LIMIT 1`,
        requestId,
      ) !== null
    );
  }
  sentSince(threadId: number, since: string): MessageRow[] {
    return this.all(
      `SELECT * FROM team_messages WHERE from_thread = ? AND kind != 'result' AND created_at >= ?
       ORDER BY id`,
      threadId,
      since,
    );
  }
  unread(thread: ThreadRow): number {
    return this.one<{ n: number }>(
      // Answers to the owner: to what they wrote, and what followed once teammates had answered.
      `SELECT COUNT(*) AS n FROM team_messages m LEFT JOIN team_messages o ON o.id = m.origin_id
       WHERE m.to_thread = ? AND m.ended_at > ? AND (
         ((m.from_name IS NULL OR m.routine = 1) AND m.quiet = 0
           AND m.status IN ('completed', 'failed', 'interrupted'))
         OR (m.kind = 'result' AND m.answer IS NOT NULL AND o.quiet = 0
           AND (o.from_name IS NULL OR o.routine = 1))
         OR (m.kind = 'update' AND m.from_name = '${NOTICE_FROM}' AND m.quiet = 0))`,
      thread.id,
      thread.read_at,
    )!.n;
  }
  setReaction(messageId: number, part: string, reaction: Reaction | null): void {
    if (reaction === null) {
      this.prepared('DELETE FROM team_message_reactions WHERE message_id = ? AND part = ?').run(
        messageId,
        part,
      );
    } else {
      this.prepared(
        `INSERT INTO team_message_reactions (message_id, part, reaction) VALUES (?, ?, ?)
         ON CONFLICT(message_id, part) DO UPDATE SET reaction = excluded.reaction`,
      ).run(messageId, part, reaction);
    }
  }
  reactionsIn(threadId: number) {
    const parts = new Map<number, Record<string, Reaction>>();
    for (const row of this.all<{ id: number; part: string; reaction: Reaction }>(
      `SELECT m.id, r.part, r.reaction FROM team_messages m
       JOIN team_message_reactions r ON r.message_id = m.id WHERE m.to_thread = ?`,
      threadId,
    )) {
      const reactions = parts.get(row.id) ?? {};
      reactions[row.part] = row.reaction;
      parts.set(row.id, reactions);
    }
    return parts;
  }
  /** Look the source up on each read. A deleted or moved message cannot supply context. */
  quoteFor(m: MessageRow): ChatQuote | null {
    if (!m.quote_id || !m.quote_part) return null;
    const source = this.message(m.quote_id);
    if (!source || source.to_thread !== m.to_thread) return null;
    const text = chatExcerpt(source, m.quote_part);
    return text ? { messageId: source.id, part: m.quote_part, text } : null;
  }
  quotedIn(threadId: number) {
    return new Set(
      this.all<{ quote_id: number }>(
        'SELECT DISTINCT quote_id FROM team_messages WHERE to_thread = ? AND quote_id IS NOT NULL',
        threadId,
      ).map((r) => r.quote_id),
    );
  }
  /** The thread and message come from the same row, never two ids supplied by a client. */
  setPin(message: MessageRow, part: MessagePart, pinned: boolean): void {
    if (pinned) {
      this.prepared(
        `INSERT INTO team_message_pins (thread_id, message_id, part) VALUES (?, ?, ?)
         ON CONFLICT(message_id, part) DO NOTHING`,
      ).run(message.to_thread, message.id, part);
    } else {
      this.prepared('DELETE FROM team_message_pins WHERE message_id = ? AND part = ?').run(
        message.id,
        part,
      );
    }
  }
  /** Pinning does not copy the words. Read a short excerpt only when the owner opens the list. */
  pins(agentId: number, before: number | null, limit: number) {
    return this.all<MessagePin & { pictures: string | null }>(
      `SELECT p.id, p.message_id AS messageId, p.part, t.id AS threadId, t.title AS threadTitle,
              CASE p.part WHEN 'body' THEN m.created_at ELSE m.ended_at END AS at,
              substr(CASE p.part WHEN 'body' THEN m.body ELSE m.answer END, 1, 400) AS preview,
              CASE p.part WHEN 'body' THEN m.pictures_json END AS pictures
       FROM team_message_pins p JOIN team_threads t ON t.id = p.thread_id
       JOIN team_messages m ON m.id = p.message_id AND m.to_thread = t.id
       WHERE t.agent_id = ? AND t.room_id IS NULL AND m.quiet = 0
         AND (p.part = 'body' OR (m.ended_at IS NOT NULL AND m.answer IS NOT NULL))
         AND p.id < ? ORDER BY p.id DESC LIMIT ?`,
      agentId,
      before ?? Number.MAX_SAFE_INTEGER,
      limit,
    );
  }
  pinsIn(threadId: number): Map<number, MessagePart[]> {
    const pins = new Map<number, MessagePart[]>();
    for (const row of this.all<{ message_id: number; part: MessagePart }>(
      'SELECT message_id, part FROM team_message_pins WHERE thread_id = ?',
      threadId,
    )) {
      const parts = pins.get(row.message_id) ?? [];
      parts.push(row.part);
      pins.set(row.message_id, parts);
    }
    return pins;
  }
  /** A very old pin can be read without drawing thousands of intervening turns. */
  beyondWindow(threadId: number, messageId: number): boolean {
    return !!this.one(
      `SELECT 1 FROM team_messages
       WHERE (to_thread = ? OR (from_thread = ? AND kind != 'result')) AND id >= ?
       LIMIT 1 OFFSET ?`,
      threadId,
      threadId,
      messageId,
      MOST_SHOWN,
    );
  }
  /** What was said to and by a thread, oldest first. */
  history(threadId: number, past?: Past | null, limit = 200): MessageRow[] {
    if (past)
      limit = this.reach(
        past,
        limit,
        `team_messages m WHERE (m.to_thread = ? OR (m.from_thread = ? AND m.kind != 'result'))`,
        threadId,
        threadId,
      );
    const rows = this.all<MessageRow>(
      `SELECT * FROM team_messages WHERE to_thread = ? OR (from_thread = ? AND kind != 'result')
       ORDER BY id DESC LIMIT ?`,
      threadId,
      threadId,
      limit,
    );
    // An outgoing request shares a row with the recipient's private turn. The only
    // answer visible here is the separate result actually sent back over the link.
    for (const row of rows) {
      if (!row.project_link || row.to_thread === threadId) continue;
      row.answer = row.answer_id = row.replies_json = row.tool_labels = null;
      row.started_at = null;
    }
    return rows.reverse();
  }
  /** How many of the newest messages go back that far. */
  private reach({ from, more }: Past, least: number, source: string, ...ids: number[]): number {
    const { n } = this.one<{ n: number }>(
      `SELECT COUNT(*) AS n FROM ${source} AND m.id >= ?`,
      ...ids,
      from,
    )!;
    return Math.min(Math.max(least, n + more), MOST_SHOWN);
  }
  firstOf(threadId: number): number | null {
    return this.one<{ id: number | null }>(
      'SELECT MIN(id) AS id FROM team_messages WHERE to_thread = ?',
      threadId,
    )!.id;
  }
  firstOfRoom(roomId: number): number | null {
    return this.one<{ id: number | null }>(
      `SELECT MIN(id) AS id FROM (
         SELECT m.id FROM team_messages m JOIN team_threads t ON t.id = m.to_thread
         WHERE t.room_id = ?1
         UNION ALL SELECT CAST(substr(key, 2) AS INTEGER) FROM team_room_kept WHERE room_id = ?1)`,
      roomId,
    )!.id;
  }
  /**
   * Messages with all of the words in what was written or in the answer, newest first: those with a number
   * from `from` up to, not including, `before`. With `threads`, what is in those, copies and passed on answers too.
   */
  said(
    words: string[],
    limit: number,
    from: number,
    before: number,
    threads: number[] | null = null,
  ): (MessageRow & Said)[] {
    // A teammate's answer that was handed on is found where it was given.
    // Only display names and media types are searchable. Storage keys and sizes stay private.
    const text = `(CASE
      ${threads ? '' : "WHEN m.kind = 'result' THEN ''"}
      WHEN m.pictures_json IS NULL THEN m.body
      ELSE m.body || ' ' || coalesce((
        SELECT group_concat(json_extract(value, '$.name') ||
          coalesce(' ' || json_extract(value, '$.mime'), ''), ' ') FROM json_each(m.pictures_json)
      ), '') END)`;
    const answer = `(CASE WHEN m.tool_labels IS NULL THEN m.answer
      ELSE coalesce(m.answer, '') || ' ' || m.tool_labels END)`;
    const where = threads
      ? `m.held = 0 AND (m.project_link IS NULL OR m.sent_at IS NOT NULL)
          AND m.to_thread IN (SELECT value FROM json_each(?${words.length + 4}))`
      : 'm.copy_of IS NULL';
    const like = words.map((w) => `%${w.replace(/[\\%_]/g, '\\$&')}%`);
    const all = (column: string) =>
      words.map((_, i) => `${column} LIKE ?${i + 1} ESCAPE '\\'`).join(' AND ');
    return this.all<MessageRow & Said>(
      `SELECT m.*, t.room_id, r.name AS room_name, p.name AS project_name,
              (${all(text)}) AS in_body
       FROM team_messages m JOIN team_threads t ON t.id = m.to_thread
         JOIN team_agents a ON a.id = t.agent_id JOIN projects p ON p.id = a.project_id
         LEFT JOIN team_rooms r ON r.id = t.room_id
       WHERE m.id >= ?${words.length + 2} AND m.id < ?${words.length + 3}
         AND m.quiet = 0 AND ${where} AND ((${all(text)}) OR (${all(answer)}))
       ORDER BY m.id DESC LIMIT ?${words.length + 1}`,
      ...like,
      limit,
      from,
      before,
      ...(threads ? [JSON.stringify(threads)] : []),
    );
  }
  /** A message with the two before and after it in its thread. */
  near(m: MessageRow): MessageRow[] {
    return this.all(
      `SELECT * FROM (SELECT * FROM team_messages WHERE to_thread = ?1 AND id <= ?2 ORDER BY id DESC LIMIT 3)
       UNION ALL
       SELECT * FROM (SELECT * FROM team_messages WHERE to_thread = ?1 AND id > ?2 ORDER BY id LIMIT 2)
       ORDER BY id`,
      m.to_thread,
      m.id,
    );
  }
  lastMessage(): number {
    return this.one<{ id: number | null }>('SELECT MAX(id) AS id FROM team_messages')!.id ?? 0;
  }
  /** The same in what was kept of deleted bots. */
  saidByGone(words: string[], limit: number) {
    const has = words
      .map((_, i) => `json_extract(k.post, '$.text') LIKE ?${i + 1} ESCAPE '\\'`)
      .join(' AND ');
    return this.all<{ key: string; post: string; room: number; name: string; project: string }>(
      `SELECT k.key, k.post, r.id AS room, r.name, p.name AS project
       FROM team_room_kept k JOIN team_rooms r ON r.id = k.room_id JOIN projects p ON p.id = r.project_id
       WHERE ${has} ORDER BY json_extract(k.post, '$.at') DESC LIMIT ?${words.length + 1}`,
      ...words.map((w) => `%${w.replace(/[\\%_]/g, '\\$&')}%`),
      limit,
    );
  }
  /** Every open thread, with the names the owner knows it by. */
  openThreads(): (ThreadRow & { bot: string; project: string; room: string | null })[] {
    return this.all(
      `SELECT t.*, a.name AS bot, p.name AS project, r.name AS room FROM team_threads t
       JOIN team_agents a ON a.id = t.agent_id JOIN projects p ON p.id = a.project_id
       LEFT JOIN team_rooms r ON r.id = t.room_id
       WHERE t.archived_at IS NULL ORDER BY t.id`,
    );
  }
  /** The last thing a thread was asked before this message, by the owner, a bot or a routine. */
  askedBefore(m: MessageRow): MessageRow | null {
    return this.one(
      `SELECT * FROM team_messages WHERE to_thread = ? AND id < ?
         AND (kind != 'update' OR routine = 1) ORDER BY id DESC LIMIT 1`,
      m.to_thread,
      m.id,
    );
  }
  latest(threadId: number): MessageRow | null {
    return this.one(
      'SELECT * FROM team_messages WHERE to_thread = ? ORDER BY COALESCE(ended_at, created_at) DESC LIMIT 1',
      threadId,
    );
  }
  /** What agents said to each other in a project, newest first. */
  exchanges(projectId: number, limit = 100): MessageRow[] {
    return this.all(
      `SELECT m.* FROM team_messages m JOIN team_threads t ON t.id = m.to_thread
         JOIN team_agents a ON a.id = t.agent_id
       WHERE a.project_id = ? AND t.room_id IS NULL AND m.from_name IS NOT NULL AND m.routine = 0
         AND m.from_name != '${NOTICE_FROM}' ORDER BY m.id DESC LIMIT ?`,
      projectId,
      limit,
    );
  }

  /** What was changed in files for a message. A copy shows what its first one has. */
  workOf(m: MessageRow): { work?: TurnWork } {
    const id = m.copy_of ?? m.id;
    const changes = m.started_at ? this.changes.of(id) : [];
    return changes.length ? { work: { id, changes, commands: m.commands === 1 } } : {};
  }
  /** How much it did for a message. A copy shows what its first one has. */
  didFor(m: MessageRow): { did?: TurnSteps } {
    if (!m.started_at) return {};
    const id = m.copy_of ?? m.id;
    const { count, failed, thinking } = this.steps.count(id);
    if (!count) return {};
    const durationMs =
      m.ended_at && m.started_at ? Date.parse(m.ended_at) - Date.parse(m.started_at) : NaN;
    return {
      did: {
        id,
        count,
        failed,
        ...(thinking > 0 ? { thinking } : {}),
        ...(Number.isFinite(durationMs) && durationMs >= 1000 ? { durationMs } : {}),
      },
    };
  }
  /** What the bot noted for good while it worked on this. */
  notedIn(m: MessageRow): { noted?: Noted[] } {
    // Only then can it.
    if (m.from_name !== null || !m.started_at) return {};
    const ONE = 'message_id = ?';
    const from = (table: 'team_memories' | 'team_project_memories', where = ONE) =>
      this.all<{ id: number; text: string }>(
        `SELECT id, body AS text FROM ${table} WHERE ${where} ORDER BY id`,
        m.id,
        ...(where === ONE ? [] : [m.id]),
      );
    const noted: Noted[] = [
      ...from('team_memories', 'shown_on = ? OR (message_id = ? AND shown_on IS NULL)'),
      ...from('team_project_memories').map((n) => ({ ...n, shared: true as const })),
    ];
    return noted.length ? { noted } : {};
  }
  toDelivery(m: MessageRow): TeamDelivery {
    const to = this.thread(m.to_thread)!;
    const toAgent = this.agent(to.agent_id)!;
    const from = m.from_thread ? this.thread(m.from_thread) : null;
    return {
      id: m.id,
      kind: kindOf(m),
      from:
        m.from_name === null
          ? { kind: 'owner' }
          : {
              kind: 'agent',
              agentId: from?.agent_id ?? null,
              threadId: from?.id ?? null,
              name: m.from_name,
            },
      to: {
        agentId: toAgent.id,
        threadId: to.id,
        name: m.project_link ? this.linkedName(toAgent) : threadName(toAgent, to),
      },
      body: m.body,
      ...(m.pictures_json ? { files: JSON.parse(m.pictures_json) as MessageFile[] } : {}),
      status: m.status,
      reason: m.reason,
      answer: m.answer,
      ...(m.answer_id && { answerId: m.answer_id }),
      ...(m.quote_part && { quote: this.quoteFor(m) }),
      ...(m.replies_json && { replies: repliesOf(m) }),
      ...this.workOf(m),
      ...this.didFor(m),
      ...this.notedIn(m),
      quiet: m.quiet === 1,
      held: m.held === 1 && m.status === 'queued',
      context: m.context,
      replyTo: m.reply_to,
      createdAt: m.created_at,
      startedAt: m.started_at,
      endedAt: m.ended_at,
    };
  }

  /** Column names come from typed literals in this file and service.ts, never from a request. */
  private patch(table: string, id: number, patch: Record<string, unknown>): void {
    const keys = Object.keys(patch);
    if (!keys.length) return;
    this.db
      .prepare(`UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`)
      .run(...(keys.map((k) => patch[k] ?? null) as (string | number | null)[]), id);
  }
}

export function repliesOf(message: MessageRow): PublicReply[] {
  return message.replies_json ? (JSON.parse(message.replies_json) as PublicReply[]) : [];
}

/** Display and send the same short, single-line excerpt. Never include attachment paths. */
export function chatExcerpt(m: MessageRow, part: string): string {
  if (m.quiet) return '';
  let text: string | null | undefined;
  if (part === 'body') {
    if (m.from_name !== null) return '';
    text = m.body || (m.pictures_json && fileWords(JSON.parse(m.pictures_json) as MessageFile[]));
  } else if (part === 'answer' || part === m.answer_id) {
    text = m.ended_at && m.answer;
  } else {
    text = repliesOf(m).find((r) => r.id === part)?.text;
  }
  return quoteText(text ?? '');
}

/** Its own model first, then its backups. */
/** The models for a thread, first choice first. One of its own comes before those of the bot, which back it up. */
export function targetsIn(agent: AgentRow, thread: ThreadRow): [ModelTarget, ...ModelTarget[]] {
  const all = targetsOf(agent);
  if (!thread.own_target_json) return all;
  const own = JSON.parse(thread.own_target_json) as ModelTarget;
  return [own, ...all.filter((t) => targetKey(t) !== targetKey(own))];
}
export const targetsOf = (agent: AgentRow): [ModelTarget, ...ModelTarget[]] =>
  JSON.parse(agent.targets_json) as [ModelTarget, ...ModelTarget[]];

/** "Forge", or "Forge / Pricing page" for a side thread. The same text addresses it in send_message.
 *  In a room everyone goes by their name. */
export const threadName = (agent: Pick<AgentRow, 'name'>, thread: ThreadRow): string =>
  thread.is_main || thread.room_id ? agent.name : `${agent.name} / ${thread.title}`;
