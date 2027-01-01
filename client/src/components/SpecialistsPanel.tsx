import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import {
  SPECIALIST_INSTRUCTIONS_MAX,
  SPECIALIST_NAME_MAX,
  SPECIALIST_PURPOSE_MAX,
  type SpecialistHold,
  type SpecialistInput,
  type SpecialistProviderId,
  type SpecialistRun,
  type SpecialistTarget,
  type SpecialistView,
} from '../../../shared/specialists';
import type { ModelTarget, ProjectDefaultsView } from '../../../shared/team';
import { SharedModels } from './SharedModels';
import { teamApi } from '../team/teamApi';
import { useAccounts } from './useAccounts';
import { ModelFields, planFor } from './ModelFields';
import { ConfirmDelete } from './ConfirmDelete';
import { Dropdown } from './Dropdown';
import { PlusIcon, ProviderIcon, SubagentIcon } from './icons';
import { targetText } from './TargetList';
import { specialistsApi } from './specialistsApi';
import { STARTER_SUBAGENTS, subagentTarget } from './starterSubagents';
import './specialists.css';

const toModel = (t: SpecialistTarget): ModelTarget => ({
  ...t,
  accountId: t.accountId === null ? null : Number(t.accountId),
});
const fromModel = (t: ModelTarget): SpecialistTarget => ({
  ...t,
  providerId: t.providerId as SpecialistProviderId,
  accountId: t.accountId === null ? null : String(t.accountId),
});

type Draft = SpecialistInput & { id: number | null };

const blank = (projectId: number | null, defaults?: ProjectDefaultsView | null): Draft => {
  const plan = defaults && planFor(defaults, 'subagent');
  return {
    id: null,
    projectId,
    name: '',
    purpose: '',
    instructions: '',
    access: 'read',
    timeoutMinutes: 10,
    targets: plan?.targets.map(fromModel) ?? [subagentTarget('codex')],
    inheritModels: true,
    rotation: 'in-order',
    switchAtPercent: plan?.switchAtPercent ?? null,
  };
};

const TEMPLATES: Partial<Draft>[] = STARTER_SUBAGENTS;

const time = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

const holdText = (hold: SpecialistHold | null) =>
  !hold ? 'ready' : hold.until ? `paused until ${time(hold.until)}` : 'paused';

const isOpen = (run: SpecialistRun) => run.status === 'queued' || run.status === 'running';

