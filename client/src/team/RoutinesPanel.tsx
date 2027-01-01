import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import type { Room } from '../../../shared/rooms';
import {
  type Routine,
  OTHER_WAY,
  ROUTINE_CHECK_MAX,
  ROUTINE_LINKS_MAX,
  ROUTINE_TASK_MAX,
  ROUTINE_STEPS_MAX,
  ROUTINE_TITLE_MAX,
  type RoutineInput,
  type Schedule,
  type StepLink,
} from '../../../shared/routines';
import { type BotRules, DEFAULT_RULES, TEAM_PROVIDERS, type TeamAgent } from '../../../shared/team';
import { ConfirmDelete } from '../components/ConfirmDelete';
import { Dropdown } from '../components/Dropdown';
import { ArrowDownIcon, ArrowUpIcon, ClockIcon, PlusIcon, TrashIcon } from '../components/icons';
import { TargetList, targetText } from '../components/TargetList';
import { useAccounts } from '../components/useAccounts';
import { serialPoll } from '../lib/serialPoll';
import { isRemoteClient } from '../remote';
import { TeamAvatar } from './AgentAvatar';
import { HookDialog } from './HookDialog';
import { RoutineFlow } from './RoutineFlow';
import { RoomFaces } from './RoomView';
import { endWords, nextWords, runWords, scheduleWords, WEEK } from './routineWords';
import { useSkillPicker } from './SkillPicker';
import { teamApi } from './teamApi';
import './team-forms.css';

const WEEKDAYS = [1, 2, 3, 4, 5];
const daily = (days: number[]): Schedule => ({ kind: 'days', time: '09:00', days });

const IDEAS: Pick<RoutineInput, 'title' | 'task' | 'schedule'>[] = [
  {
    title: 'Morning summary',
    task: 'Tell me what changed in this project since yesterday and what is still open, in five lines or fewer.',
    schedule: daily(WEEKDAYS),
  },
  {
    title: 'Weekly check',
    task: 'Run the project checks. Report what fails and the likely cause. Change nothing.',
    schedule: daily([1]),
  },
  {
    title: 'Watch pull requests',
    task: 'Look for pull requests that wait for an answer or have failing checks. If there are none, there is nothing new.',
    schedule: { kind: 'every', minutes: 120 },
  },
];

/** `resume`: it had stopped, and goes on when this is saved. */
type Draft = RoutineInput & { id: number | null; resume?: boolean; focusStep?: number };

