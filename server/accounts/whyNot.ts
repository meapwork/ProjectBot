import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Claude Code answers "no limits" without a reason and writes that only in its debug log. So the log of the one
// run that asks goes to a file of ours, from which the kind of error is taken and nothing else: the rest can name
// folders and addresses. The file never outlives the run.

export interface Why {
  error: string;
  /** Asking before that is of no use. */
  waitMs?: number;
}

const OFFLINE =
  /ECONN|ENOTFOUND|EAI_AGAIN|ENET|EHOST|EPIPE|ETIMEDOUT|timeout|timed out|socket|network|certificate|self.signed/i;

export function claudeWhy(log: string): Why | null {
  const said = log.match(/^.*Failed to load usage data: .*$/gm)?.at(-1);
  if (!said) return null;
  const reason = said.slice(said.indexOf('usage data: ') + 12);
  const status = Number(/status code (\d{3})/.exec(reason)?.[1]);
  if (status === 429) {
    const seconds = Number(/not asking again for (\d+)s/.exec(log)?.[1]);
    return {
      error: 'Claude was asked for its usage too often. ProjectBot asks again later',
      ...(seconds ? { waitMs: seconds * 1000 } : {}),
    };
  }
  // Not a word about the sign-in: work can go on although this one question is refused.
  if (status === 401 || status === 403) return { error: 'Claude did not want to tell its usage' };
  if (status >= 500)
    return { error: 'Claude has trouble at the moment. ProjectBot asks again later' };
  if (!status && OFFLINE.test(reason))
    return {
      error:
        'No connection to Claude. Check the internet and VPN of the computer that runs ProjectBot',
    };
  return null;
}

/** A log for one run: what to add to its command, and what it says when the run is over. */
export function debugLog(): { args: string[]; end(): string } {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'projectbot-usage-'));
  const file = path.join(folder, 'log');
  return {
    args: ['--debug-file', file],
    end() {
      try {
        return readFileSync(file, 'utf8');
      } catch {
        return '';
      } finally {
        try {
          rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
        } catch (error) {
          console.warn(`[usage] A debug log was not deleted: ${(error as Error).message}`);
        }
      }
    },
  };
}
