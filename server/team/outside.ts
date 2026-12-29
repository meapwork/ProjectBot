import type { MessageRow, TeamStore } from './store.js';

/** Before what a caller of a routine's address sent (server/routines/hooks.ts). */
export const FROM_OUTSIDE = '--- Received from outside at';
const MAX_STEPS = 60;

/**
 * Whether the work of a thread began with another program or a call to a routine's address, also when it
 * came by way of other bots. Such text may be a stranger's.
 */
export function beganOutside(store: TeamStore, threadId: number): boolean {
  // Between turns the last one counts: a job it left in the background still acts for it.
  let m: MessageRow | null = store.inFlight(threadId) ?? store.lastBegun(threadId);
  for (let step = 0; m; step++) {
    if (step > MAX_STEPS || m.app_id || (m.routine && m.body.includes(FROM_OUTSIDE))) return true;
    if (!m.origin_id) return false;
    const before = store.message(m.origin_id);
    // Deleted with its bot: what it was is not known any more.
    if (!before) return true;
    m = before;
  }
  return false;
}
