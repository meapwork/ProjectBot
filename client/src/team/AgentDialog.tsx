import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { ProviderAccounts } from '../../../shared/accounts';
import {
  type BotDraft,
  MAX_BACKUPS,
  TEAM_PROVIDERS,
  type TeamAgent,
  type TeamAgentInput,
  type TeamThread,
} from '../../../shared/team';
import { BOT_LISTINGS } from '../../../shared/marketplace';
import { accountsApi } from '../components/accountsApi';
import { Dropdown } from '../components/Dropdown';
import { RobotIcon } from '../components/icons';
import { TargetList, SWITCH_WHEN } from '../components/TargetList';
import { OwnRules } from './BotRules';
import { teamApi } from './teamApi';
import { useProjectNames } from './useProjectNames';

/** `does` is for the owner; the agent reads its instructions. */
export const STARTERS = [
  ['Atlas', 'plans the work and keeps you posted'],
  ['Forge', 'writes the code'],
  ['Iris', 'checks it before it is called done'],
].map(([name, does]) => {
  const { title, instructions } = BOT_LISTINGS.find((b) => b.name === name)!;
  return { name: name!, does: does!, title, instructions };
});

export const blank: TeamAgentInput = {
  name: '',
  title: '',
  instructions: '',
  targets: [{ providerId: 'claude', model: null, reasoningEffort: null, accountId: null }],
  switchAtPercent: null,
  rules: null,
};

