import { createElement, useEffect, useState, useSyncExternalStore } from 'react';
import { planCounts, type CliAccount, type ProviderAccounts } from '../../../shared/accounts';
import { OWN_LOGIN } from '../../../shared/team';
import { serialPoll } from '../lib/serialPoll';
import type { DropdownOption } from './Dropdown';
import { hasAllowance, quotaHint } from './accountUsage';
import { accountsApi } from './accountsApi';
import { loginName, loginPlan } from './loginLabel';

/** Of an account that is an API key: choosing it spends money. */
export const BILLED = 'API key, billed per use';
/** Who it is and in which team, under its name in a list. */
const loginSub = (a: CliAccount) =>
  a.apiKey
    ? BILLED
    : [a.email === loginName(a) ? null : a.email, loginPlan(a)].filter(Boolean).join(' · ') ||
      undefined;

const FRESH_MS = 60_000;
let kept: { at: number; list: Promise<ProviderAccounts[]> } | null = null;
let lastAccounts: ProviderAccounts[] | null = null;
const revisions = new Map<string, number>();
const listeners = new Set<() => void>();
const subscribe = (redraw: () => void) => {
  listeners.add(redraw);
  return () => {
    listeners.delete(redraw);
  };
};

export function accountsChanged(provider: string) {
  kept = null;
  lastAccounts = null;
  for (const id of ['', provider]) revisions.set(id, (revisions.get(id) ?? 0) + 1);
  for (const redraw of listeners) redraw();
}

/** Reload the shared account list when stale or forced (for example when opening a picker). */
export function refreshAccounts(force = false): void {
  if (!force && kept && Date.now() - kept.at <= FRESH_MS) return;
  kept = null;
  revisions.set('', (revisions.get('') ?? 0) + 1);
  for (const redraw of listeners) redraw();
}

export const accountRevision = (provider = '') => revisions.get(provider) ?? 0;

export const useAccountRevision = (provider = '') =>
  useSyncExternalStore(subscribe, () => revisions.get(provider) ?? 0);

export const readyMember = (a: CliAccount) =>
  a.status === 'ready' && !a.apiKey && !a.leftOut && !a.removal && !a.verificationRequired;

/** Settings watches the same list as the model pickers, including the last good reading on error. */
export function useAccountList(live = false) {
  const revision = useAccountRevision();
  const [accounts, setAccounts] = useState<ProviderAccounts[] | null>(() => lastAccounts);
  const [error, setError] = useState('');
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let here = true;
    let first = true;
    const read = async () => {
      if (!first || !kept || Date.now() - kept.at > FRESH_MS) {
        kept = { at: Date.now(), list: accountsApi.list() };
      }
      first = false;
      const request = kept;
      try {
        const list = await request.list;
        const safe = Array.isArray(list) ? list : [];
        if (kept === request) lastAccounts = safe;
        if (!here) return;
        setAccounts(safe);
        setError('');
      } catch (e) {
        if (kept === request) kept = null;
        if (here) setError((e as Error).message);
      } finally {
        // A failed refresh can leave an old reading on screen past its reset time.
        if (here && live) setNow(Date.now());
      }
    };
    const stop = live ? serialPoll(read, 30_000, { pauseWhenHidden: true }) : void read();
    return () => {
      here = false;
      stop?.();
    };
  }, [revision, live]);
  useEffect(() => {
    if (live) return;
    const onFocus = () => refreshAccounts(false);
    const onVisible = () => {
      if (document.visibilityState === 'visible') refreshAccounts(false);
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [live]);
  return { accounts, error, now };
}

/** A picker uses the shared reading for up to a minute. */
export function useAccounts(live = false): ProviderAccounts[] {
  return useAccountList(live).accounts ?? [];
}

/** In a list of logins: leave it to the app. */
export const ANY_LOGIN = -1;
/** Resolve the login shown when there is no pool. A saved pin never falls through
 * to whichever account happens to be first in the last response. */
export function selectedLogin(
  provider: ProviderAccounts | undefined,
  pin: number | null,
  model?: string | null,
) {
  if (!provider) return;
  if (pin !== null) return provider.accounts.find((a) => (a.id ?? OWN_LOGIN) === pin);
  if (provider.pool) return;
  if (model && !planCounts(provider.providerId, model)) return;
  const ready = provider.accounts.filter(readyMember);
  const terminal = ready.find((a) => a.id === null);
  if (!provider.byKey) return terminal;
  return ready.find((a) => a.inUse) ?? ready.find((a) => a.id !== null) ?? terminal;
}
export const loginValue = (
  accountId: number | null,
  provider?: ProviderAccounts,
  model?: string | null,
) => {
  if (accountId !== null) return accountId;
  const selected = selectedLogin(provider, accountId, model);
  return selected ? (selected.id ?? OWN_LOGIN) : ANY_LOGIN;
};
export const loginFrom = (value: number) => (value === ANY_LOGIN ? null : value);

function allowanceDot(account: CliAccount, now: number) {
  if (account.apiKey) return;
  const available = hasAllowance(account, now);
  const title = available ? 'Plan allowance available' : 'No confirmed plan allowance';
  return createElement('span', {
    className: 'status-dot',
    style: { background: available ? 'var(--good)' : 'var(--border-control)' },
    role: 'img',
    'aria-label': title,
    title,
  });
}

/** The choices for a login; null when there is only one, so nothing to choose. */
export function loginOptions(
  accounts: ProviderAccounts[],
  providerId: string,
  current: number | null,
  now = Date.now(),
): DropdownOption<number>[] | null {
  const provider = accounts.find((p) => p.providerId === providerId);
  const logins = (provider?.accounts ?? []).filter((a) => {
    if ((a.id ?? OWN_LOGIN) === current) return true;
    if (a.removal) return false;
    // A signed-out terminal slot isn't a second account. Keep existing pins and
    // saved logins reserved for manual use, including ones outside the pool.
    return a.id !== null || (a.status === 'ready' && !a.leftOut);
  });
  if (!logins.length && current === null) return null;
  if (logins.length === 1 && logins[0]!.id === null && current === null && !provider?.pool)
    return null;
  const poolCount = logins.filter(readyMember).length;
  const details = (a: CliAccount) => ({
    sub:
      [loginSub(a), provider?.pool && a.leftOut && 'Not in pool'].filter(Boolean).join(' · ') ||
      undefined,
    hint: quotaHint(a, now),
    icon: allowanceDot(a, now),
  });
  const options: DropdownOption<number>[] = logins.map((a) => ({
    value: a.id ?? OWN_LOGIN,
    label: loginName(a),
    ...details(a),
  }));
  if (provider?.pool) {
    options.unshift({
      value: ANY_LOGIN,
      label: poolCount > 1 ? `Pool (${poolCount} accounts)` : 'Pool',
      sub:
        poolCount === 0
          ? 'No ready accounts in pool'
          : provider.poolMode === 'spread'
            ? 'Spread across accounts'
            : 'Fill one before switching',
    });
  }
  // A missing option would make Dropdown show a different login during refresh.
  if (current !== null && !options.some((o) => o.value === current)) {
    options.unshift({
      value: current,
      label: current === OWN_LOGIN ? 'Account 1' : 'Selected login',
      hint: provider ? 'Unavailable' : 'Loading…',
      disabled: true,
    });
  }
  return options;
}
