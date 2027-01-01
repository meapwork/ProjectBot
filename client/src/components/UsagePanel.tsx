import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router';
import { TOOL_ORDER } from '../../../shared/tools';
import type { AgentProviderStatus } from '../../../shared/types';
import { USAGE_DAYS, type UsageReport } from '../../../shared/usage';
import { api } from '../api';
import { linksToUsage } from '../sectionMemory';
import { useStuckTop } from '../stuckTop';
import { ColumnChart } from './charts';
import { Dropdown } from './Dropdown';
import {
  ActivityIcon,
  ChevronDownIcon,
  PROVIDER_LABELS,
  ProviderIcon,
  TerminalIcon,
} from './icons';
import { ToolList } from './ToolList';
import { formatNumber } from '../format';
import { serialPoll } from '../lib/serialPoll';
import { daysOf, fresh, groups, short, type By } from '../lib/usageFigures';

const PERIODS = USAGE_DAYS.map((value) => ({
  value,
  label: value === 1 ? 'Today' : `Last ${value} days`,
}));
const BY: { value: By; label: string }[] = [
  { value: 'who', label: 'By bot' },
  { value: 'project', label: 'By project' },
  { value: 'model', label: 'By model' },
];
const dayWords = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});
const wordsOf = (day: string) => dayWords.format(new Date(`${day}T00:00:00Z`));
/** A tool keeps its colour whatever else is shown. */
const colorOf = (providerId: string) =>
  `var(--series-${TOOL_ORDER.indexOf(providerId as never) + 1 || 6})`;

/** Defaults and logins above the report can arrive late. Keep a direct link on its target
 * until the reader moves away, without jumping back there on each report filter change. */
function useReportLink(visit: string | null) {
  const target = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = target.current;
    if (!visit || !el) return;
    el.focus({ preventScroll: true });
    el.scrollIntoView?.({ block: 'start' });
    const panel = el.closest('.tab-panel');
    const main = el.closest('.app-main');
    if (!panel || !main || typeof ResizeObserver === 'undefined') return;
    let scrollTop = main.scrollTop;
    const observer = new ResizeObserver(() => {
      if (document.activeElement !== el || main.scrollTop !== scrollTop) {
        observer.disconnect();
        return;
      }
      el.scrollIntoView({ block: 'start' });
      scrollTop = main.scrollTop;
    });
    observer.observe(panel);
    return () => observer.disconnect();
  }, [visit]);
  return target;
}

