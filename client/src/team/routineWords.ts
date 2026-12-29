import type { RoutineRun, RoutineRunStatus, Schedule } from '../../../shared/routines';

export const WEEK = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_NAMES = [
  'Sundays',
  'Mondays',
  'Tuesdays',
  'Wednesdays',
  'Thursdays',
  'Fridays',
  'Saturdays',
];

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

export function scheduleWords(s: Schedule): string {
  if (s.kind === 'web') return 'When its address is called';
  if (s.kind === 'once') return `Once, ${when(s.at)}`;
  if (s.kind === 'every') {
    if (s.minutes % 60) return `Every ${s.minutes} minutes`;
    return s.minutes === 60 ? 'Every hour' : `Every ${s.minutes / 60} hours`;
  }
  const days = [...new Set(s.days)].sort();
  const key = days.join('');
  const named =
    key === '0123456'
      ? 'Every day'
      : key === '12345'
        ? 'Weekdays'
        : key === '06'
          ? 'Weekends'
          : new Intl.ListFormat('en').format(days.map((d) => DAY_NAMES[d]!));
  return `${named} at ${s.time}`;
}

const RUN_WORDS: Record<RoutineRunStatus, string> = {
  running: 'Working on it now',
  done: 'Done',
  quiet: 'Nothing new',
  failed: 'Failed',
  stopped: 'Stopped',
  missed: 'Missed',
  skipped: 'Skipped',
};

export const runWords = (run: RoutineRun): string =>
  run.status === 'running'
    ? RUN_WORDS.running
    : `${RUN_WORDS[run.status]}, ${when(run.endedAt ?? run.startedAt)}${run.note ? `: ${run.note}` : ''}${run.dueAt ? ` (late: due ${when(run.dueAt)})` : ''}`;

/** An end is a day for the owner, whatever the hour. */
export const endWords = (iso: string): string =>
  new Date(iso).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

export const nextWords = (iso: string | null): string => (iso ? `Next: ${when(iso)}` : 'Finished');
