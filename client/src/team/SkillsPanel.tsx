import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { Link } from 'react-router';
import {
  type Skill,
  SKILL_NAME_MAX,
  SKILL_STEPS_MAX,
  SKILL_WHEN_MAX,
  type SkillDraft,
  type SkillInput,
} from '../../../shared/skills';
import type { TeamAgent, TeamThread } from '../../../shared/team';
import { ConfirmDelete } from '../components/ConfirmDelete';
import { PlusIcon, SkillIcon } from '../components/icons';
import { CopyDialog } from './CopyDialog';
import { teamApi } from './teamApi';
import { useProjectNames } from './useProjectNames';
import { WhoMayUse, whoWords } from './VaultPanel';

/** Ways of working the owner wrote once, for the bots of a project. */
export function SkillsPanel({
  projectId,
  agents,
  back,
}: {
  projectId: number;
  agents: TeamAgent[];
  /** The way back to the list on a phone. */
  back?: ReactNode;
}) {
  const [skills, setSkills] = useState<Skill[] | null>(null);
  const [editing, setEditing] = useState<Skill | 'new' | null>(null);
  const [copying, setCopying] = useState<Skill | null>(null);
  const others = useProjectNames(true)?.filter((p) => p.id !== projectId) ?? [];
  const [error, setError] = useState('');
  const load = useCallback(
    () => teamApi.skills(projectId).then(setSkills, (e: Error) => setError(e.message)),
    [projectId],
  );
  useEffect(() => void load(), [load]);
  return (
    <div className="vault is-single">
      <section className="panel" aria-label="Skills">
        <div className="panel-header">
          {back}
          <SkillIcon size={16} className="team-head-icon" />
          <h1>Skills</h1>
          <span className="skills-add">
            <Link className="btn btn-sm" to="/marketplace?tab=skills">
              Ready-made
            </Link>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => setEditing('new')}
            >
              <PlusIcon size={14} /> Write one
            </button>
          </span>
        </div>
        <p className="muted">
          How you want one kind of work done, such as a release or a review. A bot reads the steps
          when the work comes up. To choose one yourself, begin a message with /.
        </p>
        {error && (
          <div className="error-banner" role="alert">
            {error}
          </div>
        )}
        {skills?.length === 0 && (
          <div className="team-empty-card">
            <SkillIcon size={24} />
            <p>No skills yet. Skills teach your bots how to handle tasks you repeat.</p>
            <div className="team-empty-actions">
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => setEditing('new')}
              >
                <PlusIcon size={14} /> Write one
              </button>
              <Link className="btn btn-sm" to="/marketplace?tab=skills">
                Browse ready-made
              </Link>
            </div>
          </div>
        )}
        <ul className="routines sign-ins">
          {skills?.map((s) => (
            <li key={s.id}>
              <div className="routine-words">
                <strong>{s.name}</strong>
                <span>{s.when}</span>
                <span>{whoWords(s.usedBy, agents)}</span>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                aria-label={`Edit ${s.name}`}
                onClick={() => setEditing(s)}
              >
                Edit
              </button>
              {others.length > 0 && (
                <button
                  type="button"
                  className="btn btn-sm"
                  aria-label={`Copy ${s.name} to another project`}
                  onClick={() => setCopying(s)}
                >
                  Copy
                </button>
              )}
              <ConfirmDelete
                label={`Delete ${s.name}`}
                heading={`Delete ${s.name}?`}
                message="Bots can no longer read its steps. A bot that read them before may still know them."
                onConfirm={async () => {
                  await teamApi.deleteSkill(projectId, s.id);
                  await load();
                }}
              />
            </li>
          ))}
        </ul>
      </section>
      {copying && (
        <CopyDialog
          name={copying.name}
          projectId={projectId}
          note="Every bot there may use it. Later changes here do not reach the copy."
          copy={async (picked) => {
            const { copied, kept, full } = await teamApi.copySkill(projectId, copying.id, picked);
            return [
              copied.length && `Copied to ${copied.join(', ')}.`,
              kept.length &&
                `Left as it was, with a skill of that name already: ${kept.join(', ')}.`,
              full.length && `No room for another skill: ${full.join(', ')}.`,
            ];
          }}
          onClose={() => setCopying(null)}
        />
      )}
      {editing && (
        <SkillDialog
          projectId={projectId}
          agents={agents}
          skill={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={load}
        />
      )}
    </div>
  );
}

