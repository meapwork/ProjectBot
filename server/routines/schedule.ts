import type { Schedule } from '../../shared/routines.js';

/**
 * The next time after `after`, or null when there is none. `last` is the time that was due before: an
 * interval keeps its rhythm, so a late check does not push every later run back.
 */
export function nextTime(schedule: Schedule, after: number, last: number | null): number | null {
  if (schedule.kind === 'web') return null;
  if (schedule.kind === 'once') {
    const at = Date.parse(schedule.at);
    return at > after ? at : null;
  }
  if (schedule.kind === 'every') {
    const step = schedule.minutes * 60_000;
    if (last === null || last > after) return after + step;
    return last + (Math.floor((after - last) / step) + 1) * step;
  }
  const [hours, minutes] = schedule.time.split(':').map(Number) as [number, number];
  const day = new Date(after);
  for (let i = 0; i <= 7; i++) {
    // Built from local parts, so 09:00 stays 09:00 when the clocks change.
    const at = new Date(day.getFullYear(), day.getMonth(), day.getDate() + i, hours, minutes);
    if (at.getTime() > after && schedule.days.includes(at.getDay())) return at.getTime();
  }
  return null;
}

/** Where a run that is still to come belongs, seen from now. It differs from `planned` only when the clock or the
 *  time zone of the computer was changed since: planned with the clock in 2030, a daily run would be years away. */
export function replanned(schedule: Schedule, now: number, planned: number): number {
  if (planned <= now || schedule.kind === 'once' || schedule.kind === 'web') return planned;
  if (schedule.kind === 'every' && planned - now <= schedule.minutes * 60_000) return planned;
  return nextTime(schedule, now, null) ?? planned;
}
