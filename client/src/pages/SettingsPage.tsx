import { onBack } from '../lib/ask';
import { serialPoll } from '../lib/serialPoll';
import { usePageTitle } from '../components/usePageTitle';
import {
  ArchiveIcon,
  BoardIcon,
  KeyIcon,
  KeyboardIcon,
  SettingsIcon,
  ShieldIcon,
  TerminalIcon,
} from '../components/icons';
import { GeneralSettingsPanel } from '../components/GeneralSettingsPanel';
import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { Link, useLocation, useSearchParams } from 'react-router';
import { sectionHref } from '../sectionMemory';
import {
  BOARD_PRESETS,
  BOARD_PRESET_COLUMNS,
  BOARD_PRESET_LABELS,
  CARD_STATUS_LABELS,
  type AgentInstall,
  type AgentProviderStatus,
  type BoardPreset,
  type ProjectSummary,
} from '../../../shared/types';
import { api } from '../api';
import { AgentPermissionsPanel } from '../components/AgentPermissionsPanel';
import { ConfirmDelete } from '../components/ConfirmDelete';
import { NewBotsModel } from '../components/NewBotsModel';
import { ToolInstall } from '../components/ToolInstall';
import { updateOf } from '../components/ToolList';
import { ToolPage } from '../components/ToolPage';
import { BackupsPanel } from '../components/BackupsPanel';
import { CpuBudgetPanel } from '../components/CpuBudgetPanel';
import { RealtimePanel } from '../components/RealtimePanel';
import { ScreenUsePanel } from '../components/ScreenUsePanel';
import { KeyboardShortcutsPanel } from '../components/KeyboardShortcutsPanel';
import { ServersPanel } from '../components/ServersPanel';
import { SiteLinkPanel } from '../components/SiteLinkPanel';
import { TelegramPanel } from '../components/TelegramPanel';
import { Dropdown } from '../components/Dropdown';
import { UsagePanel } from '../components/UsagePanel';
import { SopsPanel } from '../components/SopsPanel';

const TerminalView = lazy(() =>
  import('../components/TerminalView').then((m) => ({ default: m.TerminalView })),
);

const TABS = ['general', 'agents', 'access', 'boards', 'sops', 'backups', 'shortcuts'] as const;
type Tab = (typeof TABS)[number];
const TAB_LABELS: Record<Tab, string> = {
  general: 'General',
  agents: 'AI providers & usage',
  access: 'Access',
  boards: 'Boards',
  sops: 'Project checks',
  backups: 'Backups',
  shortcuts: 'Shortcuts',
};
const TAB_ICONS: Record<Tab, ReactNode> = {
  general: <SettingsIcon />,
  agents: <TerminalIcon />,
  access: <KeyIcon />,
  boards: <BoardIcon />,
  sops: <ShieldIcon />,
  backups: <ArchiveIcon />,
  shortcuts: <KeyboardIcon />,
};

/**
 * Settings: sections grouped into tabs in logical order: General (appearance and chat input),
 * AI tools & usage (defaults, tools, live limits, usage, permissions, CPU budget, installs),
 * Access (the account, servers, Telegram), Boards, Project checks, Backups, and Shortcuts.
 * The tab lives in `?tab=` so it survives reloads.
 */
