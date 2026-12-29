import { spawn } from 'node:child_process';
import { realpathSync, statSync } from 'node:fs';
import { readdir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { ROUTINE_CHECK_MAX } from '../../shared/routines.js';
import { TeamError } from '../team/service.js';

export const CHECK_TIMEOUT_MS = 30_000;
export const CHECK_MAX_BYTES = 16 * 1024;
export const CHECK_KILL_BYTES = 256 * 1024;

const MAX_STDERR_BYTES = 4 * 1024;
const MAX_SCAN_DEPTH = 4;
const MAX_SCAN_ENTRIES = 2_000;
const MAX_LISTED_SCRIPTS = 200;

const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'coverage',
  'data',
  '__pycache__',
  '.venv',
  'venv',
]);

const REFUSED_EXTS = new Set(['.bat', '.cmd', '.exe', '.com']);

export type CheckResult =
  | { outcome: 'nothing' }
  | { outcome: 'output'; output: string; truncated: boolean }
  | { outcome: 'failed'; reason: string };

export interface CheckRunOptions {
  timeoutMs?: number;
  maxBytes?: number;
  killBytes?: number;
  signal?: AbortSignal;
  platform?: NodeJS.Platform;
}

export type CheckRunner = (
  projectRoot: string,
  relPath: string,
  options?: CheckRunOptions,
) => Promise<CheckResult>;

export interface ResolvedCheckScript {
  clean: string;
  realRoot: string;
  fullPath: string;
  command: string;
  args: string[];
}

const isInside = (root: string, target: string): boolean => {
  const inside = path.relative(root, target);
  return !inside.startsWith('..') && !path.isAbsolute(inside);
};

export function normalizeCheckScript(raw: string): string {
  let clean = raw.trim().replaceAll('\\', '/');
  while (clean.startsWith('./')) clean = clean.slice(2);
  if (!clean) throw new TeamError(400, 'Choose a check script path');
  if (clean.length > ROUTINE_CHECK_MAX)
    throw new TeamError(400, `Check script path must be at most ${ROUTINE_CHECK_MAX} characters`);
  if ([...clean].some((ch) => ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f))
    throw new TeamError(400, 'Check script path contains invalid characters');
  if (clean.startsWith('/') || /^[a-zA-Z]:/.test(clean))
    throw new TeamError(400, 'Use a path inside the project folder, not an absolute path');
  const parts = clean.split('/');
  if (parts.some((p) => !p || p === '..' || p === '.' || p.toLowerCase() === '.git'))
    throw new TeamError(400, 'Check script path must stay inside the project folder');
  return clean;
}

function runnerFor(
  fullPath: string,
  mode: number,
  platform: NodeJS.Platform = process.platform,
): { command: string; args: string[] } | null {
  const ext = path.extname(fullPath).toLowerCase();
  if (REFUSED_EXTS.has(ext)) return null;
  if (ext === '.js' || ext === '.mjs' || ext === '.cjs')
    return { command: process.execPath, args: [fullPath] };
  if (ext === '.py')
    return { command: platform === 'win32' ? 'python' : 'python3', args: [fullPath] };
  if (ext === '.ps1') {
    if (platform !== 'win32') return null;
    const ps = path.join(
      process.env.SystemRoot ?? 'C:\\Windows',
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe',
    );
    return { command: ps, args: ['-NoProfile', '-NonInteractive', '-File', fullPath] };
  }
  if (ext === '.sh') {
    if (platform === 'win32') return null;
    return { command: '/bin/sh', args: [fullPath] };
  }
  if (platform !== 'win32' && (mode & 0o111) !== 0) return { command: fullPath, args: [] };
  return null;
}

export function resolveCheckScriptSync(
  projectRoot: string,
  rel: string,
  platform: NodeJS.Platform = process.platform,
): ResolvedCheckScript {
  const clean = normalizeCheckScript(rel);
  let realRoot: string;
  try {
    realRoot = realpathSync(projectRoot);
  } catch {
    throw new TeamError(400, 'Project folder not found');
  }
  let real: string;
  try {
    real = realpathSync(path.resolve(realRoot, clean));
  } catch {
    throw new TeamError(400, 'Check script not found in this project');
  }
  if (!isInside(realRoot, real))
    throw new TeamError(400, 'Check script must be inside the project folder');
  let mode: number;
  try {
    const st = statSync(real);
    if (!st.isFile()) throw new TeamError(400, 'Choose a script file, not a folder');
    mode = st.mode;
  } catch (e) {
    if (e instanceof TeamError) throw e;
    throw new TeamError(400, 'Check script not found in this project');
  }
  const runner = runnerFor(real, mode, platform);
  if (!runner) {
    const extra = platform === 'win32' ? '.ps1' : '.sh, or an executable file';
    throw new TeamError(
      400,
      `Unsupported check script type. Use .js, .mjs, .cjs, .py, or ${extra}.`,
    );
  }
  return { clean, realRoot, fullPath: real, ...runner };
}

export function validateCheckScript(
  projectRoot: string,
  rel: string,
  platform: NodeJS.Platform = process.platform,
): string {
  return resolveCheckScriptSync(projectRoot, rel, platform).clean;
}

