import { byName } from '../../shared/names.js';
import type { VaultEntry, VaultInput } from '../../shared/vault.js';
import type { Db } from '../db.js';
import { TeamError } from '../team/service.js';
import { base32Decode, totpAt, totpStep } from '../totp.js';
import type { VaultKey } from './key.js';

interface Row {
  id: number;
  project_id: number;
  name: string;
  hint: string;
  origin: string;
  username: string;
  secret: Uint8Array;
  code_secret: Uint8Array | null;
  used_by_json: string;
  ask: number;
  last_use_at: string | null;
  last_use_by: string | null;
}

/** "shop.com/login" becomes "https://shop.com": exactly where it may be filled in. */
export function originOf(site: string, insecure = false): string | null {
  const text = site.trim();
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
    if (url.protocol !== 'https:' && !(insecure && url.protocol === 'http:')) return null;
    return url.hostname.includes('.') && !url.username ? url.origin : null;
  } catch {
    return null;
  }
}

/** What an authenticator app is given: the key by itself, or the otpauth address of a QR code. */
export function readAuthenticator(text: string): string {
  const wrong = (why: string) => new TeamError(400, why);
  let key = text.trim();
  let digits = 6;
  if (/^otpauth:/i.test(key)) {
    if (!URL.canParse(key)) throw wrong('This is not the address of an authenticator QR code');
    const url = new URL(key);
    const get = (name: string) => url.searchParams.get(name);
    digits = Number(get('digits') ?? 6);
    if (
      !/^otpauth:\/\/totp\//i.test(key) ||
      (get('algorithm') ?? 'SHA1').toUpperCase() !== 'SHA1' ||
      (get('period') ?? '30') !== '30' ||
      ![6, 7, 8].includes(digits)
    )
      throw wrong(
        'This kind of code is not supported, only the usual ones that change every 30 seconds',
      );
    key = get('secret') ?? '';
  }
  key = key.toUpperCase().replace(/[\s=-]/g, '');
  if (!/^[A-Z2-7]{16,}$/.test(key))
    throw wrong(
      'An authenticator key has at least 16 letters and digits from 2 to 7. It is not the 6-digit code',
    );
  return `${digits}:${key}`;
}

export const IN_HINT = 'Bots can read the hint. Take the secret out of it';

const about = (projectId: number, origin: string) => `${projectId}|${origin}`;

/** Saved sign-ins (docs/VAULT.md). Nothing here returns a password, except to the browser. */
export class VaultService {
  constructor(
    private readonly db: Db,
    private readonly key: VaultKey,
    /** For tests, whose websites have no https. */
    private readonly insecure = false,
  ) {}

  private view(row: Row): VaultEntry {
    return {
      id: row.id,
      projectId: row.project_id,
      name: row.name,
      hint: row.hint,
      origin: row.origin,
      username: row.username,
      codes: row.code_secret !== null,
      usedBy: JSON.parse(row.used_by_json) as VaultEntry['usedBy'],
      ask: row.ask === 1,
      lastUse: row.last_use_at ? { at: row.last_use_at, by: row.last_use_by ?? '' } : null,
    };
  }
  private rows(projectId: number): Row[] {
    return byName(
      this.db
        .prepare('SELECT * FROM vault_entries WHERE project_id = ?')
        .all(projectId) as unknown as Row[],
    );
  }
  private row(id: number): Row {
    const row = this.db.prepare('SELECT * FROM vault_entries WHERE id = ?').get(id);
    if (!row) throw new TeamError(404, 'This sign-in is not saved any more');
    return row as unknown as Row;
  }

  list(projectId: number): VaultEntry[] {
    return this.rows(projectId).map((r) => this.view(r));
  }
  listFor(projectId: number, agentId: number): VaultEntry[] {
    return this.list(projectId).filter((e) => e.usedBy === 'all' || e.usedBy.includes(agentId));
  }
  /** By the name a bot says. One it may not use is unknown to it. */
  find(projectId: number, agentId: number, name: string): VaultEntry | null {
    const wanted = name.trim().toLowerCase();
    return this.listFor(projectId, agentId).find((e) => e.name.toLowerCase() === wanted) ?? null;
  }

