import { useEffect, useState } from 'react';
import type { CliAccount, ProviderAccounts } from '../../../shared/accounts';
import { OWN_LOGIN } from '../../../shared/team';
import { accountsApi } from './accountsApi';

/** Of an account that is an API key: choosing it spends money. */
export const BILLED = 'API key, billed per use';
/** Who it is and in which team, under its name in a list. */
const loginSub = (a: CliAccount) =>
  a.apiKey ? BILLED : [a.email, a.team ?? a.plan].filter(Boolean).join(', ') || undefined;

export const OWN_LABEL = "This computer's login";
const FRESH_MS = 60_000;
let kept: { at: number; list: Promise<ProviderAccounts[]> } | null = null;

/** The logins of every tool, for showing which one is used. Asked for once a minute at most. */
export function useAccounts(): ProviderAccounts[] {
  const [accounts, setAccounts] = useState<ProviderAccounts[]>([]);
  useEffect(() => {
    let here = true;
    if (!kept || Date.now() - kept.at > FRESH_MS) {
      kept = { at: Date.now(), list: accountsApi.list() };
      kept.list.catch(() => (kept = null));
    }
    kept.list.then(
      (list) => here && setAccounts(Array.isArray(list) ? list : []),
      () => undefined,
    );
    return () => {
      here = false;
    };
  }, []);
  return accounts;
}

/** In a list of logins: leave it to the app. */
export const ANY_LOGIN = -1;
export const loginValue = (accountId: number | null) => accountId ?? ANY_LOGIN;
export const loginFrom = (value: number) => (value === ANY_LOGIN ? null : value);

/** The choices for a login; null when there is only one, so nothing to choose. */
export function loginOptions(
  accounts: ProviderAccounts[],
  providerId: string,
  current: number | null,
): { value: number; label: string; sub?: string }[] | null {
  const provider = accounts.find((p) => p.providerId === providerId);
  const logins = provider?.accounts ?? [];
  if (logins.length < 2 && current === null) return null;
  const own = logins.find((a) => a.id === null);
  return [
    // Without taking turns, leaving it open means this computer's login.
    ...(provider?.pool ? [{ value: ANY_LOGIN, label: 'Whichever login has room' }] : []),
    {
      value: provider?.pool || current === OWN_LOGIN ? OWN_LOGIN : ANY_LOGIN,
      label: OWN_LABEL,
      sub: own && loginSub(own),
    },
    ...logins.flatMap((a) =>
      a.id === null ? [] : [{ value: a.id, label: a.label, sub: loginSub(a) }],
    ),
  ];
}