export async function listProjectScripts(
  projectRoot: string,
  platform: NodeJS.Platform = process.platform,
): Promise<string[]> {
  let realRoot: string;
  try {
    realRoot = await realpath(projectRoot);
  } catch {
    return [];
  }
  const found: string[] = [];
  let seen = 0;

  async function walk(dir: string, relDir: string, depth: number): Promise<void> {
    if (depth > MAX_SCAN_DEPTH || seen >= MAX_SCAN_ENTRIES || found.length >= MAX_LISTED_SCRIPTS)
      return;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (seen >= MAX_SCAN_ENTRIES || found.length >= MAX_LISTED_SCRIPTS) return;
      seen++;
      const name = entry.name;
      if (entry.isDirectory()) {
        if (name.startsWith('.') || SKIP_DIRS.has(name)) continue;
        await walk(path.join(dir, name), relDir ? `${relDir}/${name}` : name, depth + 1);
        continue;
      }
      if (!entry.isFile() && !entry.isSymbolicLink()) continue;
      const rel = relDir ? `${relDir}/${name}` : name;
      if (rel.length > ROUTINE_CHECK_MAX) continue;
      try {
        const real = await realpath(path.join(dir, name));
        if (!isInside(realRoot, real)) continue;
        const st = await stat(real);
        if (!st.isFile()) continue;
        if (!runnerFor(real, st.mode, platform)) continue;
        found.push(rel);
      } catch {
        // Broken symlink or unreadable file: skip it.
      }
    }
  }

  await walk(realRoot, '', 0);
  found.sort((a, b) => a.localeCompare(b));
  return found;
}

function firstLine(bufs: Buffer[]): string {
  const text = Buffer.concat(bufs).toString('utf8');
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed) return trimmed.slice(0, 200);
  }
  return '';
}

export function runCheckScript(
  projectRoot: string,
  rel: string,
  options: CheckRunOptions = {},
): Promise<CheckResult> {
  const timeoutMs = options.timeoutMs ?? CHECK_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? CHECK_MAX_BYTES;
  const killBytes = options.killBytes ?? CHECK_KILL_BYTES;
  let resolved: ResolvedCheckScript;
  try {
    resolved = resolveCheckScriptSync(projectRoot, rel, options.platform);
  } catch (e) {
    return Promise.resolve({
      outcome: 'failed',
      reason: e instanceof TeamError ? e.message : (e as Error).message,
    });
  }
  if (options.signal?.aborted) {
    return Promise.resolve({ outcome: 'failed', reason: 'Stopped' });
  }

  return new Promise<CheckResult>((resolve) => {
    let settled = false;
    let timedOut = false;
    let aborted = false;
    let tooMuch = false;
    let truncated = false;
    let totalBytes = 0;
    let stdoutBytes = 0;
    let stderrBytes = 0;
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];

    const child = spawn(resolved.command, resolved.args, {
      cwd: resolved.realRoot,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    const killChild = () => {
      try {
        child.kill();
      } catch {
        // Already exited.
      }
    };

    const timer = setTimeout(() => {
      timedOut = true;
      killChild();
    }, timeoutMs);
    timer.unref();

    const onAbort = () => {
      aborted = true;
      killChild();
    };
    options.signal?.addEventListener('abort', onAbort, { once: true });

    const finish = (result: CheckResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      resolve(result);
    };

    child.stdout?.on('data', (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes > killBytes) {
        tooMuch = true;
        killChild();
        return;
      }
      const room = maxBytes - stdoutBytes;
      if (room <= 0) {
        truncated = true;
        return;
      }
      if (chunk.length > room) {
        stdoutChunks.push(chunk.subarray(0, room));
        stdoutBytes += room;
        truncated = true;
      } else {
        stdoutChunks.push(chunk);
        stdoutBytes += chunk.length;
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes > killBytes) {
        tooMuch = true;
        killChild();
        return;
      }
      const room = MAX_STDERR_BYTES - stderrBytes;
      if (room <= 0) return;
      const slice = chunk.length > room ? chunk.subarray(0, room) : chunk;
      stderrChunks.push(slice);
      stderrBytes += slice.length;
    });

    child.on('error', (err) => {
      finish({ outcome: 'failed', reason: `Could not start the check script: ${err.message}` });
    });

    child.on('close', (code, sig) => {
      if (aborted) return finish({ outcome: 'failed', reason: 'Stopped' });
      if (timedOut)
        return finish({
          outcome: 'failed',
          reason: `Check script timed out after ${Math.round(timeoutMs / 1000)} s`,
        });
      if (tooMuch)
        return finish({ outcome: 'failed', reason: 'Check script printed too much output' });
      if (code !== 0) {
        const line = firstLine(stderrChunks);
        const status = code ?? sig ?? '?';
        return finish({
          outcome: 'failed',
          reason: line
            ? `Check script failed (exit ${status}): ${line}`
            : `Check script failed (exit ${status})`,
        });
      }
      const output = Buffer.concat(stdoutChunks).toString('utf8').trim();
      if (!output) return finish({ outcome: 'nothing' });
      finish({ outcome: 'output', output, truncated });
    });
  });
}

export function formatCheckOutput(
  script: string,
  output: string,
  truncated: boolean,
  room: number,
): string {
  const head = `--- Check script output (${script}) ---\n`;
  const end = '\n--- End of check script output ---';
  const note = '\n(The rest was left out: output limit reached.)';
  const clean = output.replaceAll('\u2028', '\n').replaceAll('\u2029', '\n');
  const maxBody = Math.max(0, room - head.length - end.length);
  if (!truncated && clean.length <= maxBody) return head + clean + end;
  const kept = Math.max(0, maxBody - note.length);
  return head + clean.slice(0, kept) + note + end;
}
