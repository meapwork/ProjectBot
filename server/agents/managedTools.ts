// The app's own copies of the agent CLIs, in <data>/tools/<provider>/<version>-<stamp>/.
// scripts/install-tool.mjs writes them; `current.json` beside them says which one is in use.
//
// An installed copy wins over the one on PATH: the owner clicked for it, and it can be updated or
// removed here without touching the computer's own. Commands stay stored by their plain name
// ("codex"), and resolveArgv() swaps in the copy when a process starts.

import { execFile } from 'node:child_process';
import { existsSync, readFileSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PROVIDER_BY_BINARY: Record<string, string> = {
  claude: 'claude',
  codex: 'codex',
  grok: 'grok',
  agy: 'antigravity',
  opencode: 'opencode',
  muse: 'muse',
  copilot: 'copilot',
  cline: 'cline',
  devin: 'devin',
  'vibe-acp': 'mistral',
};

export interface ManagedTool {
  version: string;
  path: string;
  /** Switches the CLI's own updater off, which would write to the computer's copy. */
  env: Record<string, string>;
}

let root: string | null = null;

export function setToolsRoot(dataDir: string): void {
  root = path.join(path.resolve(dataDir), 'tools');
}

export const toolsRoot = (): string | null => root;

/** scripts/install-tool.mjs, from the source tree and from the compiled server in dist/server. */
export function installerScript(): string {
  const file = fileURLToPath(new URL('../../scripts/install-tool.mjs', import.meta.url));
  return file.includes(`${path.sep}dist${path.sep}`)
    ? path.resolve(path.dirname(file), '../../scripts/install-tool.mjs')
    : file;
}

/** The app's copy of a CLI, or null when there is none (or its files are gone). */
export function managedTool(providerId: string): ManagedTool | null {
  if (!root) return null;
  const home = path.join(root, providerId);
  try {
    const current = JSON.parse(readFileSync(path.join(home, 'current.json'), 'utf8')) as {
      version: string;
      file: string;
      env?: Record<string, string>;
    };
    const file = path.resolve(home, current.file);
    if (!file.startsWith(home + path.sep) || !existsSync(file)) return null;
    return { version: current.version, path: file, env: current.env ?? {} };
  } catch {
    return null;
  }
}

/** The app's copy for a command typed by its plain name. */
export function managedBinary(command: string): string | null {
  const id = Object.hasOwn(PROVIDER_BY_BINARY, command) ? PROVIDER_BY_BINARY[command]! : null;
  return id ? (managedTool(id)?.path ?? null) : null;
}

/** Environment for agent processes. Only tools with a copy here add anything. */
export function managedEnv(): Record<string, string> {
  if (!root) return {};
  return Object.assign(
    {},
    ...Object.values(PROVIDER_BY_BINARY).map((id) => managedTool(id)?.env ?? {}),
  ) as Record<string, string>;
}

/** Goes back to the computer's copy. Files a program still holds are left for the next install. */
export function removeManagedTool(providerId: string): boolean {
  if (!root || !Object.values(PROVIDER_BY_BINARY).includes(providerId)) return false;
  const home = path.join(root, providerId);
  if (!existsSync(path.join(home, 'current.json'))) return false;
  rmSync(path.join(home, 'current.json'));
  const gone = path.join(root, `.old-${providerId}-${Date.now().toString(36)}`);
  try {
    renameSync(home, gone);
    rmSync(gone, { recursive: true, force: true });
  } catch (e) {
    console.warn('[tools] some files stay until nothing uses them:', (e as Error).message);
  }
  return true;
}

let latest: { at: number; versions: Promise<Record<string, string | null>> } | null = null;

/** Newest release per provider, null where it could not be read. Asked at most every 5 minutes. */
export function latestVersions(): Promise<Record<string, string | null>> {
  if (latest && Date.now() - latest.at < 5 * 60_000) return latest.versions;
  const versions = new Promise<Record<string, string | null>>((resolve, reject) =>
    execFile(
      process.execPath,
      [installerScript(), 'latest'],
      { timeout: 30_000, windowsHide: true },
      (error, stdout) => {
        try {
          if (error) throw error;
          resolve(JSON.parse(stdout) as Record<string, string | null>);
        } catch (e) {
          latest = null;
          reject(new Error('Could not check for updates', { cause: e }));
        }
      },
    ),
  );
  latest = { at: Date.now(), versions };
  return versions;
}
