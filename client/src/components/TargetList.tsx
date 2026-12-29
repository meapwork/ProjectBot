import type { ProviderAccounts } from '../../../shared/accounts';
import { OWN_LOGIN, type ModelTarget } from '../../../shared/team';
import type { ToolModels } from '../../../shared/models';
import { Dropdown, type DropdownOption } from './Dropdown';
import { PROVIDER_LABELS, ProviderIcon } from './icons';
import { loginFrom, loginOptions, loginValue, OWN_LABEL } from './useAccounts';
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
      options={modelOptions(useModels(providerId), value)}
      searchPlaceholder="Search models…"
      onChange={(model) => onChange(model || null)}
    />
  );
}

export function modelOptions(
  list: ToolModels | null,
  value: string | null,
): DropdownOption<string>[] {
  const models = list?.models.filter((m) => m.id !== 'default') ?? [];
  const usual = defaultModel(list);
  return [
    {
      value: '',
      label: usual ? `Default (${usual.label})` : 'Default model',
      sub: list?.error && !models.length ? `No list: ${list.error}` : undefined,
    },
    ...models.map((m) => ({
      value: m.id,
      label: m.label,
      sub: m.description ?? undefined,
      title: m.id,
    })),
    ...(value && !models.some((m) => m.id === value)
      ? [{ value, label: value, hint: models.length ? 'not in its list' : undefined }]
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

function EffortDropdown({
  label,
  target,
  onChange,
}: {
  label: string;
  target: ModelTarget;
  onChange: (effort: string | null) => void;
}) {
  const efforts = effortsOf(useModels(target.providerId), target);
  if (!efforts.length) return null;
  return (
    <Dropdown
      label={label}
      value={target.reasoningEffort ?? ''}
      searchable={false}
      options={[
        { value: '', label: 'Default effort' },
        ...efforts.map((value) => ({ value, label: `${effortWords(value)} effort` })),
      ]}
      onChange={(value) => onChange(value || null)}
    />
  );
}

/** "Claude Code · Haiku 5.5 · low effort · Work" */
export function targetText(t: ModelTarget, accounts: ProviderAccounts[] = []): string {
  const account =
    t.accountId === null
      ? null
      : t.accountId === OWN_LOGIN
        ? OWN_LABEL.toLowerCase()
        : (accounts
            .find((p) => p.providerId === t.providerId)
            ?.accounts.find((a) => a.id === t.accountId)?.label ?? `account ${t.accountId}`);
  return [
    PROVIDER_LABELS[t.providerId] ?? t.providerId,
    t.model && modelLabel(t.providerId, t.model),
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
  max,
  legend = 'Models, first choice first',
  onChange,
}: {
  targets: ModelTarget[];
  providers: readonly string[];
  accounts: ProviderAccounts[];
  max: number;
  legend?: string;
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
      <legend>{legend}</legend>
      {targets.map((t, i) => {
        const place = i === 0 ? 'the first choice' : `backup ${i}`;
        const which = i === 0 ? '' : `, backup ${i}`;
        const logins = loginOptions(accounts, t.providerId, t.accountId);
        return (
          <div className="target-row" key={i}>
            {targets.length > 1 && (
              <span className="target-rank">{i === 0 ? 'First choice' : `Backup ${i}`}</span>
            )}
            <div className="target-fields">
              <Dropdown
                label={`AI tool${which}`}
                value={t.providerId}
                options={toolOptions(providers)}
                // Another CLI has its own models, efforts and accounts.
                onChange={(providerId) =>
                  set(i, { providerId, model: null, reasoningEffort: null, accountId: null })
                }
              />
              <ModelDropdown
                label={`Model${which}`}
                providerId={t.providerId}
                value={t.model}
                // Another model has its own effort levels.
                onChange={(model) => set(i, { model, reasoningEffort: null })}
              />
              <EffortDropdown
                label={`Effort${which}`}
                target={t}
                onChange={(reasoningEffort) => set(i, { reasoningEffort })}
              />
              {logins && (
                <Dropdown
                  label={`Login${which}`}
                  value={loginValue(t.accountId)}
                  options={logins}
                  onChange={(value) => set(i, { accountId: loginFrom(value) })}
                />
              )}
            </div>
            {targets.length > 1 && (
              <div className="target-actions">
                <button
                  type="button"
                  className="btn btn-sm"
                  aria-label={`Move ${place} up`}
                  disabled={i === 0}
                  onClick={() => swap(i, i - 1)}
                >
                  Up
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  aria-label={`Move ${place} down`}
                  disabled={i === targets.length - 1}
                  onClick={() => swap(i, i + 1)}
                >
                  Down
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  aria-label={`Remove ${place}`}
                  disabled={targets.length === 1}
                  onClick={() => onChange(targets.filter((_, x) => x !== i))}
                >
                  Remove
                </button>
              </div>
            )}
          </div>
        );
      })}
      {/* The same tool twice is fine: another model, or another login. */}
      {max > 1 && (
        <button
          type="button"
          className="btn btn-sm"
          disabled={targets.length >= max}
          onClick={() =>
            onChange([
              ...targets,
              {
                // The next tool in the owner's order that is not in the list yet.
                providerId:
                  providers.find((id) => !targets.some((t) => t.providerId === id)) ??
                  targets.at(-1)!.providerId,
                model: null,
                reasoningEffort: null,
                accountId: null,
              },
            ])
          }
        >
          Add a backup
        </button>
      )}
    </fieldset>
  );
}
