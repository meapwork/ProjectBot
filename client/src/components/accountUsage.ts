import { poolBuffer, type CliAccount } from '../../../shared/accounts';
import type { UsageWindow } from '../../../shared/limits';

const day = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

export const openWindows = ({ usage }: CliAccount, now: number) =>
  (usage?.windows ?? []).filter(
    (w) =>
      !w.resetSinceReport &&
      (w.resetsAt ? Date.parse(w.resetsAt) > now : Date.parse(usage!.asOf) + 10 * 60_000 > now),
  );

const remaining = (w: UsageWindow) => {
  const left = Math.max(0, 100 - w.usedPercent);
  return `${left > 0 && left < 1 ? '<1' : Math.round(left)}% left · ${w.label}`;
};

/** A positive reading for every window of this login. Credits are separate from the plan. */
export function hasAllowance(account: CliAccount, now = Date.now()): boolean {
  if (
    account.status !== 'ready' ||
    account.apiKey ||
    account.removal ||
    account.verificationRequired ||
    account.usageError
  )
    return false;
  const windows = openWindows(account, now);
  return (
    windows.length > 0 &&
    windows.length === account.usage?.windows.length &&
    windows.every((w) => w.usedPercent >= 0 && w.usedPercent < 100)
  );
}

/** The account list shows each current window, even when there is no warning. */
export function quotaHint(account: CliAccount, now = Date.now()): string | undefined {
  if (account.removal) return 'Pending removal';
  if (account.apiKey) return undefined;
  if (account.status === 'signing-in') return 'Signing in';
  if (account.verificationRequired) return 'Google verification required';
  if (account.status !== 'ready') return 'Sign in required';
  const windows = openWindows(account, now).sort((a, b) => a.windowMinutes - b.windowMinutes);
  const lines = windows.map(remaining);
  if (windows.length && windows.length < account.usage!.windows.length)
    lines.push('Awaiting update');
  else if (windows.length && account.usageError) lines.push('Last check failed');
  if (
    account.usage?.creditsAvailable &&
    (!windows.length || windows.some((w) => w.usedPercent >= 100))
  )
    lines.push('Credits available');
  return lines.join('\n') || (account.usage?.windows.length ? 'Awaiting update' : 'Usage unknown');
}

/** The low allowance warning includes the pool's reserve, even while the login is usable. */
export function nearLimit(account: CliAccount, now = Date.now()): string | null {
  if (account.usage?.creditsAvailable) return null;
  const hit = openWindows(account, now)
    .filter((w) => w.usedPercent >= 100 - poolBuffer(w.windowMinutes))
    .sort((a, b) => b.usedPercent - a.usedPercent)[0];
  return hit ? remaining(hit) : null;
}

/** Keep a confirmed login visible while the provider checks its plan. */
export function usageWords(account: CliAccount, now = Date.now()): string {
  if (account.verificationRequired || account.apiKey || account.removal) return '';
  const { usageError, usage } = account;
  const open = openWindows(account, now);
  const full = open.filter((w) => w.usedPercent >= 100);
  if (full.length && !usage?.creditsAvailable) {
    // The last window to open again decides when it works.
    const until = full.map((w) => w.resetsAt).filter((at) => at !== null);
    const last = until.sort().at(-1);
    return `Limit reached${last ? `, back ${day.format(new Date(last))}` : ''}`;
  }
  if (open.length) {
    const parts = open.map((w) => `${w.label} ${Math.round(w.usedPercent)}% used`);
    if (full.length && usage?.creditsAvailable) parts.push('Using credits');
    return parts.join(' · ');
  }
  if (account.status !== 'ready') return '';
  if (account.usagePending) return 'Signed in · Checking usage…';
  if (usageError) return 'Signed in · Usage unavailable';
  return usage?.windows.length ? 'Signed in · Awaiting update' : 'Signed in';
}
