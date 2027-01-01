import { onBack } from '../lib/ask';
import { serialPoll } from '../lib/serialPoll';
import { usePageTitle } from '../components/usePageTitle';
import { ProjectBranches } from '../components/ProjectBranches';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { CARD_STATUS_LABELS, type ProjectDetail } from '../../../shared/types';
import { MissingFolder } from '../components/MissingFolder';
import { api } from '../api';
import { remoteWebUrl } from '../gitRemote';
import { parseProjectTab, rememberProjectTab } from '../projectTabs';
import { prefetchPullRequests } from '../components/PullRequestsPanel';
import { GitHubPanel } from '../components/GitHubPanel';
import { prefetchIssues } from '../components/IssuesPanel';
import { TeamPanel } from '../team/TeamPanel';
import { AgentsPanel } from '../components/AgentsPanel';
import {
  ActivityIcon,
  ArrowLeftIcon,
  BoardIcon,
  BranchIcon,
  ClockIcon,
  DriveIcon,
  ExternalLinkIcon,
  FolderIcon,
  FoldersIcon,
  GlobeIcon,
  GridIcon,
  ListIcon,
  PageIcon,
  RefreshIcon,
  TeamIcon,
  TerminalIcon,
} from '../components/icons';
import { runningAppsLabel, useRunningApps } from '../runningApps';
import { ProjectFiles } from '../components/ProjectFiles';
import { Safe } from '../components/Safe';
import {
  HEAT_SCALE,
  HorizontalBars,
  LanguageBar,
  MonthlyCommits,
  languageSlices,
  toContributions,
} from '../components/charts';
import { KanbanBoard } from '../components/KanbanBoard';
import { BytesTile, StatTile } from '../components/StatTile';
import { ConfirmDelete } from '../components/ConfirmDelete';
import { GitHubActivity } from '../components/ui/github-activity';
import { formatBytes, formatDate, formatNumber, formatRelative } from '../format';
import { isRemoteClient } from '../remote';

const POLL_MS = 1000;
const TABS = ['overview', 'board', 'team', 'agents', 'files', 'github'] as const;
type Tab = (typeof TABS)[number];
const TAB_LABELS: Record<Tab, string> = {
  overview: 'Overview',
  board: 'Board',
  // 'agents' was the id of the plain sessions first: saved links still use it.
  agents: 'Terminals',
  team: 'Bots',
  files: 'Files',
  github: 'GitHub',
};

/** Fitting tab icons from the shared set: grid (overview), kanban (board), terminal (agents). */
const TAB_ICONS: Record<Tab, ReactNode> = {
  overview: <GridIcon />,
  board: <BoardIcon />,
  agents: <TerminalIcon />,
  team: <TeamIcon />,
  files: <FoldersIcon />,
  github: <ExternalLinkIcon />,
};

