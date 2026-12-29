// The Grok and Antigravity logins that ProjectManager saved, as homes of their own. Its folder is only
// read. What this app copied from it before each login had a home (until PM-1766) counts too.

import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseAgyCredential } from '../agents/antigravityNative.js';
import { parseGrokAuth } from '../agents/grokAccounts.js';
import {
  type ElsewhereTool,
  idsElsewhere,
  nameElsewhere,
  readElsewhere,
} from '../agents/savedElsewhere.js';
import { agyTokenFile } from './antigravityHome.js';
import { grokAuthFile, type LoginReading } from './drivers.js';

export interface KeptLogin {
  providerId: ElsewhereTool;
  /** Its name in ProjectManager's folder. */
  id: string;
  raw: string;
  reading: LoginReading;
  label: string;
  /** When its access runs out. */
  until: number;
}

const KEPT: ElsewhereTool[] = ['antigravity', 'grok'];
export const isKept = (providerId: string): providerId is ElsewhereTool =>
  KEPT.includes(providerId as ElsewhereTool);

function read(folder: string, providerId: ElsewhereTool, id: string): KeptLogin | null {
  // Antigravity's second form holds the same login for its own store.
  const raw =
    readElsewhere(folder, providerId, id) ??
    (providerId === 'antigravity' ? readElsewhere(folder, providerId, id, '.unified') : null);
  if (!raw) return null;
  try {
    const name = nameElsewhere(folder, providerId, id);
    // The address is shown beside it.
    const of = (email: string | undefined) => (name || email)?.split('@')[0] || 'Saved login';
    if (providerId === 'grok') {
      const login = parseGrokAuth(raw);
      const until = login.expiry ? Date.parse(login.expiry) : Infinity;
      const reading = { signedIn: true, email: login.email, org: login.id };
      return { providerId, id, raw, reading, label: of(login.email), until };
    }
    const login = parseAgyCredential(raw);
    const email = login.id_token_email || undefined;
    const until = login.token.expiry ? Date.parse(login.token.expiry) : 0;
    return { providerId, id, raw, reading: { signedIn: true, email }, label: of(email), until };
  } catch {
    return null; // A form of a later version.
  }
}

/** Every saved login once, the copy that lasts longer when two folders have it. */
export function keptLogins(folders: string[]): KeptLogin[] {
  const found = new Map<string, KeptLogin>();
  for (const folder of folders)
    for (const providerId of KEPT)
      for (const id of idsElsewhere(folder, providerId)) {
        const login = read(folder, providerId, id);
        if (login && login.until > (found.get(id)?.until ?? -Infinity)) found.set(id, login);
      }
  return [...found.values()];
}

/**
 * Puts a saved login in a home. Grok hands out a new renewal token each time and refuses the one
 * before, so its copy goes without: it can never sign ProjectManager out. Google's stays good.
 */
export function seed(login: KeptLogin, home: string): void {
  if (login.providerId === 'antigravity')
    return writeFileSync(agyTokenFile(home), login.raw, { mode: 0o600 });
  const all = JSON.parse(login.raw) as Record<string, unknown>;
  for (const entry of Object.values(all))
    if (entry && typeof entry === 'object')
      delete (entry as { refresh_token?: unknown }).refresh_token;
  writeFileSync(grokAuthFile(home), JSON.stringify(all), { mode: 0o600 });
}

/** A Grok home that lives on ProjectManager's copy takes the newer one, and says how it stands. */
export function follow(folder: string, id: string, home: string): 'newer' | 'good' | 'over' {
  let until = 0;
  try {
    const own = parseGrokAuth(readFileSync(grokAuthFile(home), 'utf8'));
    if (own.renewable) return 'good'; // Signed in here since.
    until = own.expiry ? Date.parse(own.expiry) : Infinity;
  } catch {
    // Nothing usable there: the copy decides.
  }
  const login = read(folder, 'grok', id);
  if (login && login.until > until) {
    seed(login, home);
    if (login.until > Date.now()) return 'newer';
  }
  return until > Date.now() ? 'good' : 'over';
}

/** This app's earlier copy, once the owner removed the login. */
export function dropCopy(folder: string, providerId: ElsewhereTool, id: string): void {
  if (!idsElsewhere(folder, providerId).includes(id)) return;
  for (const kind of ['', '.unified'])
    rmSync(path.join(folder, `${providerId}-accounts`, `${id}${kind}.enc`), { force: true });
}