/** The selected period changes the report, never the live plan limits beside it. */
export function UsagePanel({
  tools,
  latest,
  installing,
  children,
}: {
  tools: AgentProviderStatus[] | null;
  latest: Record<string, string | null>;
  installing: string[];
  children?: ReactNode;
}) {
  const [params] = useSearchParams();
  const location = useLocation();
  const { hash } = location;
  const navigate = useNavigate();
  const stuckTop = useStuckTop();
  const days = USAGE_DAYS.find((d) => d === Number(params.get('days'))) ?? 7;
  const by = BY.find((b) => b.value === params.get('by'))?.value ?? 'who';
  // Each drawer visit gets a new key, even if the address is unchanged. Filter edits keep
  // the same visit so they leave focus and scroll with the control that changed.
  const linked = linksToUsage(location);
  const visit = (location.state as { reportVisit?: string } | null)?.reportVisit ?? location.key;
  const target = useReportLink(linked && tools !== null ? visit : null);
  const [grouping, setGrouping] = useState<By>('who');
  const expanded = linked || params.has('by');
  const [report, setReport] = useState<(UsageReport & { days: number }) | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [failure, setFailure] = useState<{ days: number; message: string } | null>(null);
  useEffect(() => {
    let active = true;
    const stop = serialPoll(
      async () => {
        try {
          const found = await api.usage(days);
          if (active) {
            setReport({ ...found, days });
            setFailure(null);
          }
        } catch (e) {
          if (active) setFailure({ days, message: (e as Error).message });
        }
      },
      15_000,
      { pauseWhenHidden: true },
    );
    return () => {
      active = false;
      stop();
    };
  }, [days, refreshKey]);
  function set(key: string, value: string) {
    const search = new URLSearchParams(params);
    search.set(key, value);
    void navigate(
      { search: search.toString(), hash },
      { replace: true, state: linked ? { reportVisit: visit } : null },
    );
  }
  function toggleBreakdown() {
    if (!expanded) return set('by', grouping);
    setGrouping(by);
    const search = new URLSearchParams(params);
    search.delete('by');
    if (search.get('tab') === 'usage' || (!search.get('tab') && hash === '#usage'))
      search.set('tab', 'agents');
    void navigate(
      { search: search.toString(), hash: hash === '#usage' ? '' : hash },
      { replace: true },
    );
  }
  const shown = report?.days === days ? report : null;
  const error = failure?.days === days ? failure.message : '';
  const loading = !shown && !error;
  return (
    <div ref={stuckTop} className="settings-overview">
      <section className="panel tools-panel" aria-label="AI providers">
        <div className="panel-header">
          <h2>
            <TerminalIcon size={16} className="panel-title-icon" />
            <span>AI providers</span>
          </h2>
          {children}
        </div>
        {tools === null ? (
          <div className="skeleton" style={{ height: 220 }} />
        ) : (
          <ToolList
            tools={tools}
            latest={latest}
            installing={installing}
            next={report?.next}
            onRefreshed={() => setRefreshKey((n) => n + 1)}
          />
        )}
      </section>
      <section
        ref={target}
        id="settings-usage"
        className="panel"
        data-days={days}
        aria-label="Usage"
        aria-busy={loading || undefined}
        tabIndex={-1}
      >
        <div className="panel-header">
          <h2>
            <ActivityIcon size={16} className="panel-title-icon" />
            <span>Usage</span>
          </h2>
          <Dropdown
            label="Period"
            value={days}
            options={PERIODS}
            onChange={(d) => set('days', String(d))}
          />
        </div>
        {error && (
          <div className="error-banner" role="alert">
            {error}
          </div>
        )}
        {loading && <p className="muted">Loading…</p>}
        {shown && <Used report={shown} />}
        {!!shown?.entries.length && (
          <>
            <div className="usage-by">
              <button
                type="button"
                className="settings-disclosure"
                aria-expanded={expanded}
                aria-controls="usage-breakdown"
                onClick={toggleBreakdown}
              >
                <ChevronDownIcon size={14} /> {expanded ? 'Hide breakdown' : 'View breakdown'}
              </button>
              {expanded && (
                <Dropdown label="Show" value={by} options={BY} onChange={(b) => set('by', b)} />
              )}
            </div>
            <div id="usage-breakdown" hidden={!expanded}>
              {expanded && <Breakdown report={shown} by={by} />}
            </div>
          </>
        )}
      </section>
    </div>
  );
}

