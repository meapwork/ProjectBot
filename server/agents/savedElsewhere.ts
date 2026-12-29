import { createDecipheriv } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

// The Grok and Antigravity logins ProjectManager saved on this computer. Those tools keep one login per
// computer, so a saved one is a copy, encrypted in ProjectManager's data folder. It is only read here.

const FOLDER = { grok: 'grok-accounts', antigravity: 'antigravity-accounts' } as const;
const ID = { grok: /^grok_[a-f0-9]{32}$/, antigravity: /^acct_[a-f0-9]{24}$/ } as const;
const MAX = 128 * 1024;

export type ElsewhereTool = keyof typeof FOLDER;

/** One saved login, or null when there is none or it cannot be read. `kind` is Antigravity's second form. */
export function readElsewhere(
  dataFolder: string | null,
  tool: ElsewhereTool,
  id: string,
  kind: '' | '.unified' = '',
): string | null {
  if (!dataFolder || !ID[tool].test(id)) return null;
  const root = path.join(dataFolder, FOLDER[tool]);
  const file = path.join(root, `${id}${kind}.enc`);
  try {
    if (!existsSync(file) || statSync(file).size > MAX) return null;
    const bytes = readFileSync(file);
    const key = readFileSync(path.join(root, 'encryption.key'));
    const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
    cipher.setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString('utf8');
  } catch {
    // The other app may be writing it now, or its key is gone. The copy here still stands.
    return null;
  }
}

export function idsElsewhere(dataFolder: string | null, tool: ElsewhereTool): string[] {
  if (!dataFolder) return [];
  try {
    return readdirSync(path.join(dataFolder, FOLDER[tool]))
      .filter((name) => name.endsWith('.enc'))
      .map((name) => name.slice(0, -4))
      .filter((id) => ID[tool].test(id));
  } catch {
    return [];
  }
}

/** The names the owner gave them there. */
export function nameElsewhere(dataFolder: string, tool: ElsewhereTool, id: string) {
  try {
    const rows = JSON.parse(
      readFileSync(path.join(dataFolder, FOLDER[tool], 'registry.json'), 'utf8'),
    ) as { id?: unknown; name?: unknown }[];
    const name = rows.find((r) => r.id === id)?.name;
    return typeof name === 'string' ? name : undefined;
  } catch {
    return undefined;
  }
}
