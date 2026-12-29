// Several parts of the app type messages into a CLI on their own: orchestrators, team messages,
// renames. A CLI still shows as idle for a moment after a message was typed, so a second one would
// land in the same prompt. Each automatic message is noted here, and the next one waits.

/** Longer than the slowest paste-to-Enter hold (Codex, 10 s; see terminalInput.ts). */
export const INPUT_GAP_MS = 12_000;
const last = new Map<number, number>();

export function noteAutomaticInput(sessionId: number, now = Date.now()): void {
  last.set(sessionId, now);
}

export function recentAutomaticInput(sessionId: number, now = Date.now()): boolean {
  const at = last.get(sessionId);
  return at !== undefined && now - at < INPUT_GAP_MS;
}