export function SpecialistsPanel({
  projectId,
  back,
}: {
  projectId: number | null;
  /** The way back to the list on a phone. */
  back?: ReactNode;
}) {
  const [specialists, setSpecialists] = useState<SpecialistView[] | null>(null);
  const [runs, setRuns] = useState<SpecialistRun[]>([]);
  const accounts = useAccounts();
  const [defaults, setDefaults] = useState<ProjectDefaultsView | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const [list, recent] = await Promise.all([
        specialistsApi.list(projectId),
        specialistsApi.runs(projectId),
      ]);
      setSpecialists(list);
      setRuns(recent);
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, [projectId]);

  const busy = runs.some(isOpen);
  useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    const timer = setInterval(() => void load(), busy ? 4000 : 30_000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [load, busy]);
  useEffect(() => {
    let here = true;
    const req = projectId !== null ? teamApi.projectDefaults(projectId) : teamApi.defaults();
    req.then(
      (d) => here && setDefaults(d),
      () => undefined,
    );
    return () => {
      here = false;
    };
  }, [projectId]);

  const act = async (action: () => Promise<unknown>) => {
    try {
      await action();
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <section className="panel specialists" aria-label="Subagents">
      <div className="panel-header">
        {back}
        <SubagentIcon size={16} className="team-head-icon" />
        <h2>Subagents</h2>
        <button
          type="button"
          className="btn btn-sm btn-primary"
          onClick={() => setDraft(blank(projectId, defaults))}
        >
          <PlusIcon size={14} /> New subagent
        </button>
      </div>
      <p className="muted">
        Your bots call these for one job, like drawing an image. When a model reaches its limit, the
        next backup takes over.
      </p>
      {defaults?.effectiveSubagent && (
        <SharedModels
          subagentsOnly
          view={defaults}
          project={projectId === null ? null : 'this project'}
          onSave={async (_, subagent) => {
            setDefaults(
              projectId === null
                ? await teamApi.setDefaults({ subagent })
                : await teamApi.setProjectDefaults(projectId, { subagent }),
            );
            await load();
          }}
        />
      )}
      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}

      {specialists?.length === 0 && (
        <div className="empty-card">
          <SubagentIcon size={24} />
          <p>No subagents yet. Start with one of these:</p>
          <div className="specialists-actions">
            {TEMPLATES.map((template) => (
              <button
                key={template.name}
                type="button"
                className="btn"
                onClick={() =>
                  setDraft({ ...blank(projectId), ...template, inheritModels: !template.targets })
                }
              >
                {template.name}
              </button>
            ))}
          </div>
        </div>
      )}

      <ul className="specialists-list">
        {specialists?.map((s) => (
          <li key={s.id}>
            <div className="specialists-row">
              <strong>{s.name}</strong>
              <span className="faint">
                {s.access === 'edit' ? 'Can edit files' : 'Read only'}
                {s.rotation === 'spread' ? ' · spreads work' : ''}
                {projectId !== null && s.projectId === null ? ' · every project' : ''}
              </span>
              <span className="specialists-actions">
                <button
                  type="button"
                  className="btn btn-sm"
                  aria-label={`Edit ${s.name}`}
                  onClick={() => setDraft({ ...s })}
                >
                  Edit
                </button>
                <ConfirmDelete
                  small
                  label={`Delete ${s.name}`}
                  heading={`Delete ${s.name}?`}
                  message="Its queued and running runs are cancelled. Past runs stay in the list."
                  onConfirm={() => act(() => specialistsApi.remove(s.id))}
                />
              </span>
            </div>
            <p className="muted">{s.purpose}</p>
            <ol className="specialists-targets" aria-label={`${s.name} targets`}>
              {s.targets.map((t, i) => (
                <li
                  key={i}
                  className={`chip${s.holds[i] ? ' is-held' : ''}`}
                  title={s.holds[i]?.reason}
                >
                  <ProviderIcon id={t.providerId} />
                  <span>{targetText(toModel(t), accounts)}</span>
                  <span className={`badge${s.holds[i] ? ' badge-danger' : ''}`}>
                    {holdText(s.holds[i] ?? null)}
                  </span>
                </li>
              ))}
            </ol>
          </li>
        ))}
      </ul>

      {runs.length > 0 && (
        <>
          <h3>Recent runs</h3>
          <ul className="specialists-list">
            {runs.map((run) => (
              <li key={run.id}>
                <div className="specialists-row">
                  <strong>{run.specialistName}</strong>
                  <span className={`badge${run.status === 'failed' ? ' badge-danger' : ''}`}>
                    {run.status}
                  </span>
                  <span className="faint">{time(run.createdAt)}</span>
                  {isOpen(run) && (
                    <span className="specialists-actions">
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => void act(() => specialistsApi.cancel(run.id))}
                      >
                        Cancel run
                      </button>
                    </span>
                  )}
                </div>
                <p className="muted specialists-task" title={run.task}>
                  {run.task}
                </p>
                {run.error && <p className="specialists-error">{run.error}</p>}
                <details>
                  <summary>
                    {run.attempts.length === 1 ? '1 attempt' : `${run.attempts.length} attempts`}
                  </summary>
                  <ol>
                    {run.attempts.map((a, i) => (
                      <li key={i} className="specialists-attempt">
                        <ProviderIcon id={a.target.providerId} size={14} />
                        <span>
                          {targetText(toModel(a.target), accounts)}: {a.outcome.replace('_', ' ')}
                          {a.reason ? `. ${a.reason}` : ''}
                        </span>
                      </li>
                    ))}
                  </ol>
                  {run.files.length > 0 && <p>Files: {run.files.join(', ')}</p>}
                  {run.answer && <pre className="specialists-answer">{run.answer}</pre>}
                </details>
              </li>
            ))}
          </ul>
        </>
      )}

      {draft && (
        <Editor
          initial={draft}
          projectId={projectId}
          onClose={() => setDraft(null)}
          onSaved={() => void load()}
        />
      )}
    </section>
  );
}

/** The form for a new one, with what the Marketplace has filled in. */
export function NewSubagent({
  projectId,
  from,
  onClose,
  onSaved,
}: {
  projectId: number | null;
  from: Partial<SpecialistInput>;
  onClose: () => void;
  onSaved: () => void;
}) {
  return (
    <Editor
      initial={{ ...blank(projectId), inheritModels: !from.targets, ...from }}
      projectId={projectId}
      onClose={onClose}
      onSaved={onSaved}
    />
  );
}

