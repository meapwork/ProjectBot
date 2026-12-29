import { readFileSync } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import path from 'node:path';
import type { ContextFill } from '../../shared/team.js';

// How full a conversation's context window is, from what the CLI itself recorded. No estimate: without
// a reading the answer is null, and the app says so.

const TAIL_BYTES = 512 * 1024;

async function tail(file: string): Promise<string[]> {
  const { size } = await stat(file);
  const from = Math.max(0, size - TAIL_BYTES);
  const handle = await open(file, 'r');
  try {
    const buffer = Buffer.alloc(size - from);
    await handle.read(buffer, 0, buffer.length, from);
    return buffer.toString('utf8').split('\n');
  } finally {
    await handle.close();
  }
}

const number = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;

/** Codex writes the size of the last request and the model's window after every turn. */
export async function codexContext(rollout: string): Promise<ContextFill | null> {
  const lines = await tail(rollout);
  for (let i = lines.length - 1; i >= 0; i--) {
    // A compaction after the last reading: that reading is out of date.
    if (lines[i]!.includes('"type":"compacted"')) return null;
    if (!lines[i]!.includes('"token_count"')) continue;
    try {
      const info = JSON.parse(lines[i]!).payload?.info;
      const used = number(info?.last_token_usage?.total_tokens);
      const window = number(info?.model_context_window);
      if (used !== null && window) return { used, window };
    } catch {
      // A cut first line.
    }
  }
  return null;
}

/** Claude reports it to its status line only; scripts/claude-statusline.mjs keeps the last report. */
export function claudeContext(dataDir: string, conversationId: string): ContextFill | null {
  try {
    const saved = JSON.parse(
      readFileSync(path.join(dataDir, 'claude-context', `${conversationId}.json`), 'utf8'),
    ) as { used?: unknown; window?: unknown };
    const used = number(saved.used);
    const window = number(saved.window);
    return used !== null && window ? { used, window } : null;
  } catch {
    return null;
  }
}
