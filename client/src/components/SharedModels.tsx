import { useEffect, useId, useRef, useState } from 'react';
import {
  repeatedModel,
  type ModelKind,
  type ModelPlan,
  type ProjectDefaultsView,
  type TeamDefaultsView,
} from '../../../shared/team';
import { displayForTarget } from '../team/modelGroups';
import { ConfirmDelete } from './ConfirmDelete';
import {
  ChevronRightIcon,
  LinkIcon,
  PROVIDER_LABELS,
  ProviderIcon,
  RobotIcon,
  SubagentIcon,
} from './icons';
import { planFor, PlanFields, samePlan } from './ModelFields';
import { effortWords, useModels } from './useModels';
import './shared-models.css';

type Save = (kind: ModelKind, plan: ModelPlan | null, applyToAll?: boolean) => Promise<void>;

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function customChoices(view: TeamDefaultsView) {
  const projects = view.projects.filter((p) => p.bot || p.subagent).length;
  return [
    view.subagent && 'the shared subagent list',
    projects && count(projects, 'project'),
    view.customBots && count(view.customBots, 'bot'),
    view.customSubagents && count(view.customSubagents, 'subagent'),
  ]
    .filter(Boolean)
    .join(', ');
}

/** Settings, project rules and the subagent list all edit the same ordered choices. */
export function SharedModels({
  view,
  project,
  onSave,
  subagentsOnly = false,
  draft = false,
  replace,
}: {
  view: ProjectDefaultsView;
  project: string | null;
  onSave: Save;
  subagentsOnly?: boolean;
  draft?: boolean;
  /** Only the shared bot list in Settings can replace existing custom choices. */
  replace?: string;
}) {
  const [editing, setEditing] = useState<ModelKind | null>(null);
  const choices = subagentsOnly ? (['subagent'] as const) : (['bot', 'subagent'] as const);
  return (
    <div className="shared-models">
      {choices.map((kind) => {
        const plan = planFor(view, kind);
        if (!plan) return null;
        const bots = kind === 'bot';
        const source = !project && bots ? null : !bots && (!project || view.bot) ? 'bot' : 'shared';
        const label = bots ? 'Bots' : 'Subagents';
        const custom = !!view[kind];
        return (
          <div className="model-choice" key={kind}>
            <button
              type="button"
              className="model-summary"
              aria-haspopup="dialog"
              onClick={() => setEditing(kind)}
            >
              <span className="model-summary-kind">
                <b>{subagentsOnly ? 'Subagent models' : label}</b>
                {source && (
                  <span className="model-source-tag">
                    {custom ? (
                      'Custom'
                    ) : (
                      <>
                        <LinkIcon size={12} />
                        {source === 'bot' ? 'Same as bots' : 'Inherited'}
                      </>
                    )}
                  </span>
                )}
              </span>
              <ModelSummary plan={plan} />
              <ChevronRightIcon size={16} />
            </button>
            {editing === kind && (
              <PlanDialog
                title={`${label} in ${project ?? 'all projects'}`}
                kind={kind}
                plan={plan}
                restore={custom && source ? `Use ${source} models` : null}
                inherited={!custom && !!source}
                draft={draft}
                replace={bots ? replace : undefined}
                onSave={onSave}
                onClose={() => setEditing(null)}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

function ModelSummary({ plan }: { plan: ModelPlan }) {
  const first = plan.targets[0]!;
  const models = useModels(first.providerId);
  const shown = displayForTarget(models?.models ?? null, first.model, first.reasoningEffort);
  const name = shown.label ?? PROVIDER_LABELS[first.providerId] ?? first.providerId;
  const backups = plan.targets.length - 1;
  return (
    <span className="model-summary-plan">
      <span className="model-summary-name">
        <ProviderIcon id={first.providerId} size={16} />
        <span className="truncate">{name}</span>
      </span>
      <span className="model-summary-detail">
        {shown.effort && `${effortWords(shown.effort)} · `}
        {backups ? count(backups, 'backup') : 'No backups'}
        {backups > 0 && plan.switchAtPercent && ` · Switch at ${plan.switchAtPercent}%`}
      </span>
    </span>
  );
}

function PlanDialog({
  title,
  kind,
  plan,
  restore,
  inherited,
  draft,
  replace,
  onSave,
  onClose,
}: {
  title: string;
  kind: ModelKind;
  plan: ModelPlan;
  restore: string | null;
  inherited: boolean;
  draft: boolean;
  replace?: string;
  onSave: Save;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const [next, setNext] = useState(plan);
  const [all, setAll] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const repeated = repeatedModel(next.targets);
  const Icon = kind === 'bot' ? RobotIcon : SubagentIcon;
  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal();
  }, []);
  async function save(value: ModelPlan | null) {
    setSaving(true);
    try {
      await onSave(kind, value);
      ref.current?.close();
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  }
  return (
    <dialog
      ref={ref}
      className="confirm-dialog team-dialog plan-dialog"
      aria-labelledby={heading}
      onClose={(event) => {
        event.stopPropagation();
        onClose();
      }}
    >
      <div className="dialog-body">
        <h2 id={heading}>
          <Icon size={16} className="team-head-icon" />
          {title}
        </h2>
        <p>
          {all
            ? 'Everyone will follow this list from the next message or job.'
            : inherited
              ? `Editing this list gives these ${kind === 'bot' ? 'bots' : 'subagents'} their own models and backups.`
              : 'Changes apply to the next message or job. Custom choices stay in place.'}
        </p>
        {replace && (
          <label className="plan-all">
            <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
            <span>
              <b>Use for all bots and subagents</b>
              <span>Replace custom choices for {replace}.</span>
            </span>
          </label>
        )}
        <PlanFields
          shared
          plan={next}
          onChange={(value) => {
            setNext(value);
            setError('');
          }}
        />
        {(error || repeated) && (
          <div className="error-banner" role="alert">
            {repeated ? 'Choose a different backup model or effort.' : error}
          </div>
        )}
      </div>
      <div className="dialog-footer">
        {restore && (
          <button type="button" className="btn" disabled={saving} onClick={() => void save(null)}>
            <LinkIcon size={14} />
            {restore}
          </button>
        )}
        <div className="actions">
          <button
            type="button"
            className="btn"
            disabled={saving}
            onClick={() => ref.current?.close()}
          >
            Cancel
          </button>
          {all ? (
            <ConfirmDelete
              label="Apply to all"
              text="Apply to all"
              icon={null}
              tone="primary"
              heading="Use these models for everyone?"
              message={`This replaces custom models, backups and pinned logins for ${replace}. All projects, bots and subagents will follow this list. Running work and thread choices stay in place.`}
              disabled={repeated}
              confirmLabel="Apply to all"
              onConfirm={async () => {
                await onSave(kind, next, true);
                ref.current?.close();
              }}
            />
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              disabled={saving || repeated || (inherited && samePlan(next, plan))}
              onClick={() => void save(next)}
            >
              {draft ? 'Done' : 'Save'}
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
}
