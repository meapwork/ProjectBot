import { isCodexFree, poolBuffer, type PoolMode } from '../../shared/accounts.js';
import type { ProviderLimits } from '../../shared/limits.js';

type Login = number | null;

export interface PoolTurn {
  model?: string | null | undefined;
  reasoningEffort?: string | null | undefined;
  /** Undefined for a new conversation. Null means the computer's login. */
  current?: Login;
  movingBot?: number;
  /** Keep unavailable logins for wait times, but leave them out of the comparison. */
  held?: (id: Login) => boolean;
}

export interface PoolMember {
  id: Login;
  free: boolean;
  /** Percentage points until the first buffer. Null means unread. */
  room: number | null;
  peak: number;
  reset: number;
}

export function poolMember(
  id: Login,
  providerId: string,
  plan: string | null | undefined,
  limits: ProviderLimits | null,
  now: number,
): PoolMember {
  let room: number | null = null;
  let peak = 0;
  let reset = Infinity;
  let longest = -1;
  for (const w of limits?.windows ?? []) {
    const end = w.resetsAt ? Date.parse(w.resetsAt) : null;
    if (end === null && Date.parse(limits!.asOf) + 10 * 60_000 <= now) continue;
    const expired = w.resetSinceReport || (end !== null && end <= now);
    if (!expired && end !== null && w.windowMinutes > longest) {
      reset = end;
      longest = w.windowMinutes;
    }
    const used = expired ? 0 : w.usedPercent;
    peak = Math.max(peak, used);
    room = Math.min(room ?? 100, 100 - poolBuffer(w.windowMinutes) - used);
  }
  const free = isCodexFree(providerId, limits?.accountPlan ?? plan);
  if (limits?.creditsAvailable) return { id, free, room: 100, peak: 0, reset };
  return { id, free, room, peak, reset };
}

const SAME_RESET_MS = 10 * 60_000;

/** Put the selected account first and keep the others for retries of the same model. */
export function poolOrder(
  members: PoolMember[],
  mode: PoolMode,
  { current, held }: PoolTurn,
  assigned: ReadonlyMap<Login, number>,
  preferred?: Login,
): Login[] {
  const paid: PoolMember[] = [];
  const free: PoolMember[] = [];
  const near: PoolMember[] = [];
  const waiting: Login[] = [];
  for (const member of members) {
    if (held?.(member.id)) waiting.push(member.id);
    else if (member.room !== null && member.room <= 0) near.push(member);
    else (member.free ? free : paid).push(member);
  }

  function rank(open: PoolMember[]): Login[] {
    if (open.length < 2) return open.map((m) => m.id);
    let first = open[0]!;
    if (mode === 'order') {
      // Two barely different readings can describe the same reset. Keep the order in that case.
      for (const candidate of open) {
        const gap = first.reset - candidate.reset;
        const tied = candidate.reset === first.reset || Math.abs(gap) < SAME_RESET_MS;
        if (tied ? candidate.id === current : gap > 0) first = candidate;
      }
      open.sort((a, b) => a.reset - b.reset);
    } else {
      const stay = open.find((m) => m.id === current);
      const known = open.flatMap((m) => (m.room === null ? [] : [m.room]));
      const estimate = known.length ? known.reduce((a, b) => a + b, 0) / known.length : 50;
      const share = (m: PoolMember) => (m.room ?? estimate) / (1 + (assigned.get(m.id) ?? 0));
      open.sort((a, b) => share(b) - share(a));
      const best = open[0]!;
      first = stay && share(best) <= share(stay) * 1.25 ? stay : best;
    }
    return [first.id, ...open.filter((m) => m !== first).map((m) => m.id)];
  }

  const open = [...rank(paid), ...rank(free)];
  if (mode === 'order' && preferred !== undefined && open.includes(preferred)) {
    open.splice(open.indexOf(preferred), 1);
    open.unshift(preferred);
  }
  near.sort((a, b) => a.peak - b.peak || Number(b.id === current) - Number(a.id === current));
  return [...open, ...near.map((m) => m.id), ...waiting];
}