  async save(projectId: number, id: number | null, input: VaultInput): Promise<VaultEntry> {
    const origin = originOf(input.site, this.insecure);
    if (!origin)
      throw new TeamError(400, 'Give the address of a website with https, such as shop.com');
    const before = id === null ? null : this.row(id);
    if (before && before.project_id !== projectId) throw new TeamError(404, 'Not found');
    // The old password was given for the old address.
    if (before && before.origin !== origin && !input.password)
      throw new TeamError(400, 'For another website, type the password again');
    if (!before && !input.password) throw new TeamError(400, 'Type the password');
    if (
      this.rows(projectId).some(
        (r) => r.id !== id && r.name.toLowerCase() === input.name.toLowerCase(),
      )
    )
      throw new TeamError(409, `There is already a sign-in called ${input.name}`);
    const hint = input.hint ?? before?.hint ?? '';
    const password =
      input.password ??
      (before && hint !== before.hint
        ? await this.key.open(before.secret, about(projectId, before.origin))
        : null);
    const secret = input.password
      ? await this.key.seal(input.password, about(projectId, origin))
      : before!.secret;
    if (before?.code_secret && before.origin !== origin && input.authenticator === undefined)
      throw new TeamError(
        400,
        'For another website, give its authenticator key or remove the old one',
      );
    const codes = input.authenticator
      ? await this.key.seal(
          readAuthenticator(input.authenticator),
          `code|${about(projectId, origin)}`,
        )
      : input.authenticator === null
        ? null
        : (before?.code_secret ?? null);
    const bare = (text: string) => text.toUpperCase().replace(/[\s=-]/g, '');
    const authenticator =
      codes && (input.authenticator || hint !== before?.hint)
        ? (await this.key.open(codes, `code|${about(projectId, origin)}`)).split(':')[1]
        : null;
    if (
      (password && hint.includes(password)) ||
      (authenticator && bare(hint).includes(authenticator))
    )
      throw new TeamError(400, IN_HINT);
    const values = [
      input.name,
      hint,
      origin,
      input.username,
      secret,
      codes,
      JSON.stringify(input.usedBy),
      input.ask ? 1 : 0,
    ];
    if (before)
      this.db
        .prepare(
          'UPDATE vault_entries SET name = ?, hint = ?, origin = ?, username = ?, secret = ?, code_secret = ?, used_by_json = ?, ask = ? WHERE id = ?',
        )
        .run(...values, before.id);
    const at =
      before?.id ??
      Number(
        this.db
          .prepare(
            'INSERT INTO vault_entries (name, hint, origin, username, secret, code_secret, used_by_json, ask, project_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          )
          .run(...values, projectId, new Date().toISOString()).lastInsertRowid,
      );
    return this.view(this.row(at));
  }

  remove(id: number): void {
    this.row(id);
    this.db.prepare('DELETE FROM vault_entries WHERE id = ?').run(id);
  }

  /** For the browser only. It must never be put in an answer, a log or an error. */
  async secret(id: number, origin: string): Promise<string> {
    const row = this.row(id);
    // The owner may have changed it since the bot asked.
    if (row.origin !== origin) throw new TeamError(409, 'This sign-in is for another website now');
    return this.key.open(row.secret, about(row.project_id, row.origin));
  }

  /** The one-time code of this moment, for the browser only. Null: this sign-in has none. */
  async code(id: number, origin: string, at = Date.now()): Promise<string | null> {
    const row = this.row(id);
    if (row.origin !== origin) throw new TeamError(409, 'This sign-in is for another website now');
    if (!row.code_secret) return null;
    const kept = await this.key.open(row.code_secret, `code|${about(row.project_id, row.origin)}`);
    const [digits, key] = kept.split(':') as [string, string];
    return totpAt(base32Decode(key), totpStep(at), Number(digits));
  }

  used(id: number, by: string): void {
    this.db
      .prepare('UPDATE vault_entries SET last_use_at = ?, last_use_by = ? WHERE id = ?')
      .run(new Date().toISOString(), by, id);
  }
}
