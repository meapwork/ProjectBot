import { useEffect, useState } from 'react';
import type { ScreenKind, ScreenStage, ScreenTimesReport } from '../../../shared/screenUse';
import { isNoAnswer } from '../lib/ask';
import { serialPoll } from '../lib/serialPoll';
import { screenUseApi } from './screenUseApi';

const KINDS: Record<ScreenKind, string> = {
  microphone: 'Microphone',
  plain: 'Local action',
  fast: 'Fast control',
  bot: 'Bot turn',
};
const STAGES: Record<ScreenStage, string> = {
  open: 'Shortcut to listening',
  words: 'Last word to transcript',
  recognise: 'Speech recognition',
  prepare: 'Preparation',
  handoff: 'Fast control handoff',
  start: 'Bot startup',
  trips: 'Estimated model calls',
  answer: 'Wait for first screen step',
  model: 'Other bot time',
  screen: 'Windows work',
  act: 'First action',
  after: 'First action to finish',
  withAction: 'with an action',
  done: 'Time to finish',
};
const FAST_STAGES: Partial<Record<ScreenStage, string>> = {
  trips: 'Model calls',
  answer: 'First model reply',
  model: 'Later model replies',
};
const duration = (ms: number) => (ms < 1_000 ? `${ms} ms` : `${(ms / 1_000).toFixed(2)} s`);

type Row = ScreenTimesReport['kinds'][number]['stages'][number] & { name: string };

function TimesTable({ title, rows }: { title: string; rows: Row[] }) {
  if (!rows.length) return null;
  return (
    <table aria-label={title}>
      <thead>
        <tr>
          <th scope="col">{title}</th>
          <th scope="col">Runs</th>
          <th scope="col">Median</th>
          <th scope="col">P90</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ name, stage, count, median, slow }) => (
          <tr key={name}>
            <th scope="row">{name}</th>
            <td>{count}</td>
            <td>{stage === 'trips' ? median : duration(median)}</td>
            <td>{stage === 'trips' ? slow : duration(slow)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Where the time goes, for whoever works on ProjectBot. Only in development. */
export function ScreenUseTimes() {
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState<ScreenTimesReport | null>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    if (!open) return;
    let closed = false;
    const load = async () => {
      try {
        const report = await screenUseApi.times();
        if (closed) return;
        setNow(report);
        setProblem('');
      } catch (error) {
        if (!closed && !isNoAnswer(error)) setProblem((error as Error).message);
      }
    };
    const stop = serialPoll(load, 3_000, { pauseWhenHidden: true });
    return () => {
      closed = true;
      stop();
    };
  }, [open]);
  const kinds = now?.kinds.filter((k) => k.count) ?? [];
  return (
    <details
      className="screen-use-times"
      onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}
    >
      <summary>Where the time goes</summary>
      {problem && (
        <div className="error-banner" role="alert">
          {problem}
        </div>
      )}
      {now && !kinds.length && <p className="muted">No timings yet. Speak or type at the robot.</p>}
      {kinds.length > 0 && (
        <>
          <p className="muted">
            Commands are timed from your last word or when you send a typed request. At least 9 in
            10 runs took the P90 time or less.
          </p>
          {(['done', 'act'] as const).map((stage) => (
            <TimesTable
              key={stage}
              title={STAGES[stage]}
              rows={kinds.flatMap(({ kind, stages }): Row[] => {
                const time = stages.find((s) => s.stage === stage);
                if (!time) return [];
                const name = KINDS[kind];
                const paired = stage === 'done' && stages.find((s) => s.stage === 'withAction');
                return paired && paired.count < time.count
                  ? [
                      { ...time, name },
                      { ...paired, name: `${name} ${STAGES.withAction}` },
                    ]
                  : [{ ...time, name }];
              })}
            />
          ))}
          {kinds.some((k) => k.kind !== 'plain' && k.stages.some((s) => s.stage === 'act')) && (
            <p className="muted">
              First action marks the instruction sent to Windows. For local actions it marks the
              reply from Windows.
            </p>
          )}
          {kinds.map(({ kind, stages }) => (
            <TimesTable
              key={kind}
              title={KINDS[kind]}
              rows={stages
                .filter(
                  ({ stage }) => stage !== 'act' && stage !== 'done' && stage !== 'withAction',
                )
                .map((s) => ({
                  ...s,
                  name: (kind === 'fast' && FAST_STAGES[s.stage]) || STAGES[s.stage],
                }))}
            />
          ))}
          <p className="muted">
            Each row uses the runs with that measurement in the last 100 entries. Some stages
            overlap. Speech recognition runs during the pause. Only times and counts are saved on
            this computer.
          </p>
        </>
      )}
    </details>
  );
}