/** Creates or edits an agent. */
export function AgentDialog({
  projectId: startIn,
  chooseProject,
  agent,
  initial,
  readsOnly = false,
  suggestedBy,
  team,
  onClose,
  onSaved,
}: {
  projectId: number;
  /** Shows which project a new bot is for, and lets the owner change it. */
  chooseProject?: boolean;
  agent: TeamAgent | null;
  /** What a new bot starts with, for the owner to change. */
  initial?: Partial<TeamAgentInput>;
  /** A new bot that begins with the rules of its project, except that it changes no files. */
  readsOnly?: boolean;
  /** The bot that suggested this form. */
  suggestedBy?: string;
  /** The bots known here, to choose whom this one may talk to. */
  team: TeamAgent[];
  onClose: () => void;
  onSaved: (agent: TeamAgent) => void;
}) {
  const [draft, setDraft] = useState<TeamAgentInput>(() =>
    agent
      ? {
          name: initial?.name ?? agent.name,
          title: initial?.title ?? agent.title,
          instructions: initial?.instructions ?? agent.instructions,
          targets: agent.targets,
          switchAtPercent: agent.switchAtPercent,
          rules: agent.rules,
        }
      : { ...blank, ...initial },
  );
  const [projectId, setProjectId] = useState(startIn);
  const projects = useProjectNames(!!chooseProject);
  const [accounts, setAccounts] = useState<ProviderAccounts[]>([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const ids = useId();
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
    // Without the account list every model uses this computer's own login.
    accountsApi.list().then(setAccounts, () => undefined);
  }, []);
  const chosen = !!agent || !!initial?.targets;
  useEffect(() => {
    if (chosen) return;
    // It takes the place of the first guess only, never of what the owner picked meanwhile.
    teamApi.newBotModel().then(
      (t) => t && setDraft((d) => (d.targets === blank.targets ? { ...d, targets: [t] } : d)),
      () => undefined,
    );
  }, [chosen]);
  const set = (patch: Partial<TeamAgentInput>) => setDraft((d) => ({ ...d, ...patch }));
  /** The project whose rules it has now. Without them it would get more rights than the listing says. */
  const [ruledBy, setRuledBy] = useState<number | null>(null);
  const waits = readsOnly && ruledBy !== projectId;
  useEffect(() => {
    if (!readsOnly) return;
    let active = true;
    teamApi.rules(projectId).then(
      (rules) => {
        if (!active) return;
        setDraft((d) => ({ ...d, rules: { ...rules, work: 'read' } }));
        setRuledBy(projectId);
      },
      (e: Error) => active && setError(e.message),
    );
    return () => {
      active = false;
    };
  }, [readsOnly, projectId]);

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      onSaved(
        agent
          ? await teamApi.updateAgent(agent.id, draft)
          : await teamApi.createAgent(projectId, draft),
      );
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="confirm-dialog team-dialog"
      aria-labelledby={`${ids}-title`}
      onClose={onClose}
    >
      <form onSubmit={save}>
        <div className="dialog-body">
          <h2 id={`${ids}-title`}>
            <RobotIcon size={16} className="team-head-icon" />
            <span>{agent ? `Edit ${agent.name}` : 'New bot'}</span>
          </h2>
          {suggestedBy && (
            <div className="team-notice is-inline">
              {agent
                ? `${suggestedBy} suggested these changes to itself. Nothing changes until you press Save, and its permissions stay as shown below.`
                : `${suggestedBy} suggested this bot. Read its instructions and permissions before you create it.`}
            </div>
          )}
          {projects && projects.length > 1 && (
            <div className="field">
              <label>Project</label>
              <Dropdown
                label="Project"
                value={projectId}
                options={projects.map((p) => ({ value: p.id, label: p.name }))}
                onChange={(id) => {
                  setProjectId(id);
                  // Rules name bots of the project they were made in.
                  set({ rules: null });
                }}
              />
            </div>
          )}
          <div className="field">
            <label htmlFor={`${ids}-name`}>Name</label>
            <input
              id={`${ids}-name`}
              className="input"
              required
              maxLength={40}
              placeholder="Forge"
              value={draft.name}
              onChange={(e) => set({ name: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor={`${ids}-about`}>What should it do?</label>
            <textarea
              id={`${ids}-about`}
              className="textarea"
              rows={4}
              maxLength={8000}
              placeholder="Build the features I ask for, and test them before saying they are done."
              value={draft.instructions}
              onChange={(e) => set({ instructions: e.target.value })}
            />
          </div>
          <TargetList
            legend="Runs on"
            targets={draft.targets}
            providers={TEAM_PROVIDERS}
            accounts={accounts}
            max={1 + MAX_BACKUPS}
            onChange={(targets) => set({ targets })}
          />
          <details className="team-more">
            <summary>More options: role, when to use a backup</summary>
            <div className="field">
              <label htmlFor={`${ids}-role`}>Role, shown next to its name</label>
              <input
                id={`${ids}-role`}
                className="input"
                maxLength={40}
                placeholder="Reviewer"
                value={draft.title}
                onChange={(e) => set({ title: e.target.value })}
              />
            </div>
            <div className="field">
              <label>Use a backup</label>
              <Dropdown
                label="Use a backup"
                value={draft.switchAtPercent ?? 0}
                options={SWITCH_WHEN}
                onChange={(value) => set({ switchAtPercent: value || null })}
              />
            </div>
          </details>
          <OwnRules
            projectId={projectId}
            others={team.filter((a) => a.projectId === projectId && a.id !== agent?.id)}
            rules={draft.rules}
            onChange={(rules) => set({ rules })}
          />
          {agent && (
            <p>Changes start with your next message. Work in progress is not interrupted.</p>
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
          <button type="submit" className="btn btn-primary" disabled={saving || waits}>
            {agent ? 'Save' : 'Create bot'}
          </button>
        </div>
      </form>
    </dialog>
  );
}

/** A new bot or self-change suggested by a bot, waiting to be reviewed in the ordinary form. */
export function BotDraftCard({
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
  const [draft, setDraft] = useState<BotDraft | null>(null);
  const summary = thread.botDraft ?? (draft ? { kind: draft.kind, name: draft.name } : null);
  if (!summary) return null;
  const drop = () => act(() => teamApi.dropBotDraft(thread.id));
  return (
    <div className="skill-draft">
      <span>
        {summary.kind === 'new' ? (
          <>
            {agent.name} suggested a new bot: <strong>{summary.name}</strong>
          </>
        ) : (
          `${agent.name} suggested changes to itself`
        )}
      </span>
      <button
        type="button"
        className="btn btn-sm btn-primary"
        onClick={() => void act(async () => setDraft(await teamApi.botDraft(thread.id)))}
      >
        Review
      </button>
      <button type="button" className="btn btn-sm" onClick={() => void drop()}>
        Dismiss
      </button>
      {draft && (
        <AgentDialog
          projectId={agent.projectId}
          agent={draft.kind === 'edit' ? agent : null}
          initial={{ name: draft.name, title: draft.title, instructions: draft.instructions }}
          readsOnly={draft.kind === 'new' && draft.readsOnly}
          suggestedBy={agent.name}
          team={agents}
          onClose={() => setDraft(null)}
          onSaved={() => void drop()}
        />
      )}
    </div>
  );
}