function Editor({
  initial,
  projectId,
  onClose,
  onSaved,
}: {
  initial: Draft;
  projectId: number | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const ids = useId();
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);

  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError('');
    const input: SpecialistInput = {
      projectId: draft.projectId,
      name: draft.name,
      purpose: draft.purpose,
      instructions: draft.instructions,
      access: draft.access,
      timeoutMinutes: draft.timeoutMinutes,
      targets: draft.targets,
      inheritModels: !!draft.inheritModels,
      rotation: draft.rotation,
      switchAtPercent: draft.switchAtPercent,
    };
    try {
      if (draft.id === null) await specialistsApi.create(input);
      else await specialistsApi.update(draft.id, input);
      onSaved();
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  }

  const title = initial.id === null ? 'New subagent' : `Edit ${initial.name}`;
  return (
    <dialog
      ref={dialog}
      className="confirm-dialog specialists-dialog"
      aria-labelledby={`${ids}-title`}
      onClose={onClose}
    >
      <form onSubmit={save}>
        <div className="dialog-body">
          <h2 id={`${ids}-title`}>{title}</h2>
          <div className="field">
            <label htmlFor={`${ids}-name`}>Name</label>
            <input
              id={`${ids}-name`}
              className="input"
              required
              maxLength={SPECIALIST_NAME_MAX}
              value={draft.name}
              onChange={(e) => set({ name: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor={`${ids}-purpose`}>
              What is it for? Your bots read this to choose it.
            </label>
            <textarea
              id={`${ids}-purpose`}
              className="textarea"
              required
              rows={2}
              maxLength={SPECIALIST_PURPOSE_MAX}
              value={draft.purpose}
              onChange={(e) => set({ purpose: e.target.value })}
            />
          </div>
          <ModelFields
            kind="subagent"
            projectId={draft.projectId}
            plan={{ targets: draft.targets.map(toModel), switchAtPercent: draft.switchAtPercent }}
            following={!!draft.inheritModels}
            onChange={({ targets, switchAtPercent }, inheritModels) =>
              set({ targets: targets.map(fromModel), switchAtPercent, inheritModels })
            }
          />
          <details className="specialists-more">
            <summary>More options: instructions, access, time limit</summary>
            <div className="field">
              <label htmlFor={`${ids}-instructions`}>Instructions, added before each job</label>
              <textarea
                id={`${ids}-instructions`}
                className="textarea"
                rows={4}
                maxLength={SPECIALIST_INSTRUCTIONS_MAX}
                value={draft.instructions}
                onChange={(e) => set({ instructions: e.target.value })}
              />
            </div>
            <div className="specialists-fields">
              <div className="field">
                <label>Access</label>
                <Dropdown
                  label="Access"
                  value={draft.access}
                  options={[
                    { value: 'read', label: 'Read only' },
                    { value: 'edit', label: 'Edit files' },
                  ]}
                  onChange={(access) => set({ access })}
                />
              </div>
              <div className="field">
                <label>Order</label>
                <Dropdown
                  label="Order"
                  value={draft.rotation}
                  options={[
                    { value: 'in-order', label: 'In list order' },
                    {
                      value: 'spread',
                      label: 'Spread',
                      sub: 'Start with the one used longest ago',
                    },
                  ]}
                  onChange={(rotation) => set({ rotation })}
                />
              </div>
              {projectId !== null && (
                <div className="field">
                  <label>Available in</label>
                  <Dropdown
                    label="Available in"
                    value={draft.projectId ?? 0}
                    options={[
                      { value: projectId, label: 'This project' },
                      { value: 0, label: 'Every project' },
                    ]}
                    onChange={(value) => set({ projectId: value || null })}
                  />
                </div>
              )}
              <div className="field">
                <label htmlFor={`${ids}-timeout`}>Time limit (minutes)</label>
                <input
                  id={`${ids}-timeout`}
                  className="input"
                  type="number"
                  min={1}
                  max={240}
                  required
                  value={draft.timeoutMinutes || ''}
                  onChange={(e) => set({ timeoutMinutes: Math.trunc(Number(e.target.value)) })}
                />
              </div>
            </div>
          </details>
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
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
