import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { poolBuffer, type ProviderAccounts } from '../../../shared/accounts';
import type { UsageWindow } from '../../../shared/limits';
import { TOOL_ORDER } from '../../../shared/tools';
import { openWindows } from '../components/accountUsage';
import { ActivityIcon, PROVIDER_LABELS, ProviderIcon } from '../components/icons';
import { LoginTags } from '../components/LoginTags';
import { loginName } from '../components/loginLabel';
import { accountsApi } from '../components/accountsApi';
import { serialPoll } from '../lib/serialPoll';
import { PhoneSheet } from './PhoneSheet';

const date = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

const remaining = (w: UsageWindow) => Math.max(0, Math.min(100, Math.round(100 - w.usedPercent)));
const tone = (w: UsageWindow) =>
  !remaining(w) ? 'is-empty' : remaining(w) <= poolBuffer(w.windowMinutes) ? 'is-low' : '';

function plans(tools: ProviderAccounts[], now: number) {
  return TOOL_ORDER.flatMap((provider) => {
    const tool = tools.find((t) => t.providerId === provider);
    if (!tool) return [];
    const accounts = tool.accounts.filter((a) => a.status === 'ready' && !a.apiKey);
    return accounts.map((account) => {
      const active = openWindows(account, now);
      return {
        account,
        tool,
        multiple: accounts.length > 1,
        windows: [...(account.usage?.windows ?? [])].sort(
          (a, b) => a.windowMinutes - b.windowMinutes,
        ),
        active,
        left: active.length ? Math.min(...active.map(remaining)) : -1,
      };
    });
  });
}

type Plan = ReturnType<typeof plans>[number];

/** One login per tool. Both rings belong to it, even when a different login has more left this week. */
function highlights(rows: Plan[]) {
  const picks = new Map<string, Plan>();
  for (const row of rows) {
    const { account, tool } = row;
    if (account.removal || (tool.pool && account.leftOut)) continue;
    const current = picks.get(tool.providerId);
    if (!current || row.left > current.left) picks.set(tool.providerId, row);
  }
  return [...picks.values()]
    .sort((a, b) => (a.left < 0 ? 101 : a.left) - (b.left < 0 ? 101 : b.left))
    .slice(0, 2);
}

function Rings({ plan }: { plan: Plan }) {
  const { account, windows, active } = plan;
  const rings = windows.slice(0, 2);
  return (
    <span className="phone-rings" aria-hidden="true">
      <svg viewBox="0 0 36 36" fill="none" strokeWidth="2.2">
        {(rings.length ? rings : [null]).map((w, index) => {
          const radius = index ? 16.5 : 13;
          return (
            <g key={index} transform="rotate(-90 18 18)">
              <circle cx="18" cy="18" r={radius} className="phone-ring-track" />
              {w && active.includes(w) && (
                <circle
                  cx="18"
                  cy="18"
                  r={radius}
                  className={tone(w)}
                  pathLength="100"
                  strokeDasharray={`${remaining(w)} 100`}
                  stroke="currentColor"
                />
              )}
            </g>
          );
        })}
      </svg>
      <ProviderIcon id={account.providerId} size={15} />
    </span>
  );
}

