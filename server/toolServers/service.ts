import { byName } from '../../shared/names.js';
import { asKept } from '../../shared/toolCatalog.js';
import {
  KEY_HEADER,
  OWN_HEADERS,
  type ToolServer,
  type ToolServerInput,
} from '../../shared/toolServers.js';
import { processEnv } from '../agents/proc.js';
import type { Db } from '../db.js';
import { rulesOf } from '../team/rules.js';
import { TeamError } from '../team/service.js';
import type { AgentRow } from '../team/store.js';
import type { VaultKeys } from '../vault/keys.js';
import { loopingToolsOf, type Reach, toolsOf, WantsSignIn } from './check.js';
import { readCommand, startable, writeCommand } from './command.js';
import { OTHERS_KEYS, type Attached } from './attach.js';
import type { SignInStore } from './signIns.js';

export interface Row {
  id: number;
  project_id: number;
  all_projects: number | null;
  name: string;
  command_json: string | null;
  url: string | null;
  keys_json: string;
  key_header: string | null;
  used_by_json: string;
  tools_json: string;
  version: number;
}
const RESERVED = ['projectbot', 'projectmanager'];

const serverKey = (row: Pick<Row, 'url' | 'command_json'>): string =>
  row.url ? `url:${asKept(row.url)}` : `cmd:${row.command_json ?? ''}`;

/** MCP servers the owner connected, and which bots get them (docs/TOOL-SERVERS.md). */
export class ToolServers {
  constructor(
    private readonly db: Db,
    private readonly keys: VaultKeys,
    private readonly folderOf: (projectId: number) => string | null,
    private readonly check = toolsOf,
    private readonly signIns: SignInStore | null = null,
    /** This app's own address, through which bots reach a server with a sign-in. */
    private readonly app: () => URL | null = () => null,
  ) {}

  private rows(projectId: number): Row[] {
    return byName(
      this.db
        .prepare('SELECT * FROM tool_servers WHERE project_id = ?')
        .all(projectId) as unknown as Row[],
    );
  }
  row(id: number): Row {
    const row = this.db.prepare('SELECT * FROM tool_servers WHERE id = ?').get(id);
    if (!row) throw new TeamError(404, 'This is not connected any more');
    return row as unknown as Row;
  }
  private bots(projectId: number): AgentRow[] {
    return this.db
      .prepare('SELECT * FROM team_agents WHERE project_id = ? ORDER BY id')
      .all(projectId) as unknown as AgentRow[];
  }

  /** Why a chosen bot does not get it, or null. */
  private missing(row: Row, bot: AgentRow): string | null {
    // It could change files whatever the bot itself may do.
    if (rulesOf(this.db, bot).work === 'read') return 'it may only read';
    const has = this.keys.idsFor(row.project_id, bot.id);
    const lacks = (JSON.parse(row.keys_json) as number[]).filter((id) => !has.includes(id));
    if (lacks.length) {
      const all = this.keys.list(row.project_id);
      const names = lacks.map((id) => all.find((k) => k.id === id)?.name ?? 'a deleted one');
      return `it may not use the key ${names.join(' and ')}`;
    }
    return null;
  }
  private show(row: Row): ToolServer {
    const usedBy = JSON.parse(row.used_by_json) as ToolServer['usedBy'];
    return {
      id: row.id,
      projectId: row.project_id,
      ...(row.all_projects !== null && { allProjects: true }),
      name: row.name,
      command: row.command_json && writeCommand(JSON.parse(row.command_json) as string[]),
      url: row.url,
      keys: JSON.parse(row.keys_json) as number[],
      keyHeader: row.key_header,
      usedBy,
      signIn: this.signIns?.state(row.id) ?? null,
      tools: JSON.parse(row.tools_json) as string[],
      subagents: (
        this.db
          .prepare(
            // Those that can use them now. What was ticked before one may only read waits.
            `SELECT t.specialist_id AS id, t.tools_json AS tools FROM tool_server_subagents t
             JOIN specialists s ON s.id = t.specialist_id
             WHERE t.server_id = ? AND s.access = 'edit' ORDER BY s.name`,
          )
          .all(row.id) as unknown as { id: number; tools: string }[]
      ).map((s) => ({ id: s.id, tools: JSON.parse(s.tools) as string[] })),
      without: this.bots(row.project_id).flatMap((bot) => {
        if (usedBy !== 'all' && !usedBy.includes(bot.id)) return [];
        const why = this.missing(row, bot);
        return why ? [{ agentId: bot.id, why }] : [];
      }),
    };
  }
  list(projectId: number): ToolServer[] {
    return this.rows(projectId).map((row) => this.show(row));
  }

