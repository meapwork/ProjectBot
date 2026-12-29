import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { TEAM_PROVIDERS, type ModelTarget } from '../../../shared/team';
import { api } from '../api';
import { ChevronDownIcon, PROVIDER_LABELS, ProviderIcon, SettingsIcon } from '../components/icons';
import { Dropdown } from '../components/Dropdown';
import { effortsOf, modelOptions } from '../components/TargetList';
import { loginFrom, loginValue, loginOptions, useAccounts } from '../components/useAccounts';
import { effortWords, modelLabel, useModels } from '../components/useModels';

/** The bot's model, in the chat's header: which one it is, and a list to choose another. */
export function ModelMenu({
  name,
  target,
  only,
  onChoose,
  onMore,
}: {
  name: string;
  target: ModelTarget;
  /** In a side thread: whether the choice is for this thread alone. */
  only?: { on: boolean; set: (on: boolean) => Promise<void> };
  onChoose: (target: ModelTarget) => Promise<void>;
  /** Backups are in the bot's form. Without it there is no bot yet, and no login to choose. */
  onMore?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useModels(target.providerId); // Its names, for the button.
  const close = (focus: boolean) => {
    setOpen(false);
    if (focus) button.current?.focus();
  };
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  const tool = PROVIDER_LABELS[target.providerId] ?? target.providerId;
  const model = modelLabel(target.providerId, target.model);
  const effort = target.reasoningEffort && effortWords(target.reasoningEffort);
  const logins = loginOptions(useAccounts(), target.providerId, target.accountId);
  const login = logins?.find((l) => l.value === loginValue(target.accountId))?.label;
  return (
    <div
      className="model-menu"
      ref={root}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open) return;
        e.stopPropagation();
        close(true);
      }}
    >
      <button
        ref={button}
        type="button"
        className="model-button"
        aria-label={`Model: ${[tool, model, effort, login].filter(Boolean).join(', ')}`}
        title={`${tool}. Choose another model for ${only?.on ? 'this thread' : name}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <ProviderIcon id={target.providerId} size={16} />
        <span className="model-name truncate">{model ?? tool}</span>
        {effort && <span className="model-effort">{effort}</span>}
        {target.accountId !== null && login && (
          <span className="model-login truncate">{login}</span>
        )}
        <ChevronDownIcon size={12} />
      </button>
      {open && (
        <Panel
          name={name}
          target={target}
          only={only}
          onChoose={async (next, done) => {
            await onChoose(next);
            if (done) close(true);
          }}
          onMore={
            onMore &&
            (() => {
              close(false);
              onMore();
            })
          }
        />
      )}
    </div>
  );
}

function Panel({
  name,
  target,
  only,
  onChoose,
  onMore,
}: {
  name: string;
  target: ModelTarget;
  only?: { on: boolean; set: (on: boolean) => Promise<void> };
  onChoose: (target: ModelTarget, done: boolean) => Promise<void>;
  onMore?: () => void;
}) {
  // Looking at another tool changes nothing until one of its models is picked.
  const [tool, setTool] = useState(target.providerId);
  const [query, setQuery] = useState('');
  const [installed, setInstalled] = useState<string[] | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  const models = useModels(tool);
  const own = tool === target.providerId;
  const value = own ? (target.model ?? '') : null;
  const options = modelOptions(models, own ? target.model : null);
  const wanted = query.trim().toLowerCase();
  const shown = options.filter((o) =>
    `${o.label} ${o.value} ${o.sub ?? ''}`.toLowerCase().includes(wanted),
  );
  const efforts = own ? effortsOf(models, target) : [];
  const logins = loginOptions(useAccounts(), tool, own ? target.accountId : null);
  useEffect(() => {
    api.listProviders().then(
      (all) => setInstalled(all.filter((p) => p.available).map((p) => p.id)),
      () => undefined,
    );
    panel.current?.querySelector<HTMLElement>('.model-row[aria-pressed="true"]')?.focus();
  }, []);

  const arrows = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const rows = [...panel.current!.querySelectorAll<HTMLElement>('.model-row')];
    const at = rows.indexOf(document.activeElement as HTMLElement);
    const next = at === -1 ? 0 : at + (e.key === 'ArrowDown' ? 1 : -1);
    rows[(next + rows.length) % rows.length]?.focus();
  };
  return (
    <div
      ref={panel}
      className="model-panel"
      role="dialog"
      aria-label={`Model for ${name}`}
      onKeyDown={arrows}
    >
      <div className="model-tools" role="group" aria-label="AI tool">
        {TEAM_PROVIDERS.map((p) => {
          const label = PROVIDER_LABELS[p] ?? p;
          const missing = installed !== null && !installed.includes(p);
          return (
            <button
              key={p}
              type="button"
              aria-pressed={p === tool}
              disabled={missing}
              title={missing ? `${label} is not installed. Settings can install it` : label}
              onClick={() => {
                setTool(p);
                setQuery('');
              }}
            >
              <ProviderIcon id={p} size={20} />
              <span>{label.replace(' Code', '')}</span>
            </button>
          );
        })}
      </div>
      {options.length > 12 && (
        <input
          className="input"
          type="search"
          aria-label="Search models"
          placeholder="Search models"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      )}
      <div className="model-list" role="group" aria-labelledby={`${id}-models`}>
        <span id={`${id}-models`} className="sr-only">
          Models of {PROVIDER_LABELS[tool]}
        </span>
        {models === null ? (
          <p role="status">Asking {PROVIDER_LABELS[tool]} for its models…</p>
        ) : (
          shown.map((o) => (
            <button
              key={o.value}
              type="button"
              className="model-row"
              aria-pressed={o.value === value}
              title={o.title}
              onClick={() =>
                void onChoose(
                  {
                    providerId: tool,
                    model: o.value || null,
                    reasoningEffort: null,
                    accountId: own ? target.accountId : null,
                  },
                  true,
                )
              }
            >
              <span>
                <span className="truncate">{o.label}</span>
                {(o.sub ?? o.hint) && <small>{o.sub ?? o.hint}</small>}
              </span>
              {o.value === value && <span aria-hidden="true">✓</span>}
            </button>
          ))
        )}
        {models && !shown.length && <p role="status">No model with that name</p>}
      </div>
      {efforts.length > 0 && (
        <div className="model-efforts" role="group" aria-label="Effort">
          {[null, ...efforts].map((effort) => (
            <button
              key={effort ?? ''}
              type="button"
              className="filter-chip"
              aria-pressed={effort === target.reasoningEffort}
              onClick={() => void onChoose({ ...target, reasoningEffort: effort }, false)}
            >
              {effort ? effortWords(effort) : 'Auto'}
            </button>
          ))}
        </div>
      )}
      {own && logins && onMore && (
        <div className="model-logins">
          <Dropdown
            label="Login"
            value={loginValue(target.accountId)}
            options={logins}
            onChange={(value) => void onChoose({ ...target, accountId: loginFrom(value) }, false)}
          />
        </div>
      )}
      {only && (
        <label className="model-only">
          <input
            type="checkbox"
            checked={only.on}
            onChange={(e) => void only.set(e.target.checked)}
          />
          Only for this thread
        </label>
      )}
      {onMore && (
        <button type="button" className="model-more" onClick={onMore}>
          <SettingsIcon size={14} />
          <span>Backups and more</span>
        </button>
      )}
    </div>
  );
}
