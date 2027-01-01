import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import type { ProviderAccounts } from '../../../shared/accounts';
import { OWN_LOGIN, TEAM_PROVIDERS, type ModelTarget } from '../../../shared/team';
import { api } from '../api';
import { floatPicker } from '../lib/floatPicker';
import {
  CheckIcon,
  ChevronDownIcon,
  PlusIcon,
  PROVIDER_LABELS,
  ProviderIcon,
  SettingsIcon,
} from '../components/icons';
import { Dropdown } from '../components/Dropdown';
import { hasAllowance, nearLimit } from '../components/accountUsage';
import { loginName, loginText } from '../components/loginLabel';
import {
  loginFrom,
  loginValue,
  loginOptions,
  readyMember,
  refreshAccounts,
  selectedLogin,
  useAccountList,
} from '../components/useAccounts';
import { effortWords, prefetchModels, useModels } from '../components/useModels';
import {
  displayForTarget,
  groupModels,
  resolveGroupSelection,
  splitCurrentAndOlder,
  targetForSelection,
} from './modelGroups';
import { whenWords } from './words';
import './team.css';

let cachedProviders: { installed: string[]; versions: Record<string, string | null> } | null = null;

type Setting = 'effort' | 'login';
type Backup = {
  target: ModelTarget;
  reason: string;
  until: string | null;
  /** Only a backup in the list being edited can have its settings changed here. */
  saved?: ModelTarget;
  /** Settings saved for the next turn while the session still reports its old values. */
  pending?: ModelTarget;
};