export function ProjectPage() {
  const id = Number(useParams().id);
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = parseProjectTab(params.get('tab'));
  // Other projects open on this tab too (sidebar and dashboard links read it).
  useEffect(() => rememberProjectTab(tab), [tab]);

  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cardsVersion, setCardsVersion] = useState(0);
  usePageTitle(project?.name, TAB_LABELS[tab]);
  const wasScanning = useRef(false);

  // Only sets state in promise callbacks, so effects may call it directly.
  const load = useCallback(
    () =>
      api.getProject(id).then(
        (next) => {
          // A scan just finished: it may have moved cards, so refresh the board too.
          if (wasScanning.current && next.scan.status !== 'scanning') setCardsVersion((v) => v + 1);
          wasScanning.current = next.scan.status === 'scanning';
          setProject(next);
          setError(null);
        },
        (e: Error) => setError(e.message),
      ),
    [id],
  );

  useEffect(() => {
    load();
    return onBack(load);
  }, [load]);

  // The strip can get narrower when the phone turns or the keyboard opens.
  // Centre the active tab without scrolling the project vertically.
  const strip = useRef<HTMLDivElement>(null);
  const loaded = project !== null;
  useEffect(() => {
    const tabs = strip.current;
    const open = tabs?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!tabs || !open) return;
    const center = () => {
      if (tabs.scrollWidth <= tabs.clientWidth) return;
      const row = tabs.getBoundingClientRect();
      const active = open.getBoundingClientRect();
      tabs.scrollLeft += active.left - row.left + (active.width - row.width) / 2;
    };
    center();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(center);
    observer.observe(tabs);
    return () => observer.disconnect();
  }, [tab, loaded]);

  const underWay = project?.scan.status === 'scanning';
  useEffect(() => (underWay ? serialPoll(load, POLL_MS) : undefined), [underWay, load]);

  async function rescan() {
    try {
      setProject(await api.scanProject(id));
      wasScanning.current = true;
    } catch (e) {
      setError((e as Error).message);
    }
  }

  if (error && !project) {
    return (
      <main className="page">
        <div className="error-banner">{error}</div>
        <Link to="/" className="path-link">
          <ArrowLeftIcon size={14} /> Back to projects
        </Link>
      </main>
    );
  }
  if (!project) {
    // Skeleton mirrors the loaded layout (title, subtitle, tabs, content) so the
    // first paint lands where the real page will be — no layout shift.
    return (
      <main className="page" aria-busy="true">
        <div className="skeleton" style={{ height: 28, maxWidth: 320 }} />
        <div className="skeleton" style={{ height: 18 }} />
        <div className="skeleton" style={{ height: 34 }} />
        <div className="skeleton" style={{ height: 320 }} />
      </main>
    );
  }

  const scanning = project.scan.status === 'scanning';

  return (
    <main className={`page${tab === 'team' ? ' is-chat' : ''}`}>
      {/* Sticky chrome: title, actions and tabs stay put while the tab content scrolls. */}
      {/* One line on a wide window. Path, branch and remote are on Overview. */}
      <div className="sticky-head phone-tabs-only project-head">
        <div className="page-header">
          <div>
            {/* Keyed by project: switching projects resets the rename box instead of
                showing the previous project's name. */}
            <ProjectTitle key={project.id} project={project} onRenamed={setProject} />
          </div>
          <div className="actions" style={{ alignItems: 'center' }}>
            <button
              type="button"
              className="icon-round"
              onClick={rescan}
              disabled={scanning || project.missing}
              aria-label={scanning ? 'Scanning' : 'Refresh'}
              title={
                scanning
                  ? 'Scanning…'
                  : `Scanned ${formatRelative(project.lastScannedAt)}. Scan again`
              }
            >
              {scanning ? <span className="spinner" /> : <RefreshIcon size={18} />}
            </button>
          </div>
        </div>

        {/* A plain, stable tab bar: switching never moves or animates the tabs themselves. */}
        <div className="tabs" role="tablist" aria-label="Project sections" ref={strip}>
          {TABS.map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              className="tab"
              aria-selected={tab === t}
              onClick={() => setParams(t === 'team' ? {} : { tab: t })}
              // GitHub takes about a second: start while the pointer is on its way (PM-294).
              {...(t === 'github'
                ? {
                    onPointerEnter: () => {
                      prefetchPullRequests(id);
                      prefetchIssues(id);
                    },
                    onFocus: () => {
                      prefetchPullRequests(id);
                      prefetchIssues(id);
                    },
                  }
                : {})}
            >
              {TAB_ICONS[t]}
              {TAB_LABELS[t]}
            </button>
          ))}
        </div>
      </div>

      {project.missing && <MissingFolder project={project} onMoved={() => void load()} />}
      {project.scan.status === 'error' && (
        <div className="error-banner">Last scan failed: {project.scan.error}</div>
      )}
      {error && <div className="error-banner">{error}</div>}
      {project.scan.moves.length > 0 && (
        <div className="notice" role="status">
          <span>
            Moved by commits:{' '}
            {project.scan.moves.map((m) => `${m.key} → ${CARD_STATUS_LABELS[m.to]}`).join(', ')}
          </span>
          <button className="btn btn-sm" onClick={() => setParams({ tab: 'board' })}>
            View board
          </button>
        </div>
      )}

      {/* All tab panels stay mounted; the inactive ones hide. Tab switches never
          unmount, refetch from blank, or flash skeletons — board and agent data is
          cached per project and refreshes in the background. Panels are keyed by
          project so switching projects starts from that project's cache. */}
      <div className="tab-panel" hidden={tab !== 'overview'}>
        <div className="project-facts">
          <div className="subtitle">
            {/* The file manager opens on the computer, so another device just sees the path. */}
            {isRemoteClient() ? (
              <span className="path-link mono" title={project.path}>
                <FolderIcon size={13} className="path-icon" />
                <span className="truncate">{project.path}</span>
              </span>
            ) : (
              <button
                type="button"
                className="path-link mono"
                title={`Open ${project.path} in the file manager`}
                onClick={() =>
                  api.openProjectFolder(project.id).catch((e: Error) => setError(e.message))
                }
              >
                <FolderIcon size={13} className="path-icon" />
                <span className="truncate">{project.path}</span>
              </button>
            )}
            {project.git?.branch && (
              <span className="badge mono badge-icon">
                <BranchIcon size={12} /> {project.git.branch}
              </span>
            )}
            {project.git?.remoteUrl &&
              (remoteWebUrl(project.git.remoteUrl) ? (
                <a
                  className="path-link faint mono"
                  href={remoteWebUrl(project.git.remoteUrl)!}
                  target="_blank"
                  rel="noreferrer"
                  title={`Open ${remoteWebUrl(project.git.remoteUrl)} in your browser`}
                >
                  <span className="truncate">{project.git.remoteUrl}</span>
                  <ExternalLinkIcon size={12} className="path-icon" />
                </a>
              ) : (
                <span className="faint mono truncate" title="origin">
                  {project.git.remoteUrl}
                </span>
              ))}
          </div>
          <ConfirmDelete
            label="Stop tracking this project"
            heading={`Stop tracking ${project.name}?`}
            message="ProjectBot forgets this project with its board, sessions and runs. Files on disk are not touched."
            confirmLabel="Stop tracking"
            onConfirm={async () => {
              try {
                await api.removeProject(id);
                navigate('/');
              } catch (e) {
                setError((e as Error).message);
              }
            }}
          />
        </div>
        <ProjectBranches key={id} projectId={id} visible={tab === 'overview'} />
        <Safe at={id}>
          <Overview project={project} />
        </Safe>
      </div>
      <div className="tab-panel" hidden={tab !== 'board'}>
        <Safe at={id}>
          <KanbanBoard
            key={id}
            projectId={id}
            reloadKey={cardsVersion}
            preset={project.boardPreset}
          />
        </Safe>
      </div>
      <div className="tab-panel" hidden={tab !== 'files'}>
        {tab === 'files' && (
          <Safe at={id}>
            <ProjectFiles key={id} projectId={id} projectPath={project?.path} />
          </Safe>
        )}
      </div>
      <div className="tab-panel" hidden={tab !== 'github'}>
        <Safe at={id}>
          <GitHubPanel key={id} projectId={id} visible={tab === 'github'} />
        </Safe>
      </div>
      <div className="tab-panel" hidden={tab !== 'team'}>
        <Safe at={id}>
          <TeamPanel key={id} projectId={id} visible={tab === 'team'} />
        </Safe>
      </div>
      <div className="tab-panel" hidden={tab !== 'agents'}>
        <Safe at={id}>
          <AgentsPanel
            key={id}
            projectId={id}
            projectName={project?.name}
            visible={tab === 'agents'}
          />
        </Safe>
      </div>
    </main>
  );
}

