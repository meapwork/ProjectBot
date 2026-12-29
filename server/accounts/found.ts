// Logins another program on this computer already keeps, one folder each (ProjectManager does). They
// are used where they are: copying one would leave two programs renewing the same token, and the
// provider signs out whichever comes second.

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const LOGIN_FILE: Record<string, string> = { claude: '.credentials.json', codex: 'auth.json' };

export interface FoundLogin {
  providerId: string;
  home: string;
  email: string | null;
  plan: string | null;
}

interface Registry {
  activeProfileId?: unknown;
  accounts?: { id?: unknown; email?: unknown; plan?: unknown }[];
}

const text = (value: unknown) => (typeof value === 'string' && value ? value : null);

/** The list beside the folders: names and plans only, no tokens. */
function registry(file: string): Registry {
  try {
    return (JSON.parse(readFileSync(file, 'utf8')) as Registry | null) ?? {};
  } catch {
    return {};
  }
}

export function findLogins(folder: string): FoundLogin[] {
  return Object.entries(LOGIN_FILE).flatMap(([providerId, file]) => {
    const { accounts } = registry(path.join(folder, `${providerId}-accounts.json`));
    return (Array.isArray(accounts) ? accounts : []).flatMap((a) => {
      const id = text(a.id);
      // Only a plain name: never a path out of the folder.
      if (!id || !/^[\w-]+$/.test(id)) return [];
      const home = path.join(folder, `${providerId}-accounts`, id);
      if (!existsSync(path.join(home, file))) return [];
      return [{ providerId, home, email: text(a.email), plan: text(a.plan) }];
    });
  });
}

/** What the other program's list says of one linked folder. */
export function aboutLogin(providerId: string, home: string): FoundLogin | undefined {
  const folder = path.resolve(home, '..', '..');
  return findLogins(folder).find((l) => l.providerId === providerId && l.home === home);
}

/**
 * ProjectManager copies the Claude login it uses over this computer's own. While it does, "This
 * computer" is that login, and running on the saved copy too would renew one token twice.
 */
export function isComputersOwn(providerId: string, home: string): boolean {
  if (providerId !== 'claude') return false;
  const list = registry(path.join(path.resolve(home, '..', '..'), 'claude-accounts.json'));
  return list.activeProfileId === path.basename(home);
}

/** ProjectManager's data folder: named in the environment, or beside this app. */
export function defaultFoundFolder(): string {
  return path.resolve(process.env.PROJECTMANAGER_DATA || path.join('..', 'ProjectManager', 'data'));
}
