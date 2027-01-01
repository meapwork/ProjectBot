import { byName } from '../../shared/names.js';
import type { VaultKeyEntry, VaultKeyInput } from '../../shared/vault.js';
import type { Db } from '../db.js';
import { TeamError } from '../team/service.js';
import type { VaultKey } from './key.js';
import { IN_HINT } from './service.js';

interface Row {
  id: number;
  project_id: number;
  name: string;
  hint: string;
  variable: string;
  secret: Uint8Array;
  version: number;
  used_by_json: string;
}

/** They steer the bot's own tool, the system or this app. A key for the tool would also change who pays. */
const TAKEN =
  /^(PATH|PATHEXT|HOME|HOMEDRIVE|HOMEPATH|USERPROFILE|APPDATA|LOCALAPPDATA|PROGRAMDATA|SYSTEMROOT|WINDIR|COMSPEC|SHELL|TEMP|TMP|TMPDIR|PORT|HOST|TERM|PSMODULEPATH|BASH_ENV|ENV|IFS|(HTTPS?|ALL|NO)_PROXY|(NODE|NPM|PYTHON|PERL|RUBY|JAVA|GIT|SSH|LD|DYLD|XDG|PM|PB|PROJECTBOT|PROJECTMANAGER|ANTHROPIC|CLAUDE|CODEX|OPENCODE|GROK|XAI|ANTIGRAVITY)_.*|RUBYOPT|OPENAI_(API_KEY|BASE_URL)|(GEMINI|GOOGLE)_API_KEY|G(H|ITHUB)_TOKEN)$/;

/** Whether a variable is one that no key may have. */
export const steers = (variable: string): boolean => TAKEN.test(variable);

const about = (projectId: number, variable: string) => `key|${projectId}|${variable}`;

/** Keys that chosen bots find in their environment (docs/VAULT.md). */
export class VaultKeys {
  constructor(
    private readonly db: Db,
    private readonly key: VaultKey,
  ) {}

  private rows(projectId: number): Row[] {
    return byName(
      this.db
        .prepare('SELECT * FROM vault_keys WHERE project_id = ?')
        .all(projectId) as unknown as Row[],
    );
  }
  private rowsFor(projectId: number, agentId: number): Row[] {
    return this.rows(projectId).filter((row) => {
      const usedBy = JSON.parse(row.used_by_json) as VaultKeyEntry['usedBy'];
      return usedBy === 'all' || usedBy.includes(agentId);
    });
  }
  private row(id: number): Row {
    const row = this.db.prepare('SELECT * FROM vault_keys WHERE id = ?').get(id);
    if (!row) throw new TeamError(404, 'This key is not saved any more');
    return row as unknown as Row;
  }

  list(projectId: number): VaultKeyEntry[] {
    return this.rows(projectId).map((row) => ({
      id: row.id,
      projectId: row.project_id,
      name: row.name,
      hint: row.hint,
      variable: row.variable,
      usedBy: JSON.parse(row.used_by_json) as VaultKeyEntry['usedBy'],
    }));
  }

  async save(projectId: number, id: number | null, input: VaultKeyInput): Promise<VaultKeyEntry> {
    const before = id === null ? null : this.row(id);
    if (before && before.project_id !== projectId) throw new TeamError(404, 'Not found');
    const { variable } = input;
    if (steers(variable))
      throw new TeamError(
        400,
        `${variable} steers the computer, this app or a bot's own AI tool. Choose another name`,
      );
    if (!input.value && before?.variable !== variable)
      throw new TeamError(
        400,
        before ? 'For another variable, paste the key again' : 'Paste the key',
      );
    if (this.rows(projectId).some((r) => r.id !== id && r.variable === variable))
      throw new TeamError(409, `${variable} is saved already`);
    const hint = input.hint ?? before?.hint ?? '';
    const value =
      input.value ??
      (before && hint !== before.hint
        ? await this.key.open(before.secret, about(projectId, before.variable))
        : null);
    if (value && hint.includes(value)) throw new TeamError(400, IN_HINT);
    const secret = input.value
      ? await this.key.seal(input.value, about(projectId, variable))
      : before!.secret;
    const values = [input.name, hint, variable, secret, JSON.stringify(input.usedBy)];
    let at = id;
    if (before)
      this.db
        .prepare(
          'UPDATE vault_keys SET name = ?, hint = ?, variable = ?, secret = ?, used_by_json = ?, version = version + ? WHERE id = ?',
        )
        // With a new hint too the bot has to hear of it.
        .run(...values, input.value || hint !== before.hint ? 1 : 0, before.id);
    else
      at = Number(
        this.db
          .prepare(
            'INSERT INTO vault_keys (name, hint, variable, secret, used_by_json, project_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          )
          .run(...values, projectId, new Date().toISOString()).lastInsertRowid,
      );
    return this.list(projectId).find((k) => k.id === at)!;
  }

  remove(id: number): void {
    this.row(id);
    this.db.prepare('DELETE FROM vault_keys WHERE id = ?').run(id);
  }

  /** Changes when a bot's keys do, so that its tool starts again with them. Tells nothing about them. */
  mark(projectId: number, agentId: number): string {
    return this.rowsFor(projectId, agentId)
      .map((row) => `${row.id}.${row.version}`)
      .join(' ');
  }
  /** The keys a bot may use. */
  idsFor(projectId: number, agentId: number): number[] {
    return this.rowsFor(projectId, agentId).map((row) => row.id);
  }
  has(projectId: number, agentId: number, variable: string): boolean {
    return this.rowsFor(projectId, agentId).some((row) => row.variable === variable);
  }
  /** Chosen keys by variable, to try a tool server with. As secret as `env`. */
  async values(projectId: number, ids: number[]): Promise<Record<string, string>> {
    const values: Record<string, string> = {};
    for (const row of this.rows(projectId).filter((r) => ids.includes(r.id)))
      values[row.variable] = await this.key.open(row.secret, about(projectId, row.variable));
    return values;
  }
  /** For the bot's first message: what is there, never the values. */
  names(projectId: number, agentId: number): string[] {
    return this.rowsFor(projectId, agentId).map(
      (row) => `${row.variable} (${row.name}${row.hint && `: ${row.hint}`})`,
    );
  }
  /** For the start of a bot's tool only. It must never be stored, shown or logged. */
  async env(projectId: number, agentId: number): Promise<Record<string, string>> {
    const env: Record<string, string> = {};
    for (const row of this.rowsFor(projectId, agentId))
      env[row.variable] = await this.key.open(row.secret, about(row.project_id, row.variable));
    return env;
  }
}