export function SkillDialog({
  projectId,
  projectIds,
  agents,
  skill,
  from,
  writtenBy,
  onClose,
  onSaved,
}: {
  projectId: number;
  /** When adding across multiple projects from Marketplace (All projects). */
  projectIds?: number[];
  agents: TeamAgent[];
  skill: Skill | null;
  /** What a new one starts with, for the owner to change. */
  from?: SkillDraft;
  /** The bot that wrote it. */
  writtenBy?: string;
  onClose: () => void;
  onSaved: () => Promise<unknown>;
}) {
  const targets = !skill && projectIds && projectIds.length > 1 ? projectIds : null;
  const [draft, setDraft] = useState<SkillInput>(
    skill
      ? { name: skill.name, when: skill.when, steps: skill.steps, usedBy: skill.usedBy }
      : { name: '', when: '', steps: '', ...from, usedBy: 'all' },
  );
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  const set = (patch: Partial<SkillInput>) => setDraft((d) => ({ ...d, ...patch }));
  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (targets) {
        const shared: SkillInput = { ...draft, usedBy: 'all' };
        for (const pid of targets)
          await teamApi.saveSkill(pid, null, shared).catch((err: Error) => {
            if (!err.message.includes('already')) throw err;
          });
      } else await teamApi.saveSkill(projectId, skill?.id ?? null, draft);
      await onSaved();
      dialog.current?.close();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="confirm-dialog team-dialog"
      aria-labelledby={`${id}-heading`}
      onClose={onClose}
    >
      <form onSubmit={save} autoComplete="off">
        <div className="dialog-body">
          <h2 id={`${id}-heading`}>{skill ? `Edit ${skill.name}` : 'New skill'}</h2>
          {writtenBy && (
            <div className="team-notice is-inline">
              {writtenBy} wrote this. Once you add it, bots follow it as your words, so read it and
              change what you like.
            </div>
          )}
          <div className="field">
            <label htmlFor={`${id}-name`}>Name</label>
            <input
              id={`${id}-name`}
              className="input"
              required
              maxLength={SKILL_NAME_MAX}
              placeholder="Release"
              value={draft.name}
              onChange={(e) => set({ name: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor={`${id}-when`}>When to use it</label>
            <input
              id={`${id}-when`}
              className="input"
              required
              maxLength={SKILL_WHEN_MAX}
              placeholder="When I ask for a new version"
              value={draft.when}
              onChange={(e) => set({ when: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor={`${id}-steps`}>What to do</label>
            <textarea
              id={`${id}-steps`}
              className="textarea"
              required
              rows={10}
              maxLength={SKILL_STEPS_MAX}
              placeholder="1. Run the tests. If one fails, stop and tell me."
              value={draft.steps}
              onChange={(e) => set({ steps: e.target.value })}
            />
          </div>
          {targets ? (
            <p className="muted">Added for all bots across {targets.length} projects.</p>
          ) : (
            <WhoMayUse
              agents={agents}
              usedBy={draft.usedBy}
              onChange={(usedBy) => set({ usedBy })}
            />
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
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {skill ? 'Save' : 'Add the skill'}
          </button>
        </div>
      </form>
    </dialog>
  );
}

/** A skill that a bot wrote at the owner's request, waiting to be read. */
export function SkillDraftCard({
  thread,
  agent,
  agents,
  act,
}: {
  thread: TeamThread;
  agent: TeamAgent;
  agents: TeamAgent[];
  act: (action: () => Promise<unknown>) => Promise<void>;
}) {
  const [draft, setDraft] = useState<SkillDraft | null>(null);
  if (!thread.draft && !draft) return null;
  const drop = () => act(() => teamApi.dropSkillDraft(thread.id));
  return (
    <div className="skill-draft">
      <span>
        {agent.name} wrote a skill: <strong>{thread.draft ?? draft?.name}</strong>
      </span>
      <button
        type="button"
        className="btn btn-sm btn-primary"
        onClick={() => void act(async () => setDraft(await teamApi.skillDraft(thread.id)))}
      >
        Read it
      </button>
      <button type="button" className="btn btn-sm" onClick={() => void drop()}>
        Dismiss
      </button>
      {draft && (
        <SkillDialog
          projectId={agent.projectId}
          agents={agents}
          skill={null}
          from={draft}
          writtenBy={agent.name}
          onClose={() => setDraft(null)}
          onSaved={drop}
        />
      )}
    </div>
  );
}
