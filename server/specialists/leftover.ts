// A subagent's process outlives an app that was stopped hard (PM-1937). The next start ends it.

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

/** Between noting the start and the start itself, on a busy computer. */
const SAME_MS = 5_000;

const run = promisify(execFile);

/** When a process started, or null when there is none. */
export async function processStart(pid: number): Promise<number | null> {
  const [file, args] =
    process.platform === 'win32'
      ? [
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            `(Get-Process -Id ${Math.trunc(pid)}).StartTime.ToUniversalTime().ToString('o')`,
          ],
        ]
      : ['ps', ['-o', 'lstart=', '-p', String(Math.trunc(pid))]];
  try {
    const { stdout } = await run(file as string, args as string[], {
      windowsHide: true,
      timeout: 15_000,
      env: { ...process.env, LC_ALL: 'C' },
    });
    const at = Date.parse(stdout.trim());
    return Number.isFinite(at) ? at : null;
  } catch {
    return null;
  }
}

/** Whether it is still the one that was noted. Its number alone may belong to another program by now. */
export async function isLeftover(pid: number, notedAt: string): Promise<boolean> {
  const at = await processStart(pid);
  return at !== null && Math.abs(at - Date.parse(notedAt)) < SAME_MS;
}
