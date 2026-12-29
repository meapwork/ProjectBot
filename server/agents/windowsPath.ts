// On Windows a process inherits PATH from when this app started. A program installed
// later (Node, for example) is invisible until restart. Reading the user and machine
// path at each start picks up those folders. A PATH the caller sets is left as given.

import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const USER_KEY = 'HKCU\\Environment';
const MACHINE_KEY = 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment';

export function splitPath(value: string): string[] {
  return value
    .split(';')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

/** First spelling wins. Comparison ignores case, so the same folder in another case is skipped. */
export function joinPath(entries: readonly string[]): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of entries) {
    const key = entry.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry);
  }
  return out.join(';');
}

/** Launch folders first, then folders that showed up in the registry since. */
export function freshWindowsPath(launch: string, added: readonly string[]): string {
  return joinPath([...splitPath(launch), ...added]);
}

/** `%NAME%` from the environment. An unknown name stays, so a broken value is still visible. */
export function expandWindowsVars(value: string, env: NodeJS.ProcessEnv = process.env): string {
  return value.replace(/%([^%]+)%/g, (whole, name: string) => {
    const found = Object.keys(env).find((key) => key.toLowerCase() === name.toLowerCase());
    const replacement = found ? env[found] : undefined;
    return replacement ? replacement : whole;
  });
}

/** The data column of `reg query ... /v Path`. Empty when the line is not a path value. */
export function pathFromRegQuery(text: string): string {
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*path\s+REG_(?:EXPAND_)?SZ\s+(.*)$/i.exec(line);
    if (match?.[1]) return match[1].trim();
  }
  return '';
}

function pathKey(env: Record<string, string>): string | undefined {
  return Object.keys(env).find((key) => key.toUpperCase() === 'PATH');
}

/**
 * Writes a fresh Windows path into `env`. When `extra` names PATH, that value is the
 * only one kept and nothing is merged into it.
 */
export function applyFreshWindowsPath(
  env: Record<string, string>,
  extra: Record<string, string>,
  added: readonly string[],
): void {
  const explicit = pathKey(extra);
  if (explicit) {
    const value = extra[explicit] ?? '';
    for (const key of Object.keys(env)) if (key.toUpperCase() === 'PATH') delete env[key];
    env[explicit] = value;
    return;
  }
  const key = pathKey(env) ?? 'PATH';
  const launch = env[key] ?? '';
  for (const other of Object.keys(env))
    if (other.toUpperCase() === 'PATH' && other !== key) delete env[other];
  env[key] = freshWindowsPath(launch, added);
}

/** User path, then machine path. `query` is `reg query` output for one key. A missing key is skipped. */
export function registryPathEntries(
  query: (key: string) => string,
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  return [USER_KEY, MACHINE_KEY].flatMap((key) => {
    try {
      return splitPath(expandWindowsVars(pathFromRegQuery(query(key)), env));
    } catch {
      return [];
    }
  });
}

function regExe(): string {
  const root = process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows';
  return join(root, 'System32', 'reg.exe');
}

function queryRegistryPath(key: string): string {
  return execFileSync(regExe(), ['query', key, '/v', 'Path'], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 5_000,
  });
}

/** Folders in the user and machine path right now. Empty off Windows, or when the registry cannot be read. */
export function currentWindowsPathEntries(): string[] {
  if (process.platform !== 'win32') return [];
  return registryPathEntries(queryRegistryPath);
}
