import type { ReactNode } from 'react';
import { OTHER_WAY, type Routine } from '../../../shared/routines';
import type { TeamAgent } from '../../../shared/team';
import { ChevronRightIcon } from '../components/icons';
import { TeamAvatar } from './AgentAvatar';
import { scheduleWords } from './routineWords';

type Mark = 'done' | 'now' | 'waiting' | 'skipped' | 'failed' | 'stopped';
const MARK: Record<Mark, string> = {
  done: 'Done',
  now: 'At work',
  waiting: 'Waits for your yes',
  skipped: 'Skipped',
  failed: 'Failed here',
  stopped: 'Stopped here',
};

/** Prefer a live run. The server omits the path when the plan has changed. */
function displayedRun(r: Routine) {
  return r.runs.find((x) => x.status === 'running') ?? r.runs[0];
}

function markOf(r: Routine, step: number): Mark | null {
  const run = displayedRun(r);
  const { path } = run ?? {};
  if (!run || !path?.length) return null;
  if (run.status === 'running' && run.activeSteps?.length) {
    if (run.activeSteps.includes(step)) return 'now';
    if (path.includes(step)) return 'done';
    return null;
  }
  if (run.status === 'done') return path.includes(step) ? 'done' : 'skipped';
  if (!['running', 'failed', 'stopped'].includes(run.status)) return null;
  const next = r.pendingStep?.run === run.id ? r.pendingStep.step : undefined;
  if (step === next) return 'waiting';
  const last = path.at(-1)!;
  if (step === last && next === undefined)
    return run.status === 'running' ? 'now' : (run.status as 'failed' | 'stopped');
  if (path.includes(step)) return 'done';
  // Passed over, or left out for the other way.
  const at = next ?? last;
  if (
    at === OTHER_WAY &&
    (r.joinStep != null ? step >= r.joinStep : r.joinFinal && step === r.steps?.length)
  )
    return null;
  return step !== OTHER_WAY && (at === OTHER_WAY || step < at) ? 'skipped' : null;
}

/** One bot at work. `children`: what is decided after it. */
function Step({
  bot,
  label,
  task,
  mark,
  edit,
  children,
}: {
  bot: TeamAgent | undefined;
  label: string;
  task: string;
  mark: Mark | null;
  edit?: (() => void) | undefined;
  children?: ReactNode;
}) {
  return (
    <>
      <div className={`flow-step${mark ? ` is-${mark}` : ''}`}>
        <TeamAvatar id={bot?.id ?? 0} size={32} />
        <div>
          <span className="muted">{label}</span>{' '}
          {bot ? (
            <strong>{bot.name}</strong>
          ) : (
            <strong className="did-failed">Its bot was deleted, so the run stops here</strong>
          )}
          {mark && <small className="flow-mark">{MARK[mark]}</small>}
          <p>{task}</p>
          {edit && (
            <button
              type="button"
              className="btn btn-sm flow-edit"
              onClick={edit}
              aria-label={
                label === 'Otherwise' ? 'Edit alternate task' : `Edit ${label.toLowerCase()}`
              }
            >
              Edit task
            </button>
          )}
        </div>
      </div>
      {children}
    </>
  );
}

