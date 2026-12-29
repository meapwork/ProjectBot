// Child processes for account commands. Separate from agents/proc.ts, which merges stderr into
// stdout (that would break the status JSON) and reports exit before the output has drained.

import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { resolveArgv } from '../agents/resolve.js';

const OUTPUT_LIMIT = 64 * 1024;

export interface Running {
  /** Ends the process and everything it started. */
  kill(): void;
  write(line: string): void;
  /** No more input: a CLI that waits for some goes on. */
  end(): void;
  /** Resolves once the process is gone and its output is read. code is null if it never ran. */
  done: Promise<{ code: number | null; stdout: string; timedOut: boolean }>;
}

function killTree(child: ChildProcessWithoutNullStreams): void {
  const { pid } = child;
  if (!pid || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    // npm shims run node, which starts the real CLI: ending only the parent would leave it.
    execFile('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }, () => undefined);
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    child.kill('SIGKILL');
  }
}

export async function run(
  command: string[],
  env: Record<string, string>,
  timeoutMs: number,
  onOutput?: (chunk: string) => void,
): Promise<Running> {
  const [file, ...args] = await resolveArgv(command);
  const child = spawn(file!, args, {
    env,
    stdio: 'pipe',
    windowsHide: true,
    detached: process.platform !== 'win32',
  });
  let stdout = '';
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    killTree(child);
  }, timeoutMs);
  // A CLI that exits while we write must not take the server down.
  child.stdin.on('error', () => undefined);
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    stdout = (stdout + chunk).slice(-OUTPUT_LIMIT);
    onOutput?.(chunk);
  });
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => onOutput?.(chunk));
  const done = new Promise<{ code: number | null; stdout: string; timedOut: boolean }>(
    (resolve) => {
      let failed = false;
      child.on('error', () => {
        failed = true;
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        resolve({ code: failed ? null : code, stdout, timedOut });
      });
    },
  );
  return {
    kill: () => killTree(child),
    write: (line) => {
      if (child.stdin.writable) child.stdin.write(`${line}\n`);
    },
    end: () => child.stdin.end(),
    done,
  };
}