/** The bot's model, in the chat's header or a form field: an OpenBot-style picker. */
export function ModelMenu({
  name,
  target,
  backup,
  only,
  providers = TEAM_PROVIDERS,
  accounts: accountsOverride,
  showAccounts,
  variant = 'header',
  disabled,
  ariaLabel,
  onChoose,
  onMore,
}: {
  name: string;
  target: ModelTarget;
  /** A temporary selection shared by the header and the open picker. */
  backup?: Backup;
  /** In a side thread: whether the choice is for this thread alone. */
  only?: { on: boolean; set: (on: boolean) => Promise<void> };
  /** Tools shown in the picker's left rail. */
  providers?: readonly string[];
  /** Optional pre-loaded account list; otherwise fetched by `useAccounts`. */
  accounts?: ProviderAccounts[];
  /** Show the Account dropdown in the footer even when `onMore` is omitted. */
  showAccounts?: boolean;
  /** Compact header pill or full-width dialog/form field. */
  variant?: 'header' | 'field' | 'add';
  disabled?: boolean;
  /** Custom accessible label for the trigger button. */
  ariaLabel?: string;
  onChoose: (target: ModelTarget, backupSetting?: Setting) => void | Promise<void>;
  /** Backups are in the bot's form. Without it there is no bot yet, and no login to choose. */
  onMore?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const adding = variant === 'add';
  const display = backup?.pending ?? backup?.target ?? target;
  const models = useModels(display.providerId, display.accountId, !adding);
  const { accounts: fetchedAccounts, now } = useAccountList(open);
  const accounts = accountsOverride ?? fetchedAccounts ?? [];
  const close = (focus: boolean) => {
    setOpen(false);
    if (focus) button.current?.focus();
  };
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    // Clicking a provider can leave focus on the document in WebKit.
    const escape = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || root.current?.querySelector('.dropdown-list')) return;
      e.preventDefault();
      e.stopPropagation();
      close(true);
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape, true);
    };
  }, [open]);

  const tool = PROVIDER_LABELS[display.providerId] ?? display.providerId;
  const shown = displayForTarget(models?.models ?? null, display.model, display.reasoningEffort);
  const effort = shown.effort ? effortWords(shown.effort) : null;
  const providerAccounts = accounts.find((a) => a.providerId === display.providerId);
  const readyCount = (providerAccounts?.accounts ?? []).filter(readyMember).length;
  const isPooled = display.accountId === null && !!providerAccounts?.pool;
  const selected = selectedLogin(providerAccounts, display.accountId, display.model);
  const login = isPooled
    ? readyCount === 0
      ? 'Pool (none ready)'
      : variant === 'field' && readyCount > 1
        ? `Pool (${readyCount} accounts)`
        : 'Pool'
    : selected
      ? loginText(selected)
      : display.accountId === OWN_LOGIN
        ? 'Account 1'
        : display.accountId !== null
          ? 'Selected login'
          : null;
  const backupNote = backup
    ? `Using backup for now: ${backup.reason}${backup.until ? `. Back to normal ${whenWords(backup.until)}` : ''}`
    : null;
  const defaultAria = `Model: ${[tool, shown.label, effort, login].filter(Boolean).join(', ')}`;

  return (
    <div className="model-menu" ref={root}>
      <button
        ref={button}
        type="button"
        disabled={disabled}
        className={
          adding ? 'target-add' : variant === 'field' ? 'model-button is-field' : 'model-button'
        }
        aria-label={ariaLabel ?? defaultAria}
        title={
          adding
            ? 'Choose a backup model'
            : [
                defaultAria,
                backupNote,
                `Choose another model for ${only?.on ? 'this thread' : name}`,
              ]
                .filter(Boolean)
                .join('. ')
        }
        aria-haspopup="dialog"
        aria-expanded={open}
        onPointerEnter={() => prefetchModels(providers)}
        onFocus={() => prefetchModels(providers)}
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) {
            refreshAccounts(true);
            prefetchModels(providers);
          }
        }}
      >
        {adding ? (
          <>
            <PlusIcon size={14} /> Add a backup
          </>
        ) : variant === 'field' ? (
          <>
            <ProviderIcon id={display.providerId} size={18} />
            <span className="model-field-text">
              <span className="model-field-title">
                <span className="truncate">{shown.label ?? tool}</span>
              </span>
              <span className="model-field-sub truncate">
                {[tool, effort ? `${effort} effort` : null, login].filter(Boolean).join(' · ')}
              </span>
            </span>
            <ChevronDownIcon size={14} className="model-field-chevron" />
          </>
        ) : (
          <>
            <ProviderIcon id={display.providerId} size={16} />
            <span className="model-name truncate">
              {[shown.label ?? tool, effort, login].filter(Boolean).join(' · ')}
            </span>
            <ChevronDownIcon size={12} />
          </>
        )}
      </button>
      {open && (
        <Panel
          key={backup ? JSON.stringify(backup.target) : target.providerId}
          name={name}
          target={display}
          backup={backup}
          only={only}
          providers={providers}
          accounts={accounts}
          now={now}
          showAccounts={showAccounts ?? Boolean(onMore)}
          buttonRef={button}
          adding={adding}
          saving={saving}
          onChoose={async (next, action) => {
            if (saving) return;
            const model = action === 'model' || action === 'current';
            try {
              // A second click must never send a model with the previous login.
              const change =
                backup && action === 'current'
                  ? undefined
                  : backup && !model
                    ? onChoose(next, action)
                    : onChoose(next);
              if (change) {
                setSaving(true);
                await change;
              }
              if (model) close(true);
            } finally {
              setSaving(false);
            }
          }}
          onAddProvider={() => {
            close(false);
            window.history.pushState(null, '', '/settings?tab=agents');
            window.dispatchEvent(new PopStateEvent('popstate'));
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
  backup,
  only,
  providers,
  accounts,
  now,
  showAccounts,
  buttonRef,
  adding,
  saving,
  onChoose,
  onAddProvider,
  onMore,
}: {
  name: string;
  target: ModelTarget;
  backup?: Backup;
  only?: { on: boolean; set: (on: boolean) => Promise<void> };
  providers: readonly string[];
  accounts: ProviderAccounts[];
  now: number;
  showAccounts: boolean;
  buttonRef: RefObject<HTMLButtonElement | null>;
  adding: boolean;
  saving: boolean;
  onChoose: (target: ModelTarget, action: 'current' | 'model' | Setting) => Promise<void>;
  onAddProvider: () => void;
  onMore?: () => void;
}) {
  // Looking at another tool changes nothing until one of its models is picked.
  const [tool, setTool] = useState(target.providerId);
  const [query, setQuery] = useState('');
  const [searchHeight, setSearchHeight] = useState<number>();
  const [showOlder, setShowOlder] = useState(false);
  const [installed, setInstalled] = useState<string[] | null>(
    () => cachedProviders?.installed ?? null,
  );
  const [versions, setVersions] = useState<Record<string, string | null>>(
    () => cachedProviders?.versions ?? {},
  );
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  const own = !adding && tool === target.providerId;
  const readOnlySettings = own && !!backup && (!backup.saved || !!only?.on);
  const [previewLogins, setPreviewLogins] = useState<Record<string, number | null>>({});
  const pin = own ? target.accountId : (previewLogins[tool] ?? null);
  const models = useModels(tool, pin);
  const groups = useMemo(
    () => groupModels(models?.models ?? [], own ? target.model : null),
    [models, own, target.model],
  );
  const selection = useMemo(
    () =>
      own
        ? resolveGroupSelection(groups, target.model, target.reasoningEffort)
        : { group: null, effort: null },
    [own, groups, target.model, target.reasoningEffort],
  );
  const selectedKey = selection.group?.key ?? null;
  const { current, older } = useMemo(
    () => splitCurrentAndOlder(groups, selectedKey),
    [groups, selectedKey],
  );
  const wanted = query.trim().toLowerCase();
  const matches = wanted
    ? groups.filter((g) =>
        `${g.label} ${g.key} ${g.description ?? ''}`.toLowerCase().includes(wanted),
      )
    : null;

  const logins = loginOptions(accounts, tool, pin, now);
  const toolAccounts = accounts.find((a) => a.providerId === tool);
  const poolMembers = (toolAccounts?.accounts ?? []).filter(readyMember);
  const model = own ? target.model : null;
  const activeAccount = selectedLogin(toolAccounts, pin, model);
  const readyAccounts =
    pin === null && toolAccounts?.pool
      ? poolMembers
      : activeAccount?.status === 'ready'
        ? [activeAccount]
        : [];
  const limitBadges = readyAccounts.map((a) => nearLimit(a, now));
  const limitNote = readyAccounts.length > 0 && limitBadges.every(Boolean) ? limitBadges[0] : null;
  let subline: string | null;
  if (toolAccounts?.pool && (pin === null || (own && backup?.saved?.accountId === null))) {
    if (poolMembers.length === 0) {
      subline = 'No ready accounts in pool';
    } else {
      const available = poolMembers.filter((a) => hasAllowance(a, now)).length;
      const size = poolMembers.length === 1 ? '1 account' : `${poolMembers.length} accounts`;
      subline = [
        `Pool of ${size}`,
        `${available} available`,
        poolMembers.length === 1 && poolMembers[0]?.email,
      ]
        .filter(Boolean)
        .join(' · ');
    }
  } else if (pin !== null && toolAccounts?.pool && poolMembers.length > 1) {
    const pinnedLabel = activeAccount ? loginName(activeAccount) : 'Selected account';
    subline = `Pinned to ${pinnedLabel} · pool has ${poolMembers.length} accounts`;
  } else {
    subline = [versions[tool], activeAccount?.email].filter(Boolean).join(' · ') || null;
  }

  const activeGroup = selection.group;
  const efforts = own && activeGroup ? activeGroup.efforts : [];

  const visibleProviders = useMemo(
    () =>
      installed === null
        ? providers.filter((p) => p === tool)
        : providers.filter((p) => installed.includes(p)),
    [installed, providers, tool],
  );
  const noneInstalled = installed !== null && visibleProviders.length === 0;

  useEffect(() => {
    if (visibleProviders.length) prefetchModels(visibleProviders);
  }, [visibleProviders]);

  useEffect(() => {
    api.listProviders().then(
      (all) => {
        const nextInstalled = all.filter((p) => p.available).map((p) => p.id);
        const nextVersions: Record<string, string | null> = {};
        for (const p of all) nextVersions[p.id] = p.version ?? null;
        cachedProviders = { installed: nextInstalled, versions: nextVersions };
        setInstalled(nextInstalled);
        if (adding)
          setTool((id) =>
            nextInstalled.includes(id)
              ? id
              : (providers.find((p) => nextInstalled.includes(p)) ?? id),
          );
        setVersions(nextVersions);
      },
      () => undefined,
    );
    panel.current?.querySelector<HTMLElement>('.model-row[aria-pressed="true"]')?.focus();
  }, [adding, providers]);

  useLayoutEffect(() => {
    const el = panel.current;
    const anchor = buttonRef.current;
    if (!el || !anchor?.closest('dialog, .new-bots-model')) return;
    return floatPicker(el, anchor, { width: 372, minHeight: 220, maxHeight: 480, prefer: 380 });
  }, [buttonRef]);

  const arrows = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    if ((e.target as HTMLElement)?.closest('.dropdown')) return;
    e.preventDefault();
    const rows = [...panel.current!.querySelectorAll<HTMLElement>('.model-row')];
    const at = rows.indexOf(document.activeElement as HTMLElement);
    const next = at === -1 ? 0 : at + (e.key === 'ArrowDown' ? 1 : -1);
    rows[(next + rows.length) % rows.length]?.focus();
  };

  const renderRow = (g: (typeof groups)[number]) => {
    const selected = own && g.key === selectedKey;
    return (
      <button
        key={g.key}
        type="button"
        className="model-row"
        disabled={saving}
        aria-pressed={selected}
        title={g.description ?? g.primaryId}
        onClick={() =>
          void onChoose(
            targetForSelection(tool, g, selected ? selection.effort : null, pin),
            selected ? 'current' : 'model',
          )
        }
      >
        <span className="model-row-main">
          <span className={`model-radio${selected ? ' is-selected' : ''}`} aria-hidden="true">
            {selected && <CheckIcon size={10} />}
          </span>
          <span className="model-row-title">
            <span className="truncate">{g.label}</span>
          </span>
        </span>
      </button>
    );
  };

  return (
    <div
      ref={panel}
      className="model-panel"
      style={{ height: wanted ? searchHeight : undefined }}
      role="dialog"
      aria-label={`Model for ${name}`}
      onKeyDown={arrows}
    >
      <div className="model-rail" role="group" aria-label="AI providers">
        {visibleProviders.map((p) => {
          const label = PROVIDER_LABELS[p] ?? p;
          const entry = accounts.find((a) => a.providerId === p);
          const pooled = !!entry?.pool && entry.accounts.filter(readyMember).length > 1;
          return (
            <button
              key={p}
              type="button"
              aria-label={label}
              aria-pressed={p === tool}
              title={pooled ? `${label} (account pool enabled)` : label}
              onPointerEnter={() => prefetchModels([p])}
              onFocus={() => prefetchModels([p])}
              onClick={() => {
                setTool(p);
                setQuery('');
                setShowOlder(false);
              }}
            >
              <span className="model-tool-icon">
                <ProviderIcon id={p} size={18} />
                {pooled && <span className="model-tool-pool" aria-hidden="true" />}
              </span>
            </button>
          );
        })}
        <button
          type="button"
          className="model-rail-add"
          aria-label="Add provider"
          title="Add provider"
          onClick={onAddProvider}
        >
          <PlusIcon size={16} />
        </button>
      </div>
      <div className="model-main">
        <div className="model-head">
          <div className="model-head-top">
            <b className="model-head-name">
              {noneInstalled ? 'No providers installed' : (PROVIDER_LABELS[tool] ?? tool)}
            </b>
            {limitNote && !noneInstalled && (
              <span className="badge badge-attention">{limitNote}</span>
            )}
          </div>
          {subline && !noneInstalled && <span className="model-head-sub truncate">{subline}</span>}
        </div>
        {!noneInstalled && groups.length > 6 && (
          <input
            className="input model-search"
            type="search"
            aria-label="Search models"
            placeholder="Search models"
            value={query}
            onChange={(e) => {
              // A picker above its button grows upwards. Keep the search field under
              // the pointer while filtering, then fit the visible rows again on clear.
              if (!wanted)
                setSearchHeight(
                  panel.current?.style.top === 'auto' ? panel.current.offsetHeight : undefined,
                );
              setQuery(e.target.value);
            }}
          />
        )}
        <div className="model-list" role="group" aria-labelledby={`${id}-models`}>
          <span id={`${id}-models`} className="sr-only">
            Models of {PROVIDER_LABELS[tool]}
          </span>
          {noneInstalled ? (
            <p role="status">No AI providers are installed yet. Add one in Settings.</p>
          ) : models === null || (models.pending && !models.models.length) ? (
            <p role="status">Asking {PROVIDER_LABELS[tool]} for its models…</p>
          ) : !groups.length || !models.models.length ? (
            models.error ? (
              <p className="error-banner" role="alert">
                {models.error}
              </p>
            ) : (
              <p role="status">No models available. Check this tool in Settings.</p>
            )
          ) : matches ? (
            matches.length ? (
              matches.map(renderRow)
            ) : (
              <p role="status">No model with that name</p>
            )
          ) : (
            <>
              {current.map(renderRow)}
              {models.pending && <p role="status">Checking the other logins…</p>}
              {older.length > 0 && (
                <>
                  <button
                    type="button"
                    className="model-older-toggle"
                    aria-expanded={showOlder}
                    onClick={() => setShowOlder(!showOlder)}
                  >
                    <span>Older models</span>
                    <span className="badge model-older-count">{older.length}</span>
                    <ChevronDownIcon
                      size={14}
                      className={`model-older-chevron${showOlder ? ' is-open' : ''}`}
                    />
                  </button>
                  {showOlder && older.map(renderRow)}
                </>
              )}
            </>
          )}
        </div>
        {(efforts.length > 0 || (logins && showAccounts) || only || onMore) && (
          <div className="model-footer">
            {efforts.length > 0 && activeGroup && (
              <div className="model-setting-row">
                <span className="model-setting-label">Effort</span>
                <Dropdown
                  label="Effort"
                  disabled={readOnlySettings || saving}
                  align="end"
                  searchable={false}
                  value={
                    activeGroup.variantIds
                      ? (selection.effort ?? activeGroup.efforts[0]!)
                      : (selection.effort ?? '')
                  }
                  options={[
                    ...(activeGroup.variantIds ? [] : [{ value: '', label: 'Auto' }]),
                    ...efforts.map((effort) => ({
                      value: effort,
                      label: effortWords(effort),
                    })),
                  ]}
                  onChange={(value) => {
                    const nextEffort = value || null;
                    if (nextEffort === selection.effort) return;
                    void onChoose(
                      targetForSelection(
                        target.providerId,
                        activeGroup,
                        nextEffort,
                        target.accountId,
                      ),
                      'effort',
                    );
                  }}
                />
              </div>
            )}
            {logins && showAccounts && (
              <div className="model-setting-row">
                <span className="model-setting-label">Account</span>
                <Dropdown
                  label="Login"
                  disabled={readOnlySettings || saving}
                  align="end"
                  searchable={false}
                  value={loginValue(pin, toolAccounts, model)}
                  placeholder="Choose an account"
                  options={logins}
                  onChange={(value) => {
                    const accountId = loginFrom(value);
                    if (accountId === pin) return;
                    if (own) void onChoose({ ...target, accountId }, 'login');
                    else setPreviewLogins((pins) => ({ ...pins, [tool]: accountId }));
                  }}
                />
              </div>
            )}
            {only && (
              <label className="model-only">
                <input
                  type="checkbox"
                  checked={only.on}
                  disabled={saving}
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
        )}
      </div>
    </div>
  );
}
