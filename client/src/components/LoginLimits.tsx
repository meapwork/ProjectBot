import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import type { CliAccount, ProviderAccounts } from '../../../shared/accounts';
import { TOOL_ORDER } from '../../../shared/tools';
import { BILLED } from './useAccounts';
import { formatRelative, formatReset } from '../format';
import { serialPoll } from '../lib/serialPoll';
import { accountsApi } from './accountsApi';
import { LoginTags } from './LoginTags';
import { PROVIDER_LABELS, ProviderIcon, RefreshIcon } from './icons';

const resetDay = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});
/** The time of a day further off is in the tooltip: it would not fit. */
function resetWords(at: string, now: number): string {
  const far = Date.parse(at) - now >= 24 * 3600_000;
  return `Resets ${far ? resetDay.format(new Date(at)) : formatReset(at, now)}`;
}

/** How much of its plan every login has used, with the ones that have a reading first. */
export function LoginLimits({ next }: { next: Record<string, number | null> | null }) {
  const [state, setState] = useState<{
    tools: ProviderAccounts[];
    now: number;
  } | null>(null);
  const [error, setError] = useState('');
  const [asking, setAsking] = useState(false);
  const load = useCallback(async () => {
    try {
      setState({ tools: await accountsApi.list(), now: Date.now() });
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => serialPoll(load, 30_000, { pauseWhenHidden: true }), [load]);
  const tools = [...(state?.tools ?? [])]
    .filter((t) => t.accounts.some((a) => a.status === 'ready'))
    .sort(
      (a, b) =>
        TOOL_ORDER.indexOf(a.providerId as never) - TOOL_ORDER.indexOf(b.providerId as never),
    );
  const askAll = async () => {
    setAsking(true);
    // Asking is also how a new sign-in on this computer is noticed, so its logins are asked in any case.
    const all = (state?.tools ?? []).flatMap((t) => t.accounts);
    let failed = '';
    for (const a of all)
      if (a.status === 'ready' || a.id === null)
        await accountsApi.usage(a.providerId, a.id).catch((e: Error) => (failed = e.message));
    await load();
    if (failed) setError(failed);
    setAsking(false);
  };
  return (
    <section className="panel" aria-label="Limits of your logins">
      <div className="panel-header">
        <h2>Limits of your logins</h2>
        <button
          type="button"
          className="btn btn-sm"
          disabled={asking || !state}
          onClick={() => void askAll()}
        >
          <RefreshIcon size={14} /> {asking ? 'Asking…' : 'Refresh'}
        </button>
      </div>
      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}
      {!state && !error && <p className="muted">Loading…</p>}
      {state && !tools.length && (
        <p className="muted">
          No AI tool is signed in. <Link to="/settings?tab=agents">Connect one in Settings</Link>
        </p>
      )}
      {tools.map((t) => (
        <div key={t.providerId} className="login-limits">
          <h3>
            <ProviderIcon id={t.providerId} size={18} /> {PROVIDER_LABELS[t.providerId] ?? t.name}
          </h3>
          <ul>
            {t.accounts
              .filter((a) => a.status === 'ready')
              .map((a) => (
                <Login
                  key={a.id ?? 'computer'}
                  account={a}
                  now={state!.now}
                  isNext={next?.[t.providerId] === a.id && t.accounts.length > 1}
                />
              ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

function Login({ account, now, isNext }: { account: CliAccount; now: number; isNext: boolean }) {
  const { usage, usageError } = account;
  return (
    <li>
      <span className="login-name">
        <strong className="truncate" title={account.email ?? undefined}>
          {account.label}
        </strong>
        <LoginTags account={account} />
        {isNext && (
          <span className="badge" title="New work without a login of its own starts here">
            Next
          </span>
        )}
      </span>
      {usage?.windows.length ? (
        <div className="login-windows" title={`Read ${formatRelative(usage.asOf)}`}>
          {[...usage.windows]
            .sort((a, b) => a.windowMinutes - b.windowMinutes)
            .map((w) => {
              const over = w.resetSinceReport || (!!w.resetsAt && Date.parse(w.resetsAt) <= now);
              const used = over ? 0 : Math.round(w.usedPercent);
              return (
                <div
                  key={w.label}
                  title={w.resetsAt ? `Resets ${new Date(w.resetsAt).toLocaleString()}` : undefined}
                >
                  <div className="plan-usage-line">
                    <span>{w.label}</span>
                    <span className="faint">
                      {over ? 'Has reset' : w.resetsAt ? resetWords(w.resetsAt, now) : ''}
                    </span>
                    <span className="num">{used}%</span>
                  </div>
                  <div
                    className={`plan-usage-bar is-${used >= 90 ? 'high' : used >= 75 ? 'warn' : 'ok'}`}
                    role="meter"
                    aria-label={`${account.label}, ${w.label} limit used`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={used}
                  >
                    <span style={{ width: `${used}%` }} />
                  </div>
                </div>
              );
            })}
        </div>
      ) : (
        <span className="faint">{account.apiKey ? BILLED : (usageError ?? 'Not known yet')}</span>
      )}
    </li>
  );
}
