import { useEffect, useState } from 'react';
import type { ScreenKind, ScreenStage, ScreenTimesReport } from '../../../shared/screenUse';
import { screenUseApi } from './screenUseApi';

const KINDS: Record<ScreenKind, string> = {
  microphone: 'Opening the microphone',
  plain: 'Done without a bot',
  bot: 'Done by the bot',
};
const STAGES: Record<ScreenStage, string> = {
  open: 'Shortcut until it listens',
  words: 'Last word until the words are known',
  recognise: 'Of that, working out the words',
  prepare: 'Getting the message ready',
  start: 'Until its AI tool begins',
  answer: 'Until its first step',
  model: 'The model, after that',
  screen: 'Reading and using the screen',
  act: 'Last word until the first action',
  done: 'Last word until done',
};
const seconds = (ms: number) => (ms < 1_000 ? `${ms} ms` : `${(ms / 1_000).toFixed(1)} s`);

/** Where the time goes, for whoever works on ProjectBot. Only in development. */
export function ScreenUseTimes() {
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState<ScreenTimesReport | null>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    if (!open) return;
    const load = () =>
      screenUseApi.times().then(
        (r) => (setNow(r), setProblem('')),
        (e: Error) => setProblem(e.message),
      );
    void load();
    const timer = setInterval(() => void load(), 3_000);
    return () => clearInterval(timer);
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
      {now && !kinds.length && <p className="muted">Nothing yet. Say something at the robot.</p>}
      {kinds.map(({ kind, count, stages }) => (
        <table key={kind}>
          <caption>
            {KINDS[kind]} ({count})
          </caption>
          <thead>
            <tr>
              <th scope="col">Part</th>
              <th scope="col">Usual</th>
              <th scope="col">Slow</th>
            </tr>
          </thead>
          <tbody>
            {stages.map((s) => (
              <tr key={s.stage} className={/^(act|done)$/.test(s.stage) ? 'is-total' : undefined}>
                <th scope="row">{STAGES[s.stage]}</th>
                <td>{seconds(s.median)}</td>
                <td>{seconds(s.slow)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ))}
      {kinds.length > 0 && (
        <p className="muted">
          Of the last 100. Usual is the middle one, and nine of ten were faster than slow. Kept on
          this computer, without what you said.
        </p>
      )}
    </details>
  );
}