  /** Refuses what cannot be saved, before anything is started or signed in to. */
  vet(projectId: number, id: number | null, input: ToolServerInput) {
    const before = id === null ? null : this.row(id);
    if (before && before.project_id !== projectId) throw new TeamError(404, 'Not found');
    if (input.allProjects && (before || input.keys.length || input.usedBy !== 'all'))
      throw new TeamError(
        400,
        'Connect without a project key to make this app available in all projects.',
      );
    const { name } = input;
    if (RESERVED.includes(name)) throw new TeamError(400, `“${name}” is this app's own name`);
    if (!input.command === !input.url)
      throw new TeamError(400, 'Give either a command or an address');
    // Claude Code puts variables in for these, which could be any of the bot's.
    if (/\$\{/.test(`${input.command} ${input.url}`))
      throw new TeamError(400, '“${” does not work here. Choose a key of the vault instead');
    const command = input.command ? readCommand(input.command) : null;
    const url = input.url ? addressOf(input.url) : null;
    if (url && input.keys.length > 1)
      throw new TeamError(400, 'A server on the web gets one key at most');
    const known = this.keys.list(projectId).map((k) => k.id);
    if (input.keys.some((k) => !known.includes(k)))
      throw new TeamError(400, 'One of the keys is not in the vault any more');
    const header = input.keyHeader?.trim() || null;
    if (header) {
      if (!url || input.keys.length !== 1 || input.signIn)
        throw new TeamError(400, 'A header of its own goes with an address and a key');
      if (!KEY_HEADER.test(header))
        throw new TeamError(400, 'A header’s name has letters, digits and -, such as X-API-Key');
      if (OWN_HEADERS.test(header))
        throw new TeamError(
          400,
          `“${header}” is set by ProjectBot itself. Choose another name, or leave it empty`,
        );
    }
    const taken = () => this.rows(projectId).some((r) => r.id !== id && r.name === name);
    if (taken()) throw new TeamError(409, `“${name}” is connected already`);
    return { before, name, command, url, header, taken };
  }

  /** Starts it once and saves it only when it answers. `signed`: a sign-in made just now, and locked. */
  async save(
    projectId: number,
    id: number | null,
    input: ToolServerInput,
    signed?: { access: string; sealed: Uint8Array },
  ): Promise<ToolServer> {
    const { before, name, command, url, header, taken } = this.vet(projectId, id, input);
    const now = [command && JSON.stringify(command), url, JSON.stringify(input.keys), header];
    const same =
      !signed &&
      before &&
      input.signIn === !!this.signIns?.state(before.id) &&
      before.command_json === now[0] &&
      before.url === now[1] &&
      before.keys_json === now[2] &&
      before.key_header === now[3];
    const tools = same
      ? before.tools_json
      : JSON.stringify(await this.try(projectId, input, signed?.access));
    // It may have taken a while.
    if (taken()) throw new TeamError(409, `“${name}” is connected already`);
    const values = [name, ...now, JSON.stringify(input.usedBy), tools];
    let at = id;
    // Together, or the sign-in of one address could go to another.
    this.db.exec('BEGIN');
    try {
      if (before) {
        const current = this.row(before.id);
        if (
          current.command_json !== now[0] ||
          current.url !== now[1] ||
          current.keys_json !== now[2] ||
          current.name !== name
        )
          this.narrow(current);
        this.db
          .prepare(
            `UPDATE tool_servers SET name = ?, command_json = ?, url = ?, keys_json = ?, key_header = ?,
               used_by_json = ?, tools_json = ?, version = version + ? WHERE id = ?`,
          )
          // Also with a new sign-in: a CLI that started without one gave the server up.
          .run(...values, same && before.name === name ? 0 : 1, before.id);
        // Another program or service: its tools only have the same names.
        if (before.command_json !== now[0] || before.url !== now[1])
          this.db.prepare('DELETE FROM tool_server_subagents WHERE server_id = ?').run(before.id);
      } else
        at = Number(
          this.db
            .prepare(
              `INSERT INTO tool_servers (name, command_json, url, keys_json, key_header, used_by_json,
                 tools_json, project_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .run(...values, projectId, new Date().toISOString()).lastInsertRowid,
        );
      if (signed) this.signIns!.keep(at!, signed.sealed);
      else if (!same) this.signIns?.forget(at!);
      if (input.allProjects) this.reconcile(this.row(at!), [], true);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
    return this.show(this.row(at!));
  }

  private async try(projectId: number, input: ToolServerInput, access?: string): Promise<string[]> {
    const cwd = this.folderOf(projectId);
    if (!cwd) throw new TeamError(404, 'Project not found');
    const values = await this.keys.values(projectId, input.keys);
    // A program may print what it was given when it fails.
    const check = (reach: Reach) =>
      this.check(reach).catch((e: Error) => {
        if (e instanceof WantsSignIn) throw e;
        const said = [...Object.values(values), ...(access ? [access] : [])].reduce(
          (t, v) => t.replaceAll(v, '••••'),
          e.message,
        );
        throw new TeamError(400, said);
      });
    if (input.url)
      return check({
        url: addressOf(input.url),
        key: access ?? Object.values(values)[0] ?? null,
        header: access ? null : input.keyHeader?.trim() || null,
      });
    let argv: string[];
    try {
      argv = await startable(readCommand(input.command!));
    } catch (e) {
      throw new TeamError(400, (e as Error).message);
    }
    const env = { ...processEnv(), ...Object.fromEntries(OTHERS_KEYS.map((k) => [k, ''])) };
    return check({ argv, cwd, env: { ...env, ...values } });
  }

  /** Removing or replacing one copy explicitly narrows the scope. Project deletion
   * instead cascades to just its own copy and keeps the remaining scope. */
  private narrow(row: Row): void {
    if (row.all_projects !== null)
      this.db
        .prepare('UPDATE tool_servers SET all_projects = NULL WHERE all_projects = ?')
        .run(row.all_projects);
  }

  remove(id: number): void {
    const row = this.row(id);
    this.db.exec('BEGIN');
    try {
      this.narrow(row);
      this.db.prepare('DELETE FROM tool_servers WHERE id = ?').run(id);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  /** An explicit All projects also covers projects added while the form was open. */
  setProjects(
    projectId: number,
    serverId: number,
    projectIds: number[],
    allProjects = false,
  ): number[] {
    const source = this.row(serverId);
    if (source.project_id !== projectId) throw new TeamError(404, 'Not found');
    if (allProjects && !projectIds.includes(projectId))
      throw new TeamError(400, 'Include the original project too.');
    this.db.exec('BEGIN');
    try {
      const wanted = this.reconcile(source, projectIds, allProjects);
      this.db.exec('COMMIT');
      return wanted;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  /** Called in the transaction that saves the connection or changes its scope. */
  private reconcile(source: Row, projectIds: number[], allProjects: boolean): number[] {
    const wanted = new Set(
      allProjects
        ? (this.db.prepare('SELECT id FROM projects ORDER BY id').all() as { id: number }[]).map(
            (p) => p.id,
          )
        : projectIds,
    );
    const key = serverKey(source);
    const rows = this.db.prepare('SELECT * FROM tool_servers').all() as unknown as Row[];
    const matches = rows.filter((row) => serverKey(row) === key);
    const present = new Set(matches.map((row) => row.project_id));
    const toAdd = [...wanted].filter((pid) => !present.has(pid));
    if (
      (toAdd.length && source.keys_json !== '[]') ||
      (allProjects && matches.some((row) => row.keys_json !== '[]'))
    )
      throw new TeamError(
        409,
        'This app uses a key from a project vault and cannot be copied to other projects.',
      );
    if (toAdd.some((pid) => rows.some((row) => row.project_id === pid && row.name === source.name)))
      throw new TeamError(409, `Another server named “${source.name}” is connected there`);
    const group = allProjects ? source.id : null;
    const now = new Date().toISOString();
    for (const pid of toAdd) {
      const added = this.db
        .prepare(
          `INSERT INTO tool_servers (name, command_json, url, keys_json, used_by_json, tools_json,
                project_id, created_at, all_projects) VALUES (?, ?, ?, '[]', '"all"', ?, ?, ?, ?)`,
        )
        .run(source.name, source.command_json, source.url, source.tools_json, pid, now, group);
      this.db
        .prepare(
          `INSERT INTO tool_sign_ins (server_id, sealed, ended, lacks, serial)
         SELECT ?, sealed, ended, lacks, serial FROM tool_sign_ins WHERE server_id = ?`,
        )
        .run(added.lastInsertRowid, source.id);
    }
    // Mark the exact copies. Neither a matching name nor selecting the last individual
    // project is permission to give the app to a future project.
    for (const row of matches) {
      if (!wanted.has(row.project_id))
        this.db.prepare('DELETE FROM tool_servers WHERE id = ?').run(row.id);
      else
        this.db.prepare('UPDATE tool_servers SET all_projects = ? WHERE id = ?').run(group, row.id);
    }
    return [...wanted];
  }

  private of(projectId: number, agentId: number): Row[] {
    const bot = this.bots(projectId).find((b) => b.id === agentId);
    if (!bot) return [];
    return this.rows(projectId).filter((row) => {
      const usedBy = JSON.parse(row.used_by_json) as ToolServer['usedBy'];
      return (usedBy === 'all' || usedBy.includes(agentId)) && !this.missing(row, bot);
    });
  }
  /** Changes when a bot's servers do, so that its CLI starts again with them. */
  mark(projectId: number, agentId: number): string {
    // One with a sign-in is reached through this app, whose port can be another after a restart.
    // So is one with a key, for some CLIs.
    const at = (row: Row) =>
      this.signIns?.state(row.id) || (row.url && row.keys_json !== '[]')
        ? `@${this.app()?.port ?? ''}`
        : '';
    return this.of(projectId, agentId)
      .map((row) => `t${row.id}.${row.version}${at(row)}`)
      .join(' ');
  }
  /** The address of a server that this bot may use now. */
  reach(projectId: number, agentId: number, id: number): string | null {
    return this.of(projectId, agentId).find((row) => row.id === id)?.url ?? null;
  }
  /** The key it is saved with and the header it goes in, for the proxy only. */
  async keyOf(id: number): Promise<{ value: string; header: string | null } | null> {
    const row = this.row(id);
    const ids = JSON.parse(row.keys_json) as number[];
    const value = Object.values(await this.keys.values(row.project_id, ids))[0];
    return value ? { value, header: row.key_header } : null;
  }
  /** The keys that programs need, by variable. */
  valuesOf(projectId: number, ids: number[]): Promise<Record<string, string>> {
    const keys = ids.flatMap((id) => JSON.parse(this.row(id).keys_json) as number[]);
    return this.keys.values(projectId, keys);
  }
  names(projectId: number, agentId: number): string[] {
    return this.of(projectId, agentId).map((row) =>
      this.signIns?.state(row.id) === 'ended'
        ? `${row.name} (not usable until the owner signs in again under Tools and other apps)`
        : row.name,
    );
  }
  /** The names of a bot's connected servers with a tool schema that refers back to itself. */
  async looping(projectId: number, agentId: number): Promise<string[]> {
    const rows = this.of(projectId, agentId);
    const probes = rows.map(async (row): Promise<string | null> => {
      try {
        const reach = await this.reachOf(row);
        if (!reach) return null;
        return (await loopingToolsOf(reach, 10_000)).length ? row.name : null;
      } catch {
        // A server that cannot answer (signed out, slow, gone) cannot be named.
        return null;
      }
    });
    return (await Promise.all(probes)).filter((name): name is string => name !== null);
  }

  private async reachOf(row: Row): Promise<Reach | null> {
    if (row.url) {
      if (this.signIns?.state(row.id)) {
        try {
          const access = await this.signIns.access(row.id, row.url);
          return { url: row.url, key: access, header: null };
        } catch {
          return null;
        }
      }
      const key = await this.keyOf(row.id);
      return { url: row.url, key: key?.value ?? null, header: key?.header ?? null };
    }
    const cwd = this.folderOf(row.project_id);
    if (!cwd || !row.command_json) return null;
    const argv = await startable(JSON.parse(row.command_json) as string[]);
    const values = await this.valuesOf(row.project_id, JSON.parse(row.keys_json) as number[]);
    const env = { ...processEnv(), ...Object.fromEntries(OTHERS_KEYS.map((k) => [k, ''])) };
    return { argv, cwd, env: { ...env, ...values } };
  }

  /** What a bot's CLI is started with: names of variables, never the keys in them. */
  async attached(projectId: number, agentId: number): Promise<Attached[]> {
    const all = this.keys.list(projectId);
    const out: Attached[] = [];
    for (const row of this.of(projectId, agentId)) {
      const variables = (JSON.parse(row.keys_json) as number[]).map(
        (id) => all.find((k) => k.id === id)!.variable,
      );
      if (row.url) {
        // The bot's CLI proves which bot it is, and this app adds the sign-in or key (proxy.ts).
        const app = this.app();
        const by = app && new URL(`/api/tool-proxy/${row.id}`, app);
        if (by) by.hostname = '127.0.0.1';
        const through = by?.href;
        // A key in a header of its own is added by this app too: no CLI is told that header.
        if (!this.signIns?.state(row.id) && !row.key_header)
          out.push({ name: row.name, url: row.url, variable: variables[0] ?? null, through });
        else if (through)
          out.push({ name: row.name, url: through, variable: 'PM_BOARD_TOKEN', through });
      } else
        try {
          const argv = await startable(JSON.parse(row.command_json!) as string[]);
          out.push({ name: row.name, argv, variables });
        } catch (e) {
          // The bot works on without it.
          console.error(`[tools] ${row.name} cannot be started:`, (e as Error).message);
        }
    }
    return out;
  }
}

/** Encrypted on the web. This computer's own servers may do without. */
export function addressOf(text: string): string {
  const url = URL.canParse(text.trim()) ? new URL(text.trim()) : null;
  const here = url && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (!url || !(url.protocol === 'https:' || (here && url.protocol === 'http:')))
    throw new TeamError(400, 'Give an address that starts with https://');
  if (url.username || url.password)
    throw new TeamError(400, 'Leave the password out of the address and choose a key instead');
  url.hash = '';
  return url.href;
}