/** Work the project's bots start by themselves, by the clock. */
export function RoutinesPanel({
  projectId,
  agents,
  rooms,
  back,
  onOpen,
  onOpenRoom,
}: {
  projectId: number;
  agents: TeamAgent[];
  rooms: Room[];
  /** The way back to the list on a phone. */
  back?: ReactNode;
  onOpen: (threadId: number) => void;
  onOpenRoom: (roomId: number) => void;
}) {
  const [routines, setRoutines] = useState<Routine[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [hook, setHook] = useState<Routine | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      setRoutines(await teamApi.routines(projectId));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, [projectId]);
  useEffect(() => serialPoll(load, 3000, { pauseWhenHidden: true }), [load]);
  const act = async (action: () => Promise<unknown>) => {
    try {
      await action();
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const blank: Draft = {
    id: null,
    agentId: agents[0]?.id ?? null,
    roomId: null,
    title: '',
    task: '',
    schedule: daily(WEEKDAYS),
    active: true,
    checkScript: null,
  };
  return (
    <section className="panel" aria-label="Routines">
      <div className="panel-header">
        {back}
        <ClockIcon size={16} className="team-head-icon" />
        <h2>Routines</h2>
        <button
          type="button"
          className="btn btn-sm btn-primary"
          disabled={!agents.length}
          onClick={() => setDraft(blank)}
        >
          <PlusIcon size={14} /> New routine
        </button>
      </div>
      <p className="muted">
        Work a bot or a channel starts by itself, on time or when another program calls it. You can
        also just ask a bot: “every morning, tell me what changed”. ProjectBot has to be running.
      </p>
      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}
      {routines?.length === 0 && (
        <div className="team-empty-card">
          <ClockIcon size={24} className="empty-card-icon" />
          <p className="empty-card-title">No routines yet. Start with one of these:</p>
          <div className="specialists-actions">
            {IDEAS.map((idea) => (
              <button
                key={idea.title}
                type="button"
                className="btn"
                disabled={!agents.length}
                onClick={() => setDraft({ ...blank, ...idea })}
              >
                {idea.title}
              </button>
            ))}
          </div>
        </div>
      )}
      <ul className="routines">
        {routines?.map((r) => {
          const pending = r.pendingStep;
          const last = r.runs.find((run) => run.status === 'running') ?? r.runs[0];
          const running = !!pending || last?.status === 'running';
          const room = rooms.find((x) => x.id === r.roomId);
          const asks =
            running &&
            (room?.needsYou ||
              agents.some((a) =>
                a.threads.some((t) => t.id === r.threadId && t.state === 'needs-you'),
              ));
          return (
            <li key={r.id} className={r.active ? undefined : 'is-paused'}>
              {room ? <RoomFaces room={room} /> : <TeamAvatar id={r.agentId ?? 0} size={40} />}
              <div className="routine-words">
                <strong>{r.title}</strong>
                <span>
                  {room?.name ?? agents.find((a) => a.id === r.agentId)?.name} ·{' '}
                  {scheduleWords(r.schedule)}
                </span>
                <span>
                  {r.active
                    ? r.schedule.kind === 'web'
                      ? 'Waits for a call'
                      : nextWords(r.nextAt)
                    : r.schedule.kind === 'once' && last
                      ? running
                        ? 'Does not run again'
                        : 'Finished'
                      : r.ended === 'done'
                        ? 'Finished: its bot says it is no longer needed'
                        : r.ended === 'time'
                          ? `Ended on ${endWords(r.endsAt!)}`
                          : 'Paused'}
                  {r.active && r.endsAt && `, until ${endWords(r.endsAt)}`}
                </span>
                {r.checkScript && <span>Checks {r.checkScript} first</span>}
                <RoutineFlow
                  routine={r}
                  agents={agents}
                  conditionEditor={<ConditionEditor agents={agents} routine={r} reload={load} />}
                  onEdit={(focusStep) => setDraft({ ...r, focusStep })}
                />
                {pending && (
                  <StepReview
                    key={pending.run + '-' + pending.after}
                    pending={pending}
                    agents={agents}
                    decide={(proceed, skip) =>
                      void act(() =>
                        teamApi.decideStep(r.id, pending.run, pending.after, proceed, skip),
                      )
                    }
                  />
                )}
                {!pending && last && (
                  <span className={`routine-last is-${asks ? 'asking' : last.status}`}>
                    {asks
                      ? 'Needs you: it has a question'
                      : running
                        ? runWords(last)
                        : `Last run: ${runWords(last)}`}
                  </span>
                )}
              </div>
              <div className="specialists-actions">
                {(r.threadId || (room && last)) && (
                  <button
                    type="button"
                    className={`btn btn-sm${asks ? ' btn-primary' : ''}`}
                    aria-label={asks ? `Answer it: ${r.title}` : `See results of ${r.title}`}
                    onClick={() => (room ? onOpenRoom(room.id) : onOpen(r.threadId!))}
                  >
                    {asks ? 'Answer it' : 'See results'}
                  </button>
                )}
                {r.schedule.kind === 'web' && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    aria-label={`Address of ${r.title}`}
                    onClick={() => setHook(r)}
                  >
                    Address
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-sm"
                  aria-label={`Run ${r.title} now`}
                  disabled={running}
                  onClick={() => void act(() => teamApi.runRoutine(r.id))}
                >
                  Run now
                </button>
                {(r.schedule.kind !== 'once' || r.active) && (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={r.active}
                    className="routine-switch"
                    aria-label={`${r.active ? 'Pause' : 'Resume'} ${r.title}`}
                    title={r.active ? 'On: runs on its schedule' : 'Paused'}
                    onClick={() => {
                      // Its end has passed: it needs a new one first.
                      if (!r.active && r.endsAt && Date.parse(r.endsAt) <= Date.now())
                        setDraft({ ...r, endsAt: null, resume: true });
                      else void act(() => teamApi.updateRoutine(r.id, { active: !r.active }));
                    }}
                  >
                    <span aria-hidden="true" />
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-sm"
                  aria-label={`Edit ${r.title}`}
                  onClick={() => setDraft(r)}
                >
                  Edit
                </button>
                <ConfirmDelete
                  small
                  label={`Delete ${r.title}`}
                  heading={`Delete ${r.title}?`}
                  message="It does not run again. What it reported stays where it is."
                  onConfirm={() => act(() => teamApi.deleteRoutine(r.id))}
                />
              </div>
            </li>
          );
        })}
      </ul>
      {draft && (
        <RoutineDialog
          draft={draft}
          agents={agents}
          rooms={rooms}
          onClose={() => setDraft(null)}
          onSaved={(saved) => {
            void load();
            if (saved.schedule.kind === 'web' && draft.schedule.kind !== 'web') setHook(saved);
          }}
        />
      )}
      {hook && <HookDialog routine={hook} onClose={() => setHook(null)} />}
    </section>
  );
}

const pad = (n: number) => String(n).padStart(2, '0');
/** What a date and time field wants: this computer's time, without a zone. */
const localTime = (at: Date) =>
  `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`;

type How = 'day' | 'weekday' | 'week' | 'every' | 'once' | 'web';
const howOf = (s: Schedule): How =>
  s.kind !== 'days'
    ? s.kind
    : s.days.length === 7
      ? 'day'
      : [...s.days].sort().join('') === '12345'
        ? 'weekday'
        : 'week';

type Until = 'never' | 'day' | 'week' | 'month' | 'date';
const DAYS_UNTIL = { day: 1, week: 7, month: 30, date: 7 };
/** The end of the day that is this many days away. */
const endIn = (days: number) => {
  const at = new Date();
  at.setDate(at.getDate() + days);
  at.setHours(23, 59, 59, 0);
  return at.toISOString();
};
/** Whatever a stranger talks it into, it can change nothing, ask nobody and send nothing out. */
const harmless = (r: BotRules) =>
  r.work === 'read' &&
  r.talksTo !== 'all' &&
  !r.talksTo.length &&
  (r.browser === 'off' || (r.browser === 'listed' && !r.sites.length));

function RoutineDialog({
  draft: start,
  agents,
  rooms,
  onClose,
  onSaved,
}: {
  draft: Draft;
  agents: TeamAgent[];
  rooms: Room[];
  onClose: () => void;
  onSaved: (saved: Routine) => void;
}) {
  const [draft, setDraft] = useState(start);
  // Kept apart from the days, or choosing the seventh day would swap the form under the pointer.
  const [how, setHow] = useState(() => howOf(start.schedule));
  const [until, setUntil] = useState<Until>(start.endsAt ? 'date' : 'never');
  const [scripts, setScripts] = useState<string[]>([]);
  const [customScript, setCustomScript] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const local = !isRemoteClient();
  const dialog = useRef<HTMLDialogElement>(null);
  const ids = useId();
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
    const step = start.focusStep;
    if (step === undefined) return;
    const field = step === OTHER_WAY ? 'fallback' : step === 0 ? 'task' : `step-${step - 1}`;
    const task = document.getElementById(`${ids}-${field}`);
    task?.focus();
    task?.scrollIntoView?.({ block: 'center' });
  }, [ids, start.focusStep]);
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const { schedule } = draft;
  const bot = agents.find((a) => a.id === draft.agentId);
  const projectId = agents[0]?.projectId;
  useEffect(() => {
    if (!local || !projectId || schedule.kind === 'web') return;
    let active = true;
    teamApi.routineScripts(projectId).then(
      (found) => {
        if (active) setScripts(found);
      },
      () => {
        if (active) setScripts([]);
      },
    );
    return () => {
      active = false;
    };
  }, [local, projectId, schedule.kind]);
  const skills = useSkillPicker(
    draft.task,
    (task) => set({ task }),
    projectId ?? 0,
    draft.roomId
      ? (rooms.find((r) => r.id === draft.roomId)?.members.map((m) => m.agentId) ?? [])
      : draft.agentId
        ? [draft.agentId]
        : [],
  );
  const [rules, setRules] = useState<BotRules | null>(null);
  useEffect(() => {
    if (schedule.kind === 'web' && projectId)
      teamApi.rules(projectId).then(setRules, () => setRules(DEFAULT_RULES));
  }, [schedule.kind, projectId]);
  const accounts = useAccounts();
  const time = schedule.kind === 'days' ? schedule.time : '09:00';
  const choose = (next: How) => {
    setHow(next);
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(9, 0, 0, 0);
    set({
      schedule:
        next === 'web'
          ? { kind: 'web' }
          : next === 'every'
            ? { kind: 'every', minutes: 60 }
            : next === 'once'
              ? { kind: 'once', at: tomorrow.toISOString() }
              : {
                  kind: 'days',
                  time,
                  days: next === 'day' ? [0, 1, 2, 3, 4, 5, 6] : next === 'week' ? [1] : WEEKDAYS,
                },
    });
  };
  const steps = [draft.task, ...(draft.steps ?? [])];
  const stepAgents = steps.slice(1).map((_, i) => draft.stepAgents?.[i] ?? null);
  const stepLinks = draft.stepLinks ?? [];
  const pruneLinks = (links: StepLink[], count: number, hasContinueOn: boolean): StepLink[] =>
    links.filter(
      (l) =>
        l.from >= 0 &&
        l.from < count - 1 &&
        (l.to === null || (l.to > l.from && l.to < count)) &&
        !(l.from === 0 && hasContinueOn),
    );
  const sequence = (
    tasks: string[],
    nextAgents: (number | null)[] = stepAgents,
    nextLinks: StepLink[] = stepLinks,
  ) =>
    set({
      task: tasks[0]!,
      steps: tasks.slice(1),
      ...(draft.joinStep && draft.joinStep >= tasks.length - 1
        ? { joinStep: null, joinFinal: draft.joinStep === tasks.length - 1 }
        : {}),
      stepAgents: tasks.slice(1).map((_, i) => nextAgents[i] ?? null),
      stepLinks: pruneLinks(nextLinks, tasks.length, !!draft.continueOn?.trim()),
    });
  const move = (index: number, offset: number) => {
    const other = index + offset;
    const nextTasks = [...steps];
    const nextBots: (number | null)[] = [draft.agentId, ...stepAgents];
    [nextTasks[index], nextTasks[other]] = [nextTasks[other]!, nextTasks[index]!];
    [nextBots[index], nextBots[other]] = [nextBots[other]!, nextBots[index]!];
    const primary = nextBots[0] ?? draft.agentId;
    const normalizedAgents = nextBots.slice(1).map((id) => (id === primary ? null : id));
    const mapIdx = (n: number) => (n === index ? other : n === other ? index : n);
    const remapped = stepLinks.map((l) => ({
      ...l,
      from: mapIdx(l.from),
      to: l.to === null ? null : mapIdx(l.to),
    }));
    set({
      agentId: primary,
      task: nextTasks[0]!,
      steps: nextTasks.slice(1),
      stepAgents: normalizedAgents,
      stepLinks: pruneLinks(remapped, nextTasks.length, !!draft.continueOn?.trim()),
    });
  };
  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError('');
    const { agentId, roomId, title, task, active, catchUp, resume } = draft;
    const endsAt = schedule.kind === 'once' ? null : (draft.endsAt ?? null);
    const model = roomId ? null : (draft.model ?? null);
    const checkPatch = local
      ? { checkScript: schedule.kind === 'web' ? null : draft.checkScript?.trim() || null }
      : {};
    const input = {
      agentId,
      roomId,
      title,
      task,
      schedule,
      endsAt,
      catchUp,
      model,
      ...checkPatch,
      ...(draft.steps ? { steps: draft.steps } : {}),
      ...(draft.steps?.length
        ? {
            stepAgents: stepAgents.some((id) => id !== null) ? stepAgents : [],
            stepLinks: pruneLinks(stepLinks, steps.length, !!draft.continueOn?.trim()).map((l) =>
              l.when?.trim()
                ? { from: l.from, when: l.when.trim(), to: l.to }
                : { from: l.from, to: l.to },
            ),
            reviewSteps: !!draft.reviewSteps,
            continueOn: draft.continueOn?.trim() ?? '',
            joinFinal: !!draft.joinFinal,
            joinStep: draft.joinStep ?? null,
            fallbackAgent: draft.fallbackAgent ?? null,
            fallbackTask: draft.continueOn?.trim() ? (draft.fallbackTask?.trim() ?? '') : '',
          }
        : {}),
    };
    try {
      const saved =
        draft.id === null
          ? await teamApi.createRoutine({ ...input, active })
          : await teamApi.updateRoutine(draft.id, resume ? { ...input, active: true } : input);
      onClose();
      onSaved(saved);
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="confirm-dialog team-dialog"
      aria-labelledby={`${ids}-heading`}
      onClose={onClose}
    >
      <form onSubmit={save}>
        <div className="dialog-body">
          <h2 id={`${ids}-heading`}>{draft.id === null ? 'New routine' : `Edit ${start.title}`}</h2>
          <div className="field">
            <label htmlFor={`${ids}-title`}>Name</label>
            <input
              id={`${ids}-title`}
              className="input"
              required
              maxLength={ROUTINE_TITLE_MAX}
              placeholder="Morning summary"
              value={draft.title}
              onChange={(e) => set({ title: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor={`${ids}-task`}>
              {steps.length > 1 ? 'Step 1' : 'What should it do?'}
            </label>
            <div className="skill-field">
              <textarea
                id={`${ids}-task`}
                className="textarea"
                required
                rows={4}
                maxLength={ROUTINE_TASK_MAX}
                placeholder="Tell me what changed since yesterday, in five lines. Begin with / to choose a skill."
                value={draft.task}
                onChange={(e) => set({ task: e.target.value })}
                onKeyDown={(e) => void skills.onKeyDown(e)}
                {...skills.box}
              />
              {skills.list}
            </div>
            {steps.length > 1 && (
              <div className="routine-sequence is-cards">
                {steps.slice(1).map((task, i) => (
                  <div className="routine-step-card" key={i}>
                    <div className="target-head">
                      <div className="target-rank">
                        <span className="target-step" aria-hidden="true">
                          {i + 2}
                        </span>
                        <label htmlFor={ids + '-step-' + i}>Step {i + 2}</label>
                      </div>
                      <div className="target-actions">
                        <button
                          type="button"
                          className="target-action"
                          aria-label={`Move step ${i + 2} up`}
                          title={`Move step ${i + 2} up`}
                          onClick={() => move(i + 1, -1)}
                        >
                          <ArrowUpIcon size={14} />
                        </button>
                        <button
                          type="button"
                          className="target-action"
                          aria-label={`Move step ${i + 2} down`}
                          title={`Move step ${i + 2} down`}
                          disabled={i + 2 === steps.length}
                          onClick={() => move(i + 1, 1)}
                        >
                          <ArrowDownIcon size={14} />
                        </button>
                        <button
                          type="button"
                          className="target-action is-remove"
                          aria-label={`Remove step ${i + 2}`}
                          title={`Remove step ${i + 2}`}
                          onClick={() =>
                            sequence(
                              steps.filter((_, j) => j !== i + 1),
                              stepAgents.filter((_, j) => j !== i),
                              stepLinks
                                .filter((l) => l.from !== i + 1 && l.to !== i + 1)
                                .map((l) => ({
                                  ...l,
                                  from: l.from > i + 1 ? l.from - 1 : l.from,
                                  to: l.to === null ? null : l.to > i + 1 ? l.to - 1 : l.to,
                                })),
                            )
                          }
                        >
                          <TrashIcon size={14} />
                        </button>
                      </div>
                    </div>
                    <textarea
                      id={ids + '-step-' + i}
                      className="textarea"
                      rows={2}
                      maxLength={ROUTINE_TASK_MAX}
                      required
                      value={task}
                      onChange={(e) =>
                        sequence(steps.map((t, j) => (j === i + 1 ? e.target.value : t)))
                      }
                    />
                    {agents.length > 1 && (
                      <div className="field">
                        <label>Who does step {i + 2}?</label>
                        <Dropdown
                          label={`Who does step ${i + 2}?`}
                          value={stepAgents[i] ? String(stepAgents[i]) : ''}
                          options={[
                            { value: '', label: `Same as step 1 (${bot?.name ?? 'bot'})` },
                            ...agents
                              .filter((a) => a.id !== draft.agentId)
                              .map((a) => ({ value: String(a.id), label: a.name })),
                          ]}
                          onChange={(who) =>
                            sequence(
                              steps,
                              stepAgents.map((id, j) =>
                                j === i ? (who ? Number(who) : null) : id,
                              ),
                            )
                          }
                        />
                      </div>
                    )}
                  </div>
                ))}
                <p className="muted">
                  Each step runs after the previous one finishes. Steps on another bot receive the
                  previous answer. A quiet reply, failure or stop ends the run.
                </p>
                <ConditionFields
                  agents={agents}
                  later={steps.slice(1)}
                  primary={draft.agentId}
                  ids={ids}
                  draft={draft}
                  set={(patch) =>
                    set({
                      ...patch,
                      ...(patch.continueOn?.trim()
                        ? { stepLinks: stepLinks.filter((l) => l.from !== 0) }
                        : {}),
                    })
                  }
                />
                <BranchLinksFields
                  stepsCount={steps.length}
                  hasContinueOn={!!draft.continueOn?.trim()}
                  links={stepLinks}
                  onChange={(nextLinks) => set({ stepLinks: nextLinks })}
                />
                <label className="routine-review">
                  <input
                    type="checkbox"
                    checked={!!draft.reviewSteps}
                    onChange={(e) => set({ reviewSteps: e.target.checked })}
                  />
                  Ask me before each next step
                </label>
              </div>
            )}
            {schedule.kind !== 'web' && !draft.roomId && steps.length < ROUTINE_STEPS_MAX && (
              <button
                type="button"
                className="btn btn-sm routine-add-btn"
                onClick={() => sequence([...steps, ''], [...stepAgents, null])}
              >
                <PlusIcon size={14} /> Add step
              </button>
            )}
          </div>
          <div className="field">
            <label>Who does it?</label>
            <Dropdown
              label="Who does it?"
              value={draft.roomId ? `c${draft.roomId}` : `${draft.agentId}`}
              options={[
                ...agents.map((a) => ({ value: `${a.id}`, label: a.name })),
                ...rooms.map((c) => ({ value: `c${c.id}`, label: `${c.name} (channel)` })),
              ]}
              onChange={(who) => {
                if (who.startsWith('c')) {
                  set({ agentId: null, roomId: Number(who.slice(1)) });
                } else {
                  const nextId = Number(who);
                  set({
                    agentId: nextId,
                    roomId: null,
                    ...(draft.stepAgents
                      ? { stepAgents: draft.stepAgents.map((id) => (id === nextId ? null : id)) }
                      : {}),
                  });
                }
              }}
            />
          </div>
          {bot && (
            <div className="field">
              <label>On which model?</label>
              <Dropdown
                label="On which model?"
                value={draft.model ? 'own' : 'bot'}
                options={[
                  {
                    value: 'bot',
                    label: `As ${bot.name}: ${targetText(bot.targets[0]!, accounts)}`,
                  },
                  { value: 'own', label: 'Another one for this routine' },
                ]}
                onChange={(next) => set({ model: next === 'own' ? bot.targets[0]! : null })}
              />
            </div>
          )}
          {bot && draft.model && (
            <TargetList
              targets={[draft.model]}
              providers={TEAM_PROVIDERS}
              accounts={accounts}
              max={1}
              legend="Model for this routine"
              onChange={([model]) => set({ model })}
            />
          )}
          <div className="routine-when">
            <div className="field">
              <label>When?</label>
              <Dropdown
                label="When?"
                value={how}
                options={[
                  { value: 'weekday' as How, label: 'Weekdays' },
                  { value: 'day' as How, label: 'Every day' },
                  { value: 'week' as How, label: 'On chosen days' },
                  { value: 'every' as How, label: 'Again and again' },
                  { value: 'once' as How, label: 'Once' },
                  { value: 'web' as How, label: 'When another program calls it' },
                ]}
                onChange={choose}
              />
            </div>
            {schedule.kind === 'days' && (
              <div className="field">
                <label htmlFor={`${ids}-time`}>At</label>
                <input
                  id={`${ids}-time`}
                  type="time"
                  className="input"
                  required
                  value={schedule.time}
                  onChange={(e) => set({ schedule: { ...schedule, time: e.target.value } })}
                />
              </div>
            )}
            {schedule.kind === 'every' && (
              <div className="field">
                <label>How often?</label>
                <Dropdown
                  label="How often?"
                  value={schedule.minutes}
                  options={[...new Set([15, 30, 60, 120, 240, 480, 720, schedule.minutes])]
                    .sort((a, b) => a - b)
                    .map((minutes) => ({
                      value: minutes,
                      label: scheduleWords({ kind: 'every', minutes }),
                    }))}
                  onChange={(minutes) => set({ schedule: { kind: 'every', minutes } })}
                />
              </div>
            )}
            {schedule.kind === 'once' && (
              <div className="field">
                <label htmlFor={`${ids}-once`}>Day and time</label>
                <input
                  id={`${ids}-once`}
                  type="datetime-local"
                  className="input"
                  required
                  value={localTime(new Date(schedule.at))}
                  onChange={(e) => {
                    // The field is empty while the owner is still typing a date.
                    if (e.target.value)
                      set({
                        schedule: { kind: 'once', at: new Date(e.target.value).toISOString() },
                      });
                  }}
                />
              </div>
            )}
            {(schedule.kind === 'once' || schedule.kind === 'days') && (
              <div className="field">
                <label>If ProjectBot is off then?</label>
                <Dropdown
                  label="If ProjectBot is off then?"
                  value={draft.catchUp === false ? 'skip' : 'run'}
                  options={[
                    { value: 'run', label: 'Run it when it is back' },
                    { value: 'skip', label: 'Skip it' },
                  ]}
                  onChange={(next) => set({ catchUp: next === 'run' })}
                />
              </div>
            )}
            {schedule.kind !== 'once' && (
              <div className="field">
                <label>Until?</label>
                <Dropdown
                  label="Until?"
                  value={until}
                  options={[
                    { value: 'never' as Until, label: 'I stop it' },
                    { value: 'day' as Until, label: 'Tomorrow' },
                    { value: 'week' as Until, label: 'A week from now' },
                    { value: 'month' as Until, label: 'A month from now' },
                    { value: 'date' as Until, label: 'On a date' },
                  ]}
                  onChange={(next) => {
                    setUntil(next);
                    set({ endsAt: next === 'never' ? null : endIn(DAYS_UNTIL[next]) });
                  }}
                />
              </div>
            )}
            {schedule.kind !== 'once' && until === 'date' && draft.endsAt && (
              <div className="field">
                <label htmlFor={`${ids}-end`}>Last day</label>
                <input
                  id={`${ids}-end`}
                  type="date"
                  className="input"
                  required
                  min={localTime(new Date()).slice(0, 10)}
                  value={localTime(new Date(draft.endsAt)).slice(0, 10)}
                  onChange={(e) => {
                    if (e.target.value)
                      set({ endsAt: new Date(`${e.target.value}T23:59:59`).toISOString() });
                  }}
                />
              </div>
            )}
          </div>
          {schedule.kind !== 'web' &&
            (local ? (
              <>
                <div className="field">
                  <label>Check script</label>
                  <Dropdown
                    label="Check script"
                    value={customScript ? '__other__' : (draft.checkScript ?? '')}
                    options={[
                      { value: '', label: 'None (always run the bot)' },
                      ...(draft.checkScript && !customScript && !scripts.includes(draft.checkScript)
                        ? [{ value: draft.checkScript, label: draft.checkScript }]
                        : []),
                      ...scripts.map((s) => ({ value: s, label: s })),
                      { value: '__other__', label: 'Other file in this project…' },
                    ]}
                    onChange={(next) => {
                      if (next === '__other__') {
                        setCustomScript(true);
                      } else {
                        setCustomScript(false);
                        set({ checkScript: next || null });
                      }
                    }}
                  />
                </div>
                {customScript && (
                  <div className="field">
                    <label htmlFor={`${ids}-script`}>Script path in this project</label>
                    <input
                      id={`${ids}-script`}
                      className="input"
                      maxLength={ROUTINE_CHECK_MAX}
                      placeholder="scripts/check.mjs"
                      value={draft.checkScript ?? ''}
                      onChange={(e) => set({ checkScript: e.target.value || null })}
                    />
                  </div>
                )}
                <p className="muted">
                  Runs first without a shell (30 s limit). If it prints nothing, the bot does not
                  run. If it prints text, the bot gets it.
                </p>
              </>
            ) : (
              <p className="muted">
                {draft.checkScript
                  ? `Check script: ${draft.checkScript}. You can change it on the computer that runs ProjectBot only.`
                  : 'Check scripts can be chosen on the computer that runs ProjectBot only.'}
              </p>
            ))}
          {schedule.kind === 'web' && (
            <>
              <p className="muted">
                It gets an address and a secret when you save. The bot sees what the caller sends.
              </p>
              {bot && rules && !harmless(bot.rules ?? rules) && (
                <p className="team-notice is-inline">
                  Can strangers write what is sent, such as comments or emails? Then use a bot that
                  may only read, talk to nobody and not browse any website. {bot.name} may do more.
                </p>
              )}
              {draft.roomId && (
                <p className="team-notice is-inline">
                  Can strangers write what is sent, such as comments or emails? Then do not use a
                  channel: its bots pass on what they read. Use one bot that may only read.
                </p>
              )}
            </>
          )}
          {how === 'week' && schedule.kind === 'days' && (
            <fieldset className="routine-days is-pills">
              <legend className="sr-only">Days</legend>
              {[1, 2, 3, 4, 5, 6, 0].map((day) => (
                <label key={day} className="routine-day">
                  <input
                    type="checkbox"
                    checked={schedule.days.includes(day)}
                    onChange={(e) =>
                      set({
                        schedule: {
                          ...schedule,
                          days: e.target.checked
                            ? [...schedule.days, day]
                            : schedule.days.filter((d) => d !== day),
                        },
                      })
                    }
                  />
                  <span>{WEEK[day]}</span>
                </label>
              ))}
            </fieldset>
          )}
          {error && (
            <div className="error-banner" role="alert">
              {error}
            </div>
          )}
        </div>
        <div className="dialog-footer">
          <button type="button" className="btn" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {draft.id === null ? 'Create routine' : 'Save'}
          </button>
        </div>
      </form>
    </dialog>
  );
}

function StepReview({
  pending,
  agents,
  decide,
}: {
  pending: NonNullable<Routine['pendingStep']>;
  agents: TeamAgent[];
  decide: (proceed: boolean, skip?: number) => void;
}) {
  const [skip, setSkip] = useState(0);
  const tasks = [pending.task, ...(pending.later ?? [])];
  const botIds = [
    pending.agentId ?? null,
    ...(pending.later ?? []).map((_, i) => pending.laterAgents?.[i] ?? null),
  ];
  const nextBot = botIds[skip] ? agents.find((a) => a.id === botIds[skip])?.name : undefined;
  return (
    <>
      <span className="is-asking">
        Waiting for you to start the next step{nextBot ? ` (${nextBot})` : ''}
      </span>
      <div className="routine-next" aria-live="polite">
        {tasks[skip]}
      </div>
      {tasks.length > 1 && (
        <div className="routine-step-actions">
          <button type="button" className="btn" disabled={!skip} onClick={() => setSkip(skip - 1)}>
            Back
          </button>
          <button
            type="button"
            className="btn"
            disabled={skip === tasks.length - 1}
            onClick={() => setSkip(skip + 1)}
          >
            Skip ahead
          </button>
        </div>
      )}
      <div className="routine-step-actions">
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => decide(true, skip || undefined)}
        >
          {skip ? `Skip ${skip} and start this step` : 'Start next step'}
        </button>
        <button type="button" className="btn" onClick={() => decide(false)}>
          Stop this run
        </button>
      </div>
    </>
  );
}

type Condition = Pick<
  RoutineInput,
  'continueOn' | 'fallbackTask' | 'fallbackAgent' | 'joinFinal' | 'joinStep'
>;

function BranchLinksFields({
  stepsCount,
  hasContinueOn,
  links,
  onChange,
}: {
  stepsCount: number;
  hasContinueOn: boolean;
  links: StepLink[];
  onChange: (next: StepLink[]) => void;
}) {
  const fromOptions = Array.from({ length: Math.max(0, stepsCount - 1) }, (_, i) => i).filter(
    (i) => !(i === 0 && hasContinueOn),
  );
  if (!fromOptions.length && !links.length) return null;
  const updateAt = (idx: number, patch: Partial<StepLink>) =>
    onChange(
      links.map((l, i) => {
        if (i !== idx) return l;
        const next: StepLink = { ...l, ...patch };
        if (next.to !== null && next.to <= next.from) next.to = null;
        return next;
      }),
    );
  const addLink = () => {
    const from = fromOptions[0] ?? 0;
    const taken = new Set(
      links
        .filter((l) => l.from === from && !l.when?.trim() && l.to !== null)
        .map((l) => l.to as number),
    );
    let to: number | null = null;
    for (let t = from + 1; t < stepsCount; t++) {
      if (!taken.has(t)) {
        to = t;
        break;
      }
    }
    onChange([...links, { from, to }]);
  };
  return (
    <div className="routine-links">
      <div className="routine-links-head">
        <strong>Branch connections</strong>
        <span className="muted">
          Jump forward, end early, or add multiple connections from the same step to run branches in
          parallel. Leave the line blank for a default path.
        </span>
      </div>
      {links.map((link, idx) => {
        const targets = Array.from(
          { length: Math.max(0, stepsCount - link.from - 1) },
          (_, k) => link.from + 1 + k,
        );
        return (
          <div className="routine-link-row" key={idx}>
            <Dropdown
              label={`Source step for connection ${idx + 1}`}
              value={String(link.from)}
              options={fromOptions.map((i) => ({ value: String(i), label: `Step ${i + 1}` }))}
              onChange={(val) => updateAt(idx, { from: Number(val) })}
            />
            <input
              className="input"
              maxLength={100}
              aria-label={`Condition for connection ${idx + 1}`}
              placeholder="Any reply (default)"
              value={link.when ?? ''}
              onChange={(e) => updateAt(idx, { when: e.target.value })}
            />
            <Dropdown
              label={`Destination for connection ${idx + 1}`}
              value={link.to === null ? 'end' : String(link.to)}
              options={[
                ...targets.map((t) => ({ value: String(t), label: `Step ${t + 1}` })),
                { value: 'end', label: 'End the run' },
              ]}
              onChange={(val) => updateAt(idx, { to: val === 'end' ? null : Number(val) })}
            />
            <button
              type="button"
              className="target-action is-remove"
              aria-label={`Remove connection ${idx + 1}`}
              title={`Remove connection ${idx + 1}`}
              onClick={() => onChange(links.filter((_, i) => i !== idx))}
            >
              <TrashIcon size={14} />
            </button>
          </div>
        );
      })}
      {links.length < ROUTINE_LINKS_MAX && fromOptions.length > 0 && (
        <div>
          <button type="button" className="btn btn-sm" onClick={addLink}>
            <PlusIcon size={14} /> Add connection
          </button>
        </div>
      )}
    </div>
  );
}

function ConditionFields({
  later,
  agents,
  primary,
  ids,
  draft,
  set,
}: {
  ids: string;
  agents: TeamAgent[];
  later: string[];
  primary: number | null;
  draft: Condition;
  set: (value: Condition) => void;
}) {
  return (
    <>
      {' '}
      <label htmlFor={`${ids}-continue`}>
        Only continue if the first reply ends with this line
      </label>
      <input
        id={`${ids}-continue`}
        className="input"
        maxLength={100}
        placeholder="Optional"
        value={draft.continueOn ?? ''}
        onChange={(e) => set({ continueOn: e.target.value })}
      />
      <p className="muted">
        Tell the bot in step 1 when to use this exact line. Capital letters matter. Leave blank to
        continue after any normal reply.
      </p>
      {!!draft.continueOn?.trim() && (
        <>
          <label htmlFor={`${ids}-fallback`}>Otherwise, run this task instead</label>
          <textarea
            id={`${ids}-fallback`}
            className="textarea"
            rows={2}
            maxLength={ROUTINE_TASK_MAX}
            placeholder="Optional. Leave blank to end the run."
            value={draft.fallbackTask ?? ''}
            onChange={(e) => set({ fallbackTask: e.target.value })}
          />
          {!!draft.fallbackTask?.trim() && (agents.length > 1 || draft.fallbackAgent) && (
            <div className="field">
              <label>Who does the alternate task?</label>
              <Dropdown
                label="Who does the alternate task?"
                value={
                  draft.fallbackAgent && draft.fallbackAgent !== primary
                    ? String(draft.fallbackAgent)
                    : ''
                }
                options={[
                  { value: '', label: 'Same as step 1' },
                  ...agents
                    .filter((a) => a.id !== primary)
                    .map((a) => ({ value: String(a.id), label: a.name })),
                ]}
                onChange={(who) => set({ fallbackAgent: who ? Number(who) : null })}
              />
              <p className="muted">Another bot receives the first reply.</p>
            </div>
          )}
          <p className="muted">Runs if the first reply does not end with that line.</p>
          {!!draft.fallbackTask?.trim() && (
            <label className="routine-review">
              <input
                type="checkbox"
                checked={!!draft.joinFinal || !!draft.joinStep}
                onChange={(e) => set({ joinFinal: e.target.checked, joinStep: null })}
              />
              Continue after the alternate task
            </label>
          )}
          {!!draft.fallbackTask?.trim() &&
            (draft.joinFinal || draft.joinStep) &&
            later.length > 1 && (
              <Dropdown
                label="Resume at"
                value={String(draft.joinStep ?? later.length)}
                options={later.map((_, i) => ({
                  value: String(i + 1),
                  label: i === later.length - 1 ? 'Final step' : 'Step ' + (i + 2),
                }))}
                onChange={(value) =>
                  set({
                    joinFinal: Number(value) === later.length,
                    joinStep: Number(value) === later.length ? null : Number(value),
                  })
                }
              />
            )}
          <p className="muted">
            {!draft.fallbackTask?.trim()
              ? 'Leave blank to end the run.'
              : draft.joinFinal || draft.joinStep
                ? `Continues with "${later[(draft.joinStep ?? later.length) - 1]}".`
                : 'The run ends after the alternate task.'}
          </p>
        </>
      )}
    </>
  );
}

function ConditionEditor({
  routine,
  reload,
  agents,
}: {
  agents: TeamAgent[];
  routine: Routine;
  reload: () => Promise<void>;
}) {
  const ids = useId();
  const [draft, setDraft] = useState<Condition | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const editing = draft !== null;
  useEffect(() => {
    if (editing) document.getElementById(`${ids}-continue`)?.focus();
  }, [ids, editing]);
  if (!draft)
    return (
      <button
        type="button"
        className="btn btn-sm flow-edit"
        onClick={() => {
          setError('');
          setDraft({
            continueOn: routine.continueOn ?? '',
            joinFinal: !!routine.joinFinal,
            joinStep: routine.joinStep,
            fallbackAgent: routine.fallbackAgent ?? null,
            fallbackTask: routine.fallbackTask ?? '',
          });
        }}
      >
        {routine.continueOn ? 'Edit condition' : 'Add condition'}
      </button>
    );
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    const continueOn = draft.continueOn?.trim() ?? '';
    try {
      await teamApi.updateRoutine(routine.id, {
        continueOn,
        ...(continueOn && draft.fallbackTask?.trim()
          ? {
              joinFinal: !!draft.joinFinal,
              joinStep: draft.joinStep ?? null,
              fallbackAgent: draft.fallbackAgent ?? null,
            }
          : {}),
        fallbackTask: continueOn ? (draft.fallbackTask?.trim() ?? '') : '',
      });
      await reload();
      setDraft(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="flow-choice field" onSubmit={(e) => void save(e)}>
      <ConditionFields
        agents={agents}
        later={routine.steps ?? []}
        primary={routine.agentId}
        ids={ids}
        draft={draft}
        set={(patch) => setDraft({ ...draft, ...patch })}
      />
      {!draft.continueOn?.trim() && routine.fallbackTask && (
        <p>Saving will also remove the alternate task.</p>
      )}
      {error && <div className="error-banner">{error}</div>}
      <div className="routine-step-actions">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          Save condition
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => setDraft(null)}>
          Cancel
        </button>
      </div>
    </form>
  );
}
