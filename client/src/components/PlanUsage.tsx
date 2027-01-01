import { useState } from 'react';
import { Link } from 'react-router';
import { useAgentLimits } from '../agentLimits';
import { hasReset, LimitMeter } from './LimitMeter';
import { usageTooltip } from '../usageTooltip';
import { PROVIDER_LABELS, ProviderIcon } from './icons';

const OPEN_KEY = 'pm.sidebar.usage';

function readOpen(): boolean {
  try {
    return localStorage.getItem(OPEN_KEY) !== 'closed';
  } catch {
    return true;
  }
}

/**
 * Sidebar card with plan usage (PM-41), after Claude Code's "Plan usage limits" popover: per CLI,
 * one row per window with its reset time and percent, and a thin bar under it (amber from 75%,
 * red from 90%). Collapses to a one-line summary of the highest use per CLI; the choice is saved
 * per browser. Hidden when no CLI reports limits.
 */
export function PlanUsage() {
  const { list, now } = useAgentLimits();
  const [open, setOpen] = useState(readOpen);
  if (list.length === 0) return null;
  const name = (id: string) => PROVIDER_LABELS[id] ?? id;
  const summary = list
    .map((l) => {
      const active = l.windows.filter((w) => !hasReset(w, now));
      const highest = Math.max(...active.map((w) => w.usedPercent));
      return `${name(l.providerId)} ${active.length ? `${Math.round(highest)}%` : 'Reset'}`;
    })
    .join(' · ');
  return (
    <section className="plan-usage" aria-label="Plan usage limits">
      <button
        type="button"
        className="plan-usage-head"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
          try {
            localStorage.setItem(OPEN_KEY, open ? 'closed' : 'open');
          } catch {
            // A per-browser convenience.
          }
        }}
      >
        <span className="plan-usage-title">Plan usage</span>
        {!open && <span className="faint truncate">{summary}</span>}
        <span className="blist-caret" aria-hidden="true" />
      </button>
      {open &&
        list.map((l) => (
          <div key={l.providerId} className="plan-usage-cli" title={usageTooltip(l)}>
            <div className="plan-usage-name">
              <ProviderIcon id={l.providerId} size={12} />
              {name(l.providerId)}
            </div>
            {l.windows.map((w) => (
              <LimitMeter
                key={w.label}
                window={w}
                name={name(l.providerId)}
                now={now}
                context={usageTooltip(l)}
              />
            ))}
          </div>
        ))}
      {open && (
        <Link to="/settings#usage" className="plan-usage-more">
          View usage report
        </Link>
      )}
    </section>
  );
}
