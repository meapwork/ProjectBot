import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { TOOL_ORDER } from '../../../shared/tools';
import { USAGE_DAYS, type UsageReport } from '../../../shared/usage';
import { api } from '../api';
import { ColumnChart } from './charts';
import { Dropdown } from './Dropdown';
import { ActivityIcon, PROVIDER_LABELS, ProviderIcon } from './icons';
import { LoginLimits } from './LoginLimits';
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

/** Settings, Usage: what is left of every login, and what the bots used. */
export function UsagePanel() {
  const [params, setParams] = useSearchParams();
  const days = USAGE_DAYS.find((d) => d === Number(params.get('days'))) ?? 7;
  const by = BY.find((b) => b.value === params.get('by'))?.value ?? 'who';
  const [report, setReport] = useState<(UsageReport & { days: number }) | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    const stop = serialPoll(
      async () => {
        try {
          const found = await api.usage(days);
          if (active) setReport({ ...found, days });
          if (active) setError('');
        } catch (e) {
          if (active) setError((e as Error).message);
        }
      },
      15_000,
      { pauseWhenHidden: true },
    );
    return () => {
      active = false;
      stop();
    };
  }, [days]);
  const set = (key: string, value: string) =>
    setParams(
      (p) => {
        p.set(key, value);
        return p;
      },
      { replace: true },
    );
  const shown = report?.days === days ? report : null;
  return (
    <>
      <LoginLimits next={report?.next ?? null} />
      <section className="panel" aria-label="What your bots used">
        <div className="panel-header">
          <h2>
            <ActivityIcon size={16} className="panel-title-icon" />
            <span>What your bots used</span>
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
        {!shown && !error && <p className="muted">Loading…</p>}
        {shown && <Used report={shown} by={by} onBy={(b) => set('by', b)} />}
      </section>
    </>
  );
}

function Used({ report, by, onBy }: { report: UsageReport; by: By; onBy: (by: By) => void }) {
  const { entries } = report;
  if (!entries.length)
    return (
      <p className="muted">
        {report.since
          ? 'Nothing in this period.'
          : 'Nothing has been counted yet. It begins with the next message to a bot.'}
      </p>
    );
  const total = groups(
    entries.map((e) => ({ ...e, projectId: 0 })),
    'project',
  ).reduce((a, b) => ({
    ...a,
    turns: a.turns + b.turns,
    unknown: a.unknown + b.unknown,
    input: a.input + b.input,
    cached: a.cached + b.cached,
    output: a.output + b.output,
  }));
  const tools = TOOL_ORDER.filter((id) => entries.some((e) => e.providerId === id));
  const days = daysOf(report);
  const rows = groups(entries, by);
  const most = Math.max(1, ...rows.map(fresh));
  return (
    <>
      <dl className="usage-totals">
        <Total name="Turns" value={total.turns} />
        <Total name="New input" value={total.input} />
        <Total name="From cache" value={total.cached} />
        <Total name="Written" value={total.output} />
      </dl>
      <p className="muted">
        Tokens, as the AI tools report them. Counted since{' '}
        {new Date(report.since!).toLocaleDateString()}.
        {total.unknown > 0 &&
          ` ${total.unknown === 1 ? '1 turn came' : `${total.unknown} turns came`} without a count and ${total.unknown === 1 ? 'is' : 'are'} missing from the sums.`}
      </p>
      {days.length > 1 && (
        <>
          <ColumnChart
            yTitle="Tokens"
            xTitle="New input and written, per day"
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
                        <i className="swatch" style={{ background: s.color }} />{' '}
                        {PROVIDER_LABELS[s.id]} {short(s.value)}
                      </span>
                    ))}
                  </div>
                ),
              };
            })}
          />
          <ul className="stack-legend" aria-label="AI tools">
            {tools.map((id) => (
              <li key={id}>
                <i className="swatch" style={{ background: colorOf(id) }} />
                <span className="truncate">{PROVIDER_LABELS[id]}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="usage-by">
        <Dropdown label="Show" value={by} options={BY} onChange={onBy} />
      </div>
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
              const cell = (n: number) => (
                <td className="r num" title={unknown ? 'The tool gave no count' : formatNumber(n)}>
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
                  <td className="r num">{formatNumber(g.turns)}</td>
                  {cell(g.input)}
                  {cell(g.cached)}
                  {cell(g.output)}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Total({ name, value }: { name: string; value: number }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd title={formatNumber(value)}>{short(value)}</dd>
    </div>
  );
}
