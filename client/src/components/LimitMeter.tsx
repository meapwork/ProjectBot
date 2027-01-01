import type { UsageWindow } from '../../../shared/limits';
import { formatReset } from '../format';

export const hasReset = (w: UsageWindow, now: number) =>
  w.resetSinceReport || (!!w.resetsAt && Date.parse(w.resetsAt) <= now);

const resetDay = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});

function shortWindow(label: string) {
  if (/^weekly$/i.test(label)) return '7d';
  if (/^daily$/i.test(label)) return '24h';
  if (/^monthly$/i.test(label)) return '1mo';
  return label.replace(/^(\d+)[- ]?hour$/i, '$1h').replace(/^(\d+)[- ]?day$/i, '$1d');
}

/** The same window in the next-login summary and the full list. A reset needs a fresh reading. */
export function LimitMeter({
  window: w,
  name,
  now,
  compact,
  context,
}: {
  window: UsageWindow;
  name: string;
  now: number;
  compact?: 'single' | 'pair';
  context?: string;
}) {
  const reset = hasReset(w, now);
  const used = Math.round(w.usedPercent);
  const when = w.resetsAt
    ? Date.parse(w.resetsAt) - now >= 24 * 3600_000
      ? resetDay.format(new Date(w.resetsAt))
      : formatReset(w.resetsAt, now)
    : null;
  const title = reset
    ? `${w.label} has reset. Waiting for a new reading.`
    : `${w.label} · ${used}% used${w.resetsAt ? ` · Resets ${new Date(w.resetsAt).toLocaleString()}` : ''}`;
  return (
    <span
      className={compact ? 'tool-meter' : 'login-meter'}
      title={context ? `${context}\n${title}` : title}
    >
      <span className="plan-usage-line">
        <span className="truncate">{compact === 'pair' ? shortWindow(w.label) : w.label}</span>
        {!compact && <span className="faint">{!reset && when ? `Resets ${when}` : ''}</span>}
        <span className="num">{reset ? 'Reset' : `${used}% used`}</span>
      </span>
      {reset ? (
        <span className="plan-usage-bar" />
      ) : (
        <span
          className={`plan-usage-bar is-${used >= 90 ? 'high' : used >= 75 ? 'warn' : 'ok'}`}
          role="meter"
          aria-label={`${name} ${w.label} limit used`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={used}
        >
          <span style={{ width: `${used}%` }} />
        </span>
      )}
    </span>
  );
}