function ProjectTitle({
  project,
  onRenamed,
}: {
  project: ProjectDetail;
  onRenamed: (p: ProjectDetail) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(project.name);

  async function save() {
    setEditing(false);
    if (name.trim() && name.trim() !== project.name) {
      onRenamed(await api.renameProject(project.id, name.trim()));
    }
  }

  if (editing) {
    return (
      <input
        className="input"
        style={{ fontSize: 20, fontWeight: 650, maxWidth: 420 }}
        value={name}
        autoFocus
        aria-label="Project name"
        onChange={(e) => setName(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) save();
          if (e.key === 'Escape') {
            setName(project.name);
            setEditing(false);
          }
        }}
      />
    );
  }
  return (
    <h1 className="project-title">
      <button
        className="btn-ghost"
        style={{
          font: 'inherit',
          background: 'none',
          border: 0,
          padding: 0,
          color: 'inherit',
          cursor: 'text',
        }}
        title={`${project.name}. Rename`}
        onClick={() => (setName(project.name), setEditing(true))}
      >
        {project.name}
      </button>
      <RunningAppLink projectId={project.id} />
    </h1>
  );
}

function Overview({ project }: { project: ProjectDetail }) {
  const { code, disk, git } = project;

  if (!code || !disk || !git) {
    return (
      <div className="panel empty" aria-busy="true">
        <span className="spinner" />
        <h2>Scanning this folder…</h2>
        <p style={{ margin: 0 }}>Counting lines, measuring size on disk and reading git history.</p>
      </div>
    );
  }

  const slices = languageSlices(code.languages);
  const colorOf = new Map(slices.map((s) => [s.name, s.color]));

  return (
    <>
      <section className="stats" aria-label="Key numbers">
        <StatTile
          label="Lines of code"
          value={code.code}
          hint={`${formatNumber(code.comments)} comments · ${formatNumber(code.blanks)} blank`}
        />
        <StatTile
          label="Source files"
          value={code.totalFiles}
          hint={`${formatNumber(code.countedFiles)} in known languages`}
        />
        <StatTile
          label="Folders"
          value={code.folders}
          hint={`${formatNumber(disk.folders)} incl. ignored`}
        />
        <BytesTile
          label="Size on disk"
          bytes={disk.bytes}
          hint={`${formatNumber(disk.files)} files in total`}
        />
        <BytesTile
          label="Source size"
          bytes={code.bytes}
          hint={git.isRepo ? 'tracked + unignored' : 'excl. dependencies'}
        />
        <StatTile
          label="Complexity"
          value={code.complexity}
          hint={
            code.code
              ? `${((code.complexity / code.code) * 100).toFixed(1)} per 100 lines`
              : undefined
          }
        />
        <StatTile
          label="Commits"
          value={git.totalCommits}
          hint={git.isRepo ? undefined : 'Not a git repository'}
        />
        <StatTile label="Contributors" value={git.contributors.length} />
        <StatTile
          label="Last commit"
          text={formatRelative(git.lastCommitAt)}
          hint={formatDate(git.lastCommitAt)}
        />
        <StatTile
          label="First commit"
          text={formatDate(git.firstCommitAt)}
          hint={git.firstCommitAt ? formatRelative(git.firstCommitAt) : undefined}
        />
      </section>

      {(code.truncated || disk.truncated) && (
        <div className="notice">
          {code.truncated && 'Code totals are partial because the scan reached its limit. '}
          {disk.truncated &&
            'Disk totals are partial because the scan reached its limit. The Files tab uses a separate scan.'}
        </div>
      )}

      {git.isRepo && (
        <section className="grid grid-2">
          <div className="panel">
            <div className="panel-header">
              <h2>
                <ActivityIcon size={16} className="panel-title-icon" />
                <span>Commit activity</span>
              </h2>
              <span className="meta">Author dates · hover a day</span>
            </div>
            <GitHubActivity
              contributions={toContributions(git.dailyCommits)}
              unit="commit"
              accent={HEAT_SCALE}
              showMonths
              className="w-full rounded-none bg-transparent p-0 dark:bg-transparent"
              style={{ width: '100%' }}
            />
          </div>
          <div className="panel">
            <div className="panel-header">
              <h2>
                <ActivityIcon size={16} className="panel-title-icon" />
                <span>Commits per month</span>
              </h2>
              <span className="meta">Last 12 months</span>
            </div>
            <MonthlyCommits dailyCommits={git.dailyCommits} />
          </div>
        </section>
      )}

      <section className="panel">
        <div className="panel-header">
          <h2>
            <ListIcon size={16} className="panel-title-icon" />
            <span>Languages</span>
          </h2>
          <span className="meta">
            {code.engine === 'scc' ? 'Counted with scc' : 'Built-in counter'} · by lines of code
          </span>
        </div>
        {code.languages.length === 0 ? (
          <p className="faint">No recognised source files.</p>
        ) : (
          <>
            <LanguageBar languages={code.languages} />
            <div className="table-wrap" style={{ marginTop: 14 }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>Language</th>
                    <th className="r">Files</th>
                    <th className="r">Code</th>
                    <th className="r">Comments</th>
                    <th className="r">Blank</th>
                    <th className="r">Complexity</th>
                    <th className="r">Size</th>
                  </tr>
                </thead>
                <tbody>
                  {code.languages.map((l) => (
                    <tr key={l.name}>
                      <td>
                        <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
                          <i
                            className="swatch"
                            style={{ background: colorOf.get(l.name) ?? 'var(--series-other)' }}
                          />
                          {l.name}
                        </span>
                      </td>
                      <td className="r">{formatNumber(l.files)}</td>
                      <td className="r">{formatNumber(l.code)}</td>
                      <td className="r">{formatNumber(l.comments)}</td>
                      <td className="r">{formatNumber(l.blanks)}</td>
                      <td className="r">{formatNumber(l.complexity)}</td>
                      <td className="r">{formatBytes(l.bytes)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      <section className="grid grid-2">
        <div className="panel">
          <div className="panel-header">
            <h2>
              <DriveIcon size={16} className="panel-title-icon" />
              <span>Size on disk by folder</span>
            </h2>
            <span className="meta">
              {git.isRepo && disk.gitBytes > 0 && `.git ${formatBytes(disk.gitBytes)} · `}
              top level
            </span>
          </div>
          <HorizontalBars
            rows={disk.topFolders.map((f) => ({
              label: f.name,
              value: f.bytes,
              hint: `${formatNumber(f.files)} files`,
            }))}
            format={formatBytes}
          />
        </div>
        <div className="panel">
          <div className="panel-header">
            <h2>
              <PageIcon size={16} className="panel-title-icon" />
              <span>Largest source files</span>
            </h2>
          </div>
          <ul className="list">
            {code.largestFiles.map((f) => (
              <li key={f.path}>
                <span className="mono truncate" style={{ flex: 1 }} title={f.path}>
                  {f.path}
                </span>
                <span className="faint num">{f.lines ? `${formatNumber(f.lines)} lines` : ''}</span>
                <span className="num" style={{ minWidth: 64, textAlign: 'right' }}>
                  {formatBytes(f.bytes)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {git.isRepo && (
        <section className="grid grid-2">
          <div className="panel">
            <div className="panel-header">
              <h2>
                <ClockIcon size={16} className="panel-title-icon" />
                <span>Recent commits</span>
              </h2>
            </div>
            <ul className="list">
              {git.recentCommits.map((c) => (
                <li key={c.hash}>
                  <code className="faint">{c.hash.slice(0, 7)}</code>
                  <span className="truncate" style={{ flex: 1 }} title={c.subject}>
                    {c.subject}
                  </span>
                  <span className="faint" style={{ fontSize: 12.5, whiteSpace: 'nowrap' }}>
                    {c.author} · {formatRelative(c.date)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <div className="panel">
            <div className="panel-header">
              <h2>
                <TeamIcon size={16} className="panel-title-icon" />
                <span>Contributors</span>
              </h2>
            </div>
            <HorizontalBars
              rows={git.contributors.map((c) => ({
                label: c.name,
                value: c.commits,
                hint: c.email,
              }))}
              format={(n) => `${formatNumber(n)} commits`}
            />
          </div>
        </section>
      )}
    </>
  );
}

/**
 * The project's web app is running (PM-309): the sidebar's globe, beside the name, as a link that
 * opens it in Preview (the first one when several run; the label names them all).
 */
function RunningAppLink({ projectId }: { projectId: number }) {
  const apps = useRunningApps().get(projectId);
  if (!apps?.length) return null;
  const label = `${runningAppsLabel(apps)}. Open in Preview`;
  return (
    <Link
      className="project-live"
      to={`/preview?preview=${apps[0]!.port}`}
      title={label}
      aria-label={label}
    >
      <GlobeIcon size={16} />
    </Link>
  );
}