/** A routine of several steps from its start to its end. Editing opens the existing form at the chosen task. */
export function RoutineFlow({
  routine: r,
  agents,
  onEdit,
  conditionEditor,
}: {
  routine: Routine;
  agents: TeamAgent[];
  conditionEditor?: ReactNode;
  onEdit?: (step: number) => void;
}) {
  const edit = (step: number) => onEdit && (() => onEdit(step));
  const later = r.steps ?? [];
  if (!later.length) return null;
  const run = displayedRun(r);
  const botOf = (id: number | null | undefined) => agents.find((a) => a.id === (id ?? r.agentId));
  const linksOf = (stepIndex: number) => {
    const links = r.stepLinks?.filter((l) => l.from === stepIndex) ?? [];
    if (!links.length || (stepIndex === 0 && r.continueOn)) return null;
    const hasCond = links.some((l) => !!l.when);
    const grouped: { when: string; targets: (number | null)[] }[] = [];
    for (const l of links) {
      const key = l.when ?? '';
      const existing = grouped.find((g) => g.when === key);
      if (existing) existing.targets.push(l.to);
      else grouped.push({ when: key, targets: [l.to] });
    }
    return (
      <div className="flow-choice flow-links">
        {grouped.map((g, idx) => {
          const targetWords = g.targets.map((to) =>
            to === null ? 'end the run' : `Step ${to + 1}`,
          );
          if (g.targets.length > 1) {
            const dest = targetWords.join(', ');
            return (
              <p key={`${stepIndex}-${g.when || 'default'}-${idx}`}>
                {g.when ? (
                  <>
                    If the answer ends with <q>{g.when}</q> (in parallel): {dest}
                  </>
                ) : hasCond ? (
                  <>Otherwise (in parallel): {dest}</>
                ) : (
                  <>Then (in parallel): {dest}</>
                )}
              </p>
            );
          }
          const target = g.targets[0] === null ? 'end the run' : `go to Step ${g.targets[0]! + 1}`;
          return (
            <p key={`${stepIndex}-${g.when || 'default'}-${idx}`}>
              {g.when ? (
                <>
                  If the answer ends with <q>{g.when}</q>: {target}
                </>
              ) : hasCond ? (
                <>Otherwise: {target}</>
              ) : (
                <>Then: {target}</>
              )}
            </p>
          );
        })}
      </div>
    );
  };
  // As server/routines/service.ts does it: only the first answer is looked at, and the other way is one task of the
  // chosen bot, optionally followed by shared steps.
  const asks = (step: number) =>
    r.reviewSteps && markOf(r, step) === null && <p className="flow-asks">Asks you first</p>;
  const at = [r.task, ...later].findIndex((_, i) =>
    ['now', 'waiting'].includes(markOf(r, i) ?? ''),
  );
  const runningCount = run?.status === 'running' ? (run.activeSteps?.length ?? 0) : 0;
  return (
    <details className="changes flow">
      <summary>
        <ChevronRightIcon size={14} className="changes-chevron" />
        {later.length + 1} steps
        {runningCount > 1 ? (
          <span className="flow-mark">{runningCount} steps running</span>
        ) : (
          at >= 0 && <span className="flow-mark">at step {at + 1}</span>
        )}
      </summary>
      <ol>
        <li className="flow-end">
          {run?.status === 'done' && !!run.path?.length && <p>Last run</p>}
          Starts: {scheduleWords(r.schedule)}
          {r.checkScript && `, if ${r.checkScript} finds something`}
        </li>
        <li>
          <Step bot={botOf(null)} label="Step 1" task={r.task} edit={edit(0)} mark={markOf(r, 0)}>
            {conditionEditor}
            {linksOf(0)}
            {r.continueOn && (
              <div className="flow-choice">
                <p>
                  Goes on if the answer ends with the line <q>{r.continueOn}</q>
                </p>
                <div className="flow-else">
                  {r.fallbackTask ? (
                    <>
                      {asks(OTHER_WAY)}
                      <Step
                        bot={botOf(r.fallbackAgent)}
                        label="Otherwise"
                        task={r.fallbackTask}
                        edit={edit(OTHER_WAY)}
                        mark={markOf(r, OTHER_WAY)}
                      />
                      <p>
                        {r.joinFinal || r.joinStep
                          ? `Then step ${(r.joinStep ?? later.length) + 1}`
                          : 'Then the run ends'}
                      </p>
                    </>
                  ) : (
                    <p>Otherwise the run ends</p>
                  )}
                </div>
              </div>
            )}
          </Step>
        </li>
        {later.map((task, i) => (
          <li key={i}>
            {asks(i + 1)}
            <Step
              bot={botOf(r.stepAgents?.[i])}
              label={`Step ${i + 2}`}
              task={task}
              edit={edit(i + 1)}
              mark={markOf(r, i + 1)}
            >
              {linksOf(i + 1)}
            </Step>
          </li>
        ))}
        <li className="flow-end">Ends. Sooner if a step fails or has nothing new.</li>
      </ol>
    </details>
  );
}
