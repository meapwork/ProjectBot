import { useEffect, useEffectEvent, useState } from 'react';
import {
  MAX_BACKUPS,
  sameTargets,
  TEAM_PROVIDERS,
  type ModelPlan,
  type ModelKind,
  type ProjectDefaultsView,
} from '../../../shared/team';
import { teamApi } from '../team/teamApi';
import { Dropdown } from './Dropdown';
import { LinkIcon } from './icons';
import { SWITCH_WHEN, TargetList } from './TargetList';

export function planFor(view: ProjectDefaultsView, kind: ModelKind): ModelPlan | null {
  const plan = kind === 'bot' ? view.botPlan : view.subagentPlan;
  const first = kind === 'bot' ? view.effectiveBot : view.effectiveSubagent;
  return plan ?? (first ? { targets: [first], switchAtPercent: null } : null);
}

export const samePlan = (a: ModelPlan, b: ModelPlan) =>
  a.switchAtPercent === b.switchAtPercent && sameTargets(a.targets, b.targets);

function SwitchPoint({
  value,
  onChange,
}: {
  value: number | null;
  onChange: (value: number | null) => void;
}) {
  const options =
    value && !SWITCH_WHEN.some((item) => item.value === value)
      ? [...SWITCH_WHEN, { value, label: `When ${value}% of a limit is left` }]
      : SWITCH_WHEN;
  return (
    <div className="field model-switch">
      <label>Use a backup</label>
      <Dropdown
        label="Use a backup"
        value={value ?? 0}
        options={options}
        onChange={(v) => onChange(v || null)}
      />
    </div>
  );
}

export function PlanFields({
  plan,
  shared = false,
  onChange,
}: {
  plan: ModelPlan;
  shared?: boolean;
  onChange: (next: ModelPlan) => void;
}) {
  return (
    <div className="model-fields">
      <TargetList
        legend="Model and backups"
        hideLegend
        targets={plan.targets}
        providers={TEAM_PROVIDERS}
        shared={shared}
        max={1 + MAX_BACKUPS}
        onChange={(targets) =>
          onChange({ targets, switchAtPercent: targets.length > 1 ? plan.switchAtPercent : null })
        }
      />
      {plan.targets.length > 1 && (
        <SwitchPoint
          value={plan.switchAtPercent}
          onChange={(switchAtPercent) => onChange({ targets: plan.targets, switchAtPercent })}
        />
      )}
    </div>
  );
}

/** A local edit takes ownership of the whole list. Rejoining loads the latest shared choices. */
export function ModelFields({
  kind,
  projectId,
  plan,
  following,
  onChange,
}: {
  kind: ModelKind;
  projectId: number | null;
  plan: ModelPlan;
  following: boolean;
  onChange: (next: ModelPlan, following: boolean) => void;
}) {
  const [loaded, setLoaded] = useState<{ projectId: number | null; error?: string }>();
  const [retry, setRetry] = useState(0);
  const received = useEffectEvent((view: ProjectDefaultsView) => {
    const next = planFor(view, kind);
    if (next && following) {
      onChange(next, true);
      setLoaded({ projectId });
    } else setLoaded({ projectId, error: 'Install an AI tool in Settings to use shared models.' });
  });
  useEffect(() => {
    if (!following) return;
    let active = true;
    const request = projectId === null ? teamApi.defaults() : teamApi.projectDefaults(projectId);
    request.then(
      (view) => {
        if (active) received(view);
      },
      (error: Error) => {
        if (active) setLoaded({ projectId, error: error.message });
      },
    );
    return () => {
      active = false;
    };
  }, [projectId, kind, following, retry]);
  const scope = projectId === null ? 'shared' : 'project';
  // Never let an edit use the initial placeholder or the previous project's list.
  if (following && loaded?.projectId !== projectId)
    return (
      <span className="muted" role="status">
        Loading {scope} models…
      </span>
    );
  if (following && loaded?.error)
    return (
      <div className="error-banner" role="alert">
        {loaded.error}{' '}
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            setLoaded(undefined);
            setRetry((n) => n + 1);
          }}
        >
          Try again
        </button>
      </div>
    );
  return (
    <div className="model-fields">
      <div className="model-source">
        <b>Runs on</b>
        {following ? (
          <span className="muted">
            <LinkIcon size={13} /> Using {scope} models
          </span>
        ) : (
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setLoaded(undefined);
              onChange(plan, true);
            }}
          >
            Use {scope} models
          </button>
        )}
      </div>
      <PlanFields
        plan={plan}
        onChange={(next) => {
          if (!samePlan(plan, next)) onChange(next, false);
        }}
      />
    </div>
  );
}
