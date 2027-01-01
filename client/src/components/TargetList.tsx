import type { ProviderAccounts } from '../../../shared/accounts';
import { OWN_LOGIN, type ModelTarget } from '../../../shared/team';
import { namedModels, type ToolModels } from '../../../shared/models';
import { ModelMenu } from '../team/ModelMenu';
import { Dropdown, type DropdownOption } from './Dropdown';
import { ArrowDownIcon, ArrowUpIcon, PROVIDER_LABELS, ProviderIcon, TrashIcon } from './icons';
import { readyMember } from './useAccounts';
import { loginText } from './loginLabel';
import { defaultModel, effortWords, modelLabel, useModels } from './useModels';
import './target-list.css';

/** Tools to choose from, each with its own mark. */
export const toolOptions = (ids: readonly string[]): DropdownOption<string>[] =>
  ids.map((id) => ({
    value: id,
    label: PROVIDER_LABELS[id] ?? id,
    icon: <ProviderIcon id={id} size={16} />,
  }));

/** The model of a tool, from the tool's own list. */
export function ModelDropdown({
  label,
  providerId,
  value,
  onChange,
}: {
  label: string;
  providerId: string;
  value: string | null;
  onChange: (model: string | null) => void;
}) {
  return (
    <Dropdown
      label={label}
      value={value ?? ''}
      placeholder="Choose a model"
      options={modelOptions(useModels(providerId), value, providerId)}
      searchPlaceholder="Search models…"
      onChange={(model) => onChange(model || null)}
    />
  );
}

export function modelOptions(
  list: ToolModels | null,
  value: string | null,
  providerId?: string,
): DropdownOption<string>[] {
  const models = namedModels(list?.models ?? []);
  const icon = providerId ? <ProviderIcon id={providerId} size={14} /> : undefined;
  return [
    ...(!models.length && !value
      ? [
          {
            value: '',
            label: !list || list.pending ? 'Loading models…' : 'No models available',
            title: list?.error ?? undefined,
            disabled: true,
            icon,
          },
        ]
      : []),
    ...models.map((m) => ({
      value: m.id,
      label: m.label,
      sub: m.description ?? undefined,
      title: m.id,
      icon,
    })),
    ...(value && value !== 'default' && !models.some((m) => m.id === value)
      ? [{ value, label: value, hint: models.length ? 'not in its list' : undefined, icon }]
      : []),
  ];
}

/** Effort levels of the chosen model. Empty when the tool has nothing to choose. */
export function effortsOf(list: ToolModels | null, target: ModelTarget): string[] {
  const model = target.model ? list?.models.find((m) => m.id === target.model) : defaultModel(list);
  const known = model?.efforts ?? [];
  const { reasoningEffort: now } = target;
  return now && !known.includes(now) ? [...known, now] : known;
}

/** "Claude Code · Haiku 5.5 · low effort · Work" */
export function targetText(t: ModelTarget, accounts: ProviderAccounts[] = []): string {
  const provider = accounts.find((p) => p.providerId === t.providerId);
  const poolCount = (provider?.accounts ?? []).filter(readyMember).length;
  const pinned = provider?.accounts.find(
    (a) => a.id === (t.accountId === OWN_LOGIN ? null : t.accountId),
  );
  const account =
    t.accountId === null
      ? provider?.pool && poolCount > 1
        ? 'pool'
        : null
      : pinned
        ? loginText(pinned)
        : `Account ${t.accountId || 1}`;
  return [
    PROVIDER_LABELS[t.providerId] ?? t.providerId,
    t.model && modelLabel(t.providerId, t.model, t.accountId),
    t.reasoningEffort && `${effortWords(t.reasoningEffort).toLowerCase()} effort`,
    account,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** When to leave a model for the next one in its list. 0: only at a limit. */
export const SWITCH_WHEN = [
  { value: 0, label: 'When a limit is reached' },
  ...[5, 10, 20, 30].map((n) => ({ value: n, label: `When ${n}% of a limit is left` })),
];

/** An ordered list of models: the first choice, then the backups that take over in turn. */
export function TargetList({
  targets,
  providers,
  accounts,
  shared = false,
  max,
  legend = 'Models, first choice first',
  hideLegend = false,
  onChange,
}: {
  targets: ModelTarget[];
  providers: readonly string[];
  accounts?: ProviderAccounts[];
  shared?: boolean;
  max: number;
  legend?: string;
  hideLegend?: boolean;
  onChange: (targets: ModelTarget[]) => void;
}) {
  const set = (index: number, patch: Partial<ModelTarget>) =>
    onChange(targets.map((t, i) => (i === index ? { ...t, ...patch } : t)));
  const swap = (from: number, to: number) => {
    const next = [...targets];
    [next[from], next[to]] = [next[to]!, next[from]!];
    onChange(next);
  };
  return (
    <fieldset className="target-list">
      <legend className={hideLegend ? 'sr-only' : 'target-legend'}>{legend}</legend>
      <div className="target-group">
        {targets.map((t, i) => {
          const place = i === 0 ? 'the first choice' : `backup ${i}`;
          const which = i === 0 ? '' : `, backup ${i}`;
          return (
            <div
              className={`target-row${i === 0 && targets.length > 1 ? ' is-primary' : ''}`}
              key={i}
            >
              {targets.length > 1 && (
                <div className="target-head">
                  <span className="target-rank">
                    <span className="target-step" aria-hidden="true">
                      {i + 1}
                    </span>
                    <span>{i === 0 ? 'First choice' : `Backup ${i}`}</span>
                  </span>
                  <div className="target-actions">
                    <button
                      type="button"
                      className="target-action"
                      aria-label={`Move ${place} up`}
                      title={`Move ${place} up`}
                      disabled={i === 0}
                      onClick={() => swap(i, i - 1)}
                    >
                      <ArrowUpIcon size={14} />
                    </button>
                    <button
                      type="button"
                      className="target-action"
                      aria-label={`Move ${place} down`}
                      title={`Move ${place} down`}
                      disabled={i === targets.length - 1}
                      onClick={() => swap(i, i + 1)}
                    >
                      <ArrowDownIcon size={14} />
                    </button>
                    <button
                      type="button"
                      className="target-action is-remove"
                      aria-label={`Remove ${place}`}
                      title={`Remove ${place}`}
                      disabled={targets.length === 1}
                      onClick={() => onChange(targets.filter((_, x) => x !== i))}
                    >
                      <TrashIcon size={14} />
                    </button>
                  </div>
                </div>
              )}
              <ModelMenu
                variant="field"
                name={place}
                ariaLabel={`Model${which}`}
                target={t}
                providers={providers}
                accounts={accounts}
                showAccounts={!shared}
                onChoose={(next) => set(i, next)}
              />
            </div>
          );
        })}
        {/* The same tool twice is fine: another model, or another login. */}
        {max > 1 && (
          <ModelMenu
            variant="add"
            name="a backup"
            ariaLabel="Add a backup"
            disabled={targets.length >= max}
            target={{
              providerId:
                providers.find((id) => !targets.some((t) => t.providerId === id)) ??
                targets.at(-1)!.providerId,
              model: null,
              reasoningEffort: null,
              accountId: null,
            }}
            providers={providers}
            accounts={accounts}
            showAccounts={!shared}
            onChoose={(next) => onChange([...targets, next])}
          />
        )}
      </div>
    </fieldset>
  );
}