function Used({ report }: { report: UsageReport }) {
  const { entries } = report;
  if (!entries.length)
    return (
      <p className="muted">
        {report.since
          ? 'Nothing in this period.'
          : 'Nothing has been counted yet. It begins with the next message to a bot.'}
      </p>
    );
  const total = entries.reduce(
    (a, b) => ({
      turns: a.turns + b.turns,
      unknown: a.unknown + b.unknown,
      input: a.input + b.input,
      cached: a.cached + b.cached,
      output: a.output + b.output,
    }),
    { turns: 0, unknown: 0, input: 0, cached: 0, output: 0 },
  );
  const unknown = total.unknown === total.turns;
  const tools = TOOL_ORDER.filter((id) => entries.some((e) => e.providerId === id && fresh(e) > 0));
  const days = daysOf(report);
  const chart = days.length > 1 && tools.length > 0;
  return (
    <>
      <dl
        className="usage-totals"
        aria-label="Turns and tokens"
        title={
          report.since
            ? `Counting began on ${new Date(report.since).toLocaleDateString()}`
            : undefined
        }
      >
        <Total name="Turns" value={total.turns} />
        <Total name="New input" value={unknown ? null : total.input} />
        <Total name="From cache" value={unknown ? null : total.cached} />
        <Total name="Written" value={unknown ? null : total.output} />
      </dl>
      {total.unknown > 0 && (
        <p className="muted usage-note">
          {total.unknown === 1 ? '1 turn came' : `${total.unknown} turns came`} without a count and{' '}
          {total.unknown === 1 ? 'is' : 'are'} missing from the sums.
        </p>
      )}
      {chart && (
        <>
          <ColumnChart
            height={120}
            yTitle="New input and written tokens per day"
            xTitle=""
            format={short}
            columns={days.map((day) => {
              const parts = tools
                .map((id) => ({
                  id,
                  color: colorOf(id),
                  value: entries
                    .filter((e) => e.day === day && e.providerId === id)
                    .reduce((n, e) => n + fresh(e), 0),
                }))
                .filter((s) => s.value > 0);
              return {
                key: day,
                short: wordsOf(day),
                segments: parts,
                tip: (
                  <div className="stack-tip">
                    <b>
                      {wordsOf(day)}: {short(parts.reduce((n, s) => n + s.value, 0))} tokens
                    </b>
                    {parts.map((s) => (
                      <span key={s.id}>
                        <i className="swatch" style={{ background: s.color }} />
                        <ProviderIcon id={s.id} size={12} />
                        {PROVIDER_LABELS[s.id]} {short(s.value)}
                      </span>
                    ))}
                  </div>
                ),
              };
            })}
          />
          <ul className="stack-legend" aria-label="Tools in the chart">
            {tools.map((id) => (
              <li key={id}>
                <span className="stack-legend-mark">
                  <i className="swatch" style={{ background: colorOf(id) }} />
                  <ProviderIcon id={id} size={14} />
                </span>
                <span className="truncate">{PROVIDER_LABELS[id]}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

function Breakdown({ report, by }: { report: UsageReport; by: By }) {
  const rows = groups(report.entries, by);
  const most = Math.max(1, ...rows.map(fresh));
  return (
    <div className="table-wrap">
      <table className="table usage-table">
        <thead>
          <tr>
            <th scope="col">{{ who: 'Bot', project: 'Project', model: 'Model' }[by]}</th>
            <th scope="col" className="r">
              Turns
            </th>
            <th scope="col" className="r">
              New input
            </th>
            <th scope="col" className="r">
              From cache
            </th>
            <th scope="col" className="r">
              Written
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((g) => {
            const unknown = g.unknown === g.turns;
            const cell = (label: string, n: number) => (
              <td
                data-label={label}
                className="r num"
                title={unknown ? 'The tool gave no count' : formatNumber(n)}
              >
                {unknown ? 'Unknown' : short(n)}
              </td>
            );
            return (
              <tr key={g.key}>
                <th scope="row">
                  <span className="usage-who">
                    {g.providers.map((id) => (
                      <ProviderIcon key={id} id={id} size={16} />
                    ))}
                    <span className="truncate">{g.name}</span>
                    {g.about && <span className="faint truncate">{g.about}</span>}
                  </span>
                  <span className="usage-share" aria-hidden="true">
                    <span style={{ width: `${(fresh(g) / most) * 100}%` }} />
                  </span>
                </th>
                <td data-label="Turns" className="r num">
                  {formatNumber(g.turns)}
                </td>
                {cell('New input', g.input)}
                {cell('From cache', g.cached)}
                {cell('Written', g.output)}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Total({ name, value }: { name: string; value: number | null }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd title={value === null ? 'The tools gave no count' : formatNumber(value)}>
        {value === null ? 'Unknown' : short(value)}
      </dd>
    </div>
  );
}