function WindowLeft({
  name,
  reading: w,
  current,
  now,
}: {
  name: string;
  reading: UsageWindow;
  current: boolean;
  now: number;
}) {
  const left = remaining(w);
  const reset = w.resetsAt ? Date.parse(w.resetsAt) : NaN;
  const pace = ((reset - now) / (w.windowMinutes * 60_000)) * 100;
  const hasPace = pace > 0 && pace < 100;
  return (
    <div className={`phone-limit-window ${current ? tone(w) : 'is-stale'}`}>
      <div>
        <span>{w.label}</span>
        <span>{current ? `${left}% left` : 'Awaiting update'}</span>
      </div>
      {current ? (
        <>
          <div
            role="meter"
            aria-label={`${name}, ${w.label} left`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={left}
            aria-valuetext={`${left}% left${hasPace ? `, ${Math.round(pace)}% of time left` : ''}`}
          >
            <span style={{ width: `${left}%` }} />
            {hasPace && <i aria-hidden="true" style={{ left: `${pace}%` }} />}
          </div>
          {Number.isFinite(reset) && (
            <time dateTime={w.resetsAt!}>Resets {date.format(reset)}</time>
          )}
        </>
      ) : (
        <small>
          {w.resetSinceReport || reset <= now
            ? 'This window has reset.'
            : 'The last reading has expired.'}
        </small>
      )}
    </div>
  );
}

const label = ({ tool, account, multiple }: Plan) => {
  const provider = PROVIDER_LABELS[tool.providerId] ?? tool.name;
  return multiple ? `${provider} · ${loginName(account)}` : provider;
};

function LoginPlan({ plan, now }: { plan: Plan; now: number }) {
  const { account, windows, active, tool, multiple } = plan;
  const identity =
    account.email && (!multiple || account.email !== loginName(account)) ? account.email : null;
  return (
    <section className="phone-plan" aria-label={label(plan)}>
      <header>
        <Rings plan={plan} />
        <div>
          <h3>{label(plan)}</h3>
          {identity && <small>{identity}</small>}
          <div className="phone-plan-tags">
            <LoginTags account={account} />
            {account.removal ? (
              <span className="badge">Removal pending</span>
            ) : tool.pool && account.leftOut ? (
              <span className="badge">Not in pool</span>
            ) : (
              multiple && account.inUse && <span className="badge">Next</span>
            )}
          </div>
        </div>
      </header>
      {windows.map((w, i) => (
        <WindowLeft key={i} name={label(plan)} reading={w} current={active.includes(w)} now={now} />
      ))}
      {!windows.length && !account.usageError && <p>Usage unavailable</p>}
      {account.usage?.creditsAvailable && <p>Credits available</p>}
      {account.usageError && <p>{account.usageError}</p>}
    </section>
  );
}

/** Only mounted while the phone list is visible. Refresh the saved readings without probing each CLI. */
export function PhoneLimits() {
  const [open, setOpen] = useState(false);
  const [accounts, setAccounts] = useState<ProviderAccounts[] | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let here = true;
    const stop = serialPoll(
      async () => {
        try {
          const result = await accountsApi.list();
          if (!here) return;
          setAccounts(result);
          setError('');
        } catch (e) {
          if (here) setError((e as Error).message);
        }
        if (here) setNow(Date.now());
      },
      30_000,
      { pauseWhenHidden: true },
    );
    return () => {
      here = false;
      stop();
    };
  }, [retry]);
  const rows = plans(accounts ?? [], now);
  const shown = highlights(rows);
  const detail = shown
    .map((row) => `${label(row)}, ${row.left < 0 ? 'usage unknown' : row.left + '% left'}`)
    .join('. ');
  return (
    <>
      <button
        type="button"
        className="phone-limit-button"
        aria-label="Plan limits"
        aria-haspopup="dialog"
        aria-description={detail || undefined}
        title={detail || 'Plan limits'}
        onClick={() => {
          setOpen(true);
          setRetry((n) => n + 1);
        }}
      >
        {shown.length ? (
          shown.map((plan) => <Rings key={plan.tool.providerId} plan={plan} />)
        ) : (
          <>
            <ActivityIcon size={17} /> Limits
          </>
        )}
      </button>
      {open && (
        <PhoneSheet title="Plan limits" onClose={() => setOpen(false)}>
          {error && (
            <div role="alert" className="error-banner">
              {accounts && 'Showing the last reading. '}
              {error}{' '}
              <button className="btn btn-sm" type="button" onClick={() => setRetry((n) => n + 1)}>
                Retry
              </button>
            </div>
          )}
          {!accounts && !error && (
            <p className="muted" role="status">
              Loading limits…
            </p>
          )}
          {accounts && !rows.length && (
            <p className="muted">No plan accounts are signed in. API keys are billed separately.</p>
          )}
          {rows.map((plan) => (
            <LoginPlan key={`${plan.tool.providerId}-${plan.account.id}`} plan={plan} now={now} />
          ))}
          {rows.some((r) => r.active.some((w) => w.resetsAt && w.windowMinutes > 0)) && (
            <p className="muted phone-pace-key">
              The tick shows how much time is left before the reset.
            </p>
          )}
          <Link className="btn phone-plan-settings" to="/settings?tab=agents">
            AI providers &amp; usage
          </Link>
        </PhoneSheet>
      )}
    </>
  );
}