export function SettingsPage() {
  usePageTitle('Settings');
  const { hash } = useLocation();
  const [params, setParams] = useSearchParams();
  const requested = params.get('tab');
  const tab: Tab =
    TABS.find((t) => t === requested) ??
    (params.has('tool') ||
    requested === 'usage' ||
    hash === '#usage' ||
    params.has('days') ||
    params.has('by')
      ? 'agents'
      : hash === '#keyboard-shortcuts'
        ? 'shortcuts'
        : 'general');
  const selectTab = (t: Tab) => setParams(t === 'general' ? {} : { tab: t }, { replace: true });
  // Keep visited tabs mounted while hidden so switching back never refetches or flashes skeletons.
  const [visited, setVisited] = useState<ReadonlySet<Tab>>(() => new Set([tab]));
  if (!visited.has(tab)) setVisited(new Set(visited).add(tab));
  function onTabKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    const next =
      e.key === 'Home'
        ? TABS[0]
        : e.key === 'End'
          ? TABS[TABS.length - 1]
          : step
            ? TABS[(TABS.indexOf(tab) + step + TABS.length) % TABS.length]
            : null;
    if (!next) return;
    e.preventDefault();
    selectTab(next);
    document.getElementById(`settings-tab-${next}`)?.focus();
  }
  const [providers, setProviders] = useState<AgentProviderStatus[] | null>(null);
  const [installs, setInstalls] = useState<AgentInstall[] | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [openLog, setOpenLog] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const loadProviders = useCallback(
    (refresh: boolean) =>
      (refresh ? api.listProvidersRefresh() : api.listProviders()).then(setProviders, (e: Error) =>
        setError(e.message),
      ),
    [],
  );
  // Remembers a finished install across polls: PATH availability only flips after work ends,
  // so the provider list refreshes past its cache exactly then.
  const wasInstalling = useRef(false);
  const loadInstalls = useCallback(
    () =>
      api.listInstalls().then(
        (next) => {
          setInstalls(next);
          setError(null);
          const running = next.some((i) => i.status === 'running');
          if (wasInstalling.current && !running) loadProviders(true);
          wasInstalling.current = running;
        },
        (e: Error) => setError(e.message),
      ),
    [loadProviders],
  );

  useEffect(() => {
    const read = () => {
      loadProviders(false);
      loadInstalls();
      api.listProjects().then(setProjects, (e: Error) => setError(e.message));
    };
    read();
    return onBack(read);
  }, [loadProviders, loadInstalls]);

  const installing = installs?.some((i) => i.status === 'running') ?? false;
  useEffect(
    () => (installing ? serialPoll(loadInstalls, 2000) : undefined),
    [installing, loadInstalls],
  );

  async function install(providerId: string) {
    try {
      const created = await api.installProvider(providerId);
      setInstalls((prev) => [created, ...(prev ?? [])]);
      setOpenLog(created.id);
      setConfirmId(null);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function removeTool(providerId: string) {
    try {
      await api.removeTool(providerId);
      setError(null);
      await loadProviders(true);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  // Newest versions, read from npm and GitHub only when asked for.
  const [versions, setVersions] = useState<Record<string, string | null>>({});
  const [checking, setChecking] = useState(false);
  async function checkVersions() {
    setChecking(true);
    try {
      const next = await api.toolVersions();
      setVersions(next);
      const unread = clis.filter((p) => !next[p.id]).map((p) => p.name);
      setError(unread.length ? `Could not check for updates: ${unread.join(', ')}` : null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setChecking(false);
    }
  }

  async function changePreset(projectId: number, preset: BoardPreset) {
    try {
      const updated = await api.setBoardPreset(projectId, preset);
      setProjects((prev) => prev?.map((p) => (p.id === projectId ? updated : p)) ?? prev);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const clis = (providers ?? []).filter((p) => p.id !== 'shell' && p.id !== 'custom');
  const tool = tab === 'agents' ? clis.find((p) => p.id === params.get('tool')) : undefined;
  const openingTool = tab === 'agents' && providers === null && params.has('tool');
  const showOverview = visited.has('agents') && !tool && !openingTool;
  const running = (installs ?? []).filter((i) => i.status === 'running').map((i) => i.providerId);
  const old = clis.filter((p) => p.install && updateOf(p, versions[p.id]));

  return (
    <main className="page settings-page">
      <div className="sticky-head one-row phone-tabs-only">
        <div className="page-header">
          <div>
            <h1>Settings</h1>
          </div>
          {/* Wide windows have these in the menu. */}
          <nav className="phone-more" aria-label="More pages">
            <Link className="btn btn-sm" to={sectionHref('/preview')}>
              Preview
            </Link>
            <Link className="btn btn-sm" to={sectionHref('/marketplace')}>
              Marketplace
            </Link>
          </nav>
        </div>
        <div
          className="tabs"
          role="tablist"
          aria-label="Settings sections"
          onKeyDown={onTabKeyDown}
        >
          {TABS.map((t) => (
            <button
              key={t}
              id={`settings-tab-${t}`}
              type="button"
              role="tab"
              className="tab"
              aria-selected={tab === t}
              aria-controls={`settings-panel-${t}`}
              tabIndex={tab === t ? 0 : -1}
              onClick={() => selectTab(t)}
            >
              {TAB_ICONS[t]}
              {TAB_LABELS[t]}
            </button>
          ))}
        </div>
      </div>

      {error && <div className="error-banner">{error}</div>}

      <div
        className="tab-panel"
        role="tabpanel"
        id="settings-panel-general"
        aria-labelledby="settings-tab-general"
        hidden={tab !== 'general'}
      >
        {visited.has('general') && <GeneralSettingsPanel />}
      </div>

      <div
        className="tab-panel"
        role="tabpanel"
        id="settings-panel-agents"
        aria-labelledby="settings-tab-agents"
        hidden={tab !== 'agents'}
      >
        {tool ? (
          <ToolPage
            key={tool.id}
            tool={tool}
            checking={checking}
            onCheck={checkVersions}
            onError={setError}
            install={
              <ToolInstall
                tool={tool}
                latest={versions[tool.id] ?? null}
                confirming={confirmId === tool.id}
                installing={running.includes(tool.id)}
                onAsk={() => setConfirmId(tool.id)}
                onCancel={() => setConfirmId(null)}
                onInstall={() => install(tool.id)}
                onRemove={() => removeTool(tool.id)}
              />
            }
          >
            {confirmId === tool.id && <InstallConfirm provider={tool} />}
          </ToolPage>
        ) : showOverview ? (
          <>
            <NewBotsModel onError={setError} />
            <UsagePanel
              tools={providers === null ? null : clis}
              latest={versions}
              installing={running}
            >
              <span className="tool-actions">
                {old.length > 0 && !running.length && (
                  <ConfirmDelete
                    small
                    tone="primary"
                    icon={null}
                    text="Update all"
                    label="Update all"
                    heading={`Update ${old.map((p) => p.name).join(' and ')}?`}
                    message="The new versions are downloaded into ProjectBot's own folder. Copies you installed yourself stay as they are."
                    confirmLabel="Update"
                    onConfirm={async () => {
                      for (const p of old) await install(p.id);
                    }}
                  />
                )}
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={checking}
                  onClick={checkVersions}
                >
                  {checking ? 'Checking…' : 'Check for updates'}
                </button>
              </span>
            </UsagePanel>

            <AgentPermissionsPanel providers={providers} onError={setError} />

            <CpuBudgetPanel onError={setError} />

            <div className="settings-pair">
              <ScreenUsePanel onError={setError} />
              <RealtimePanel onError={setError} />
            </div>
          </>
        ) : openingTool ? (
          <div className="skeleton" style={{ height: 220 }} />
        ) : null}

        {installs !== null && installs.length > 0 && (
          <section className="panel" aria-label="Install history">
            <div className="panel-header">
              <h2>Installs</h2>
              <span className="meta">newest first</span>
            </div>
            <div className="runs">
              {installs.map((install) => (
                <InstallCard
                  key={install.id}
                  install={install}
                  expanded={openLog === install.id}
                  onToggle={() => setOpenLog((prev) => (prev === install.id ? null : install.id))}
                  onDeleted={(id) =>
                    setInstalls((prev) => prev?.filter((x) => x.id !== id) ?? prev)
                  }
                  onError={setError}
                />
              ))}
            </div>
          </section>
        )}
      </div>

      <div
        className="tab-panel"
        role="tabpanel"
        id="settings-panel-access"
        aria-labelledby="settings-tab-access"
        hidden={tab !== 'access'}
      >
        {visited.has('access') && <SiteLinkPanel onError={setError} />}
        {visited.has('access') && <ServersPanel />}
        <TelegramPanel onError={setError} />
      </div>

      <div
        className="tab-panel"
        role="tabpanel"
        id="settings-panel-backups"
        aria-labelledby="settings-tab-backups"
        hidden={tab !== 'backups'}
      >
        {visited.has('backups') && <BackupsPanel />}
      </div>

      <div
        className="tab-panel"
        role="tabpanel"
        id="settings-panel-sops"
        aria-labelledby="settings-tab-sops"
        hidden={tab !== 'sops'}
      >
        {visited.has('sops') && <SopsPanel onError={setError} />}
      </div>

      <div
        className="tab-panel"
        role="tabpanel"
        id="settings-panel-shortcuts"
        aria-labelledby="settings-tab-shortcuts"
        hidden={tab !== 'shortcuts'}
      >
        <KeyboardShortcutsPanel onError={setError} />
      </div>

      <div
        className="tab-panel"
        role="tabpanel"
        id="settings-panel-boards"
        aria-labelledby="settings-tab-boards"
        hidden={tab !== 'boards'}
      >
        <section className="panel" aria-label="Boards">
          <div className="panel-header">
            <h2>
              <BoardIcon size={16} className="panel-title-icon" />
              <span>Boards</span>
            </h2>
            <span className="meta">column preset per project</span>
          </div>
          <p className="faint" style={{ margin: '0 0 12px', fontSize: 12.5 }}>
            Fewer columns for focused work. Cards in hidden columns keep their status everywhere
            else: counts, commit auto-moves and validation still see them.
          </p>
          {projects === null ? (
            <div className="skeleton" style={{ height: 80 }} />
          ) : projects.length === 0 ? (
            <p className="faint" style={{ margin: 0 }}>
              No tracked projects yet.
            </p>
          ) : (
            <ul className="list">
              {projects.map((p) => (
                <li key={p.id} className="board-preset-row">
                  <span className="truncate" style={{ flex: 1, minWidth: 0 }} title={p.path}>
                    <b>{p.name}</b>
                  </span>
                  <span className="faint" style={{ fontSize: 12.5 }}>
                    {BOARD_PRESET_COLUMNS[p.boardPreset]
                      .map((s) => CARD_STATUS_LABELS[s])
                      .join(' → ')}
                  </span>
                  <Dropdown
                    label={`Board columns for ${p.name}`}
                    value={p.boardPreset}
                    options={BOARD_PRESETS.map((preset) => ({
                      value: preset,
                      label: BOARD_PRESET_LABELS[preset],
                      sub: BOARD_PRESET_COLUMNS[preset]
                        .map((s) => CARD_STATUS_LABELS[s])
                        .join(' → '),
                    }))}
                    onChange={(preset: BoardPreset) => changePreset(p.id, preset)}
                  />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </main>
  );
}

/** What runs on Confirm, shown before anything executes (review before consent). */
function InstallConfirm({ provider }: { provider: AgentProviderStatus | null }) {
  if (!provider?.install) return null;
  const recipe = provider.install;
  return (
    <div className="notice" role="status">
      <span>
        <b>{recipe.label}.</b> {recipe.detail}{' '}
        <a href={recipe.docUrl} target="_blank" rel="noreferrer">
          Official docs
        </a>
      </span>
    </div>
  );
}

function InstallCard({
  install,
  expanded,
  onToggle,
  onDeleted,
  onError,
}: {
  install: AgentInstall;
  expanded: boolean;
  onToggle: () => void;
  onDeleted: (id: number) => void;
  onError: (message: string) => void;
}) {
  const active = install.status === 'running';
  return (
    <div className="run-card">
      <div className="run-head">
        <span
          className={
            install.status === 'succeeded'
              ? 'badge badge-done'
              : install.status === 'failed'
                ? 'badge badge-danger'
                : 'badge'
          }
        >
          {active && <span className="spinner" style={{ width: 10, height: 10 }} />}
          {install.status === 'succeeded' && '✓ '}
          {install.status === 'failed' && '✗ '}
          {install.status}
        </span>
        <span className="truncate" style={{ flex: 1 }}>
          <b>{install.providerName}</b>
        </span>
      </div>
      {install.error && <div className="error-banner">{install.error}</div>}
      {install.status === 'succeeded' && (
        <p className="faint" style={{ margin: 0, fontSize: 12.5 }}>
          Installed. New sessions use it; open ones keep the version they started with.
        </p>
      )}
      <div className="run-actions">
        <button type="button" className="btn btn-sm" onClick={onToggle} aria-expanded={expanded}>
          {expanded ? 'Hide output' : 'View output'}
        </button>
        <span style={{ flex: 1 }} />
        {!active && (
          <button
            type="button"
            className="btn btn-sm"
            onClick={async () => {
              try {
                await api.deleteInstall(install.id);
                onDeleted(install.id);
              } catch (e) {
                onError((e as Error).message);
              }
            }}
          >
            Dismiss
          </button>
        )}
      </div>
      {expanded && (
        <Suspense fallback={<div className="terminal skeleton" style={{ height: 280 }} />}>
          <TerminalView
            fetchOutput={(after) => api.installOutput(install.id, after)}
            height={280}
          />
        </Suspense>
      )}
    </div>
  );
}
