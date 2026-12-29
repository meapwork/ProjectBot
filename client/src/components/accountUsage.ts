import type { CliAccount } from '../../../shared/accounts';

/** Percent left from which it is said in red. */
const NEAR = 5;
const day = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

const openWindows = ({ usage }: CliAccount, now: number) =>
  (usage?.windows ?? []).filter(
    (w) => !w.resetSinceReport && (!w.resetsAt || Date.parse(w.resetsAt) > now),
  );

/** The limit with the least left, when that is little. */
export function nearLimit(account: CliAccount, now = Date.now()): string | null {
  const [w] = openWindows(account, now).sort((a, b) => b.usedPercent - a.usedPercent);
  const left = w ? Math.max(0, Math.round(100 - w.usedPercent)) : 100;
  return w && left <= NEAR ? `${left}% left · ${w.label}` : null;
}

/** One line on what is left of a login's plan. Empty when nothing is known. */
export function usageWords(account: CliAccount, now = Date.now()): string {
  const { usageError } = account;
  const open = openWindows(account, now);
  const full = open.filter((w) => w.usedPercent >= 100);
  if (full.length) {
    // The last window to open again decides when it works.
    const until = full.map((w) => w.resetsAt).filter((at) => at !== null);
    const last = until.sort().at(-1);
    return `Limit reached${last ? `, back ${day.format(new Date(last))}` : ''}`;
  }
  if (open.length)
    return open.map((w) => `${w.label} ${Math.round(w.usedPercent)}% used`).join(' · ');
  return usageError && account.status === 'ready' ? 'Usage unknown' : '';
}
