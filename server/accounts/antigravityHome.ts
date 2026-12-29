// Antigravity with a folder of its own per login. `agy acp` takes the folder as arguments. The command
// line without `acp` refuses them, so only the direct connection can run on an added login.
// Checked with Antigravity CLI 1.6.4 on Windows.

import { linkSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import path from 'node:path';

const APP_FOLDER = 'antigravity-acp';

/**
 * Without this `agy` looks in the computer's own credential store too, and an empty folder answers as
 * whoever is signed in there.
 */
export const AGY_HOME_ENV = {
  AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1',
  AGY_CLI_DISABLE_AUTO_UPDATE: 'true',
};

export const agyTokenFile = (home: string) =>
  path.join(home, APP_FOLDER, 'antigravity-oauth-token');

export function agyInHome(home: string, args: string[]): string[] {
  if (args[0] !== 'acp') return args;
  return [
    'acp',
    '--gemini-dir',
    path.resolve(home),
    '--app-data-dir',
    APP_FOLDER,
    ...args.slice(1),
  ];
}

/**
 * `agy usage` reads only the home folder of the user. It gets an empty one for that single run, whose
 * login file is a link to the account's own.
 */
export function agyUsageHome(home: string): { env: Record<string, string>; end(): void } {
  const folder = mkdtempSync(path.join(home, 'usage-'));
  const end = () =>
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  try {
    const link = path.join(folder, '.gemini', 'antigravity-cli', 'antigravity-oauth-token');
    mkdirSync(path.dirname(link), { recursive: true, mode: 0o700 });
    try {
      linkSync(agyTokenFile(home), link);
    } catch {
      symlinkSync(agyTokenFile(home), link, 'file');
    }
  } catch (error) {
    end();
    throw error;
  }
  return { env: { ...AGY_HOME_ENV, HOME: folder, USERPROFILE: folder }, end };
}
