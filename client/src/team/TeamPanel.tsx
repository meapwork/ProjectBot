import { isNoAnswer } from '../lib/ask';
import { compareNames } from '../../../shared/names';
import { ProjectOfChat } from '../components/namedFiles';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import type { Room } from '../../../shared/rooms';
import { botsBeside, type ProjectTeam, type TeamAgent } from '../../../shared/team';
import { api } from '../api';
import { ConfirmDelete } from '../components/ConfirmDelete';
import { ContextMenu, type ContextMenuItem } from '../components/ContextMenu';
import { Dropdown } from '../components/Dropdown';
import {
  ActivityIcon,
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowUpIcon,
  ChannelIcon,
  ChevronRightIcon,
  ClockIcon,
  ExternalLinkIcon,
  EyeIcon,
  EyeOffIcon,
  FolderIcon,
  KeyIcon,
  MoreVerticalIcon,
  PencilIcon,
  PinIcon,
  PlugIcon,
  PlusIcon,
  SearchIcon,
  ShieldIcon,
  SidebarIcon,
  SkillIcon,
  SubagentIcon,
  TrashIcon,
} from '../components/icons';
import { SkillsPanel } from './SkillsPanel';
import { SpecialistsPanel } from '../components/SpecialistsPanel';
import { Safe } from '../components/Safe';
import { addStarterSubagents } from '../components/starterSubagents';
import { keepSame } from '../lib/keepSame';
import { serialPoll } from '../lib/serialPoll';
import { AgentDialog, blank, STARTERS } from './AgentDialog';
import { BotFolder } from './BotFolder';
import { BotFolderDialog } from './BotFolderDialog';
import { AgentRow } from './AgentRow';
import { RulesDialog } from './BotRules';
import { Activity, Conversation } from './Conversation';
import { RoomDialog } from './RoomDialog';
import { RoomRow, RoomView } from './RoomView';
import { RoutinesPanel } from './RoutinesPanel';
import { teamApi } from './teamApi';
import workshop from '../assets/workshop.webp';
import { ToolsPanel } from './ToolsPanel';
import { SaveSignIn, VaultPanel } from './VaultPanel';
import { useProjectNames } from './useProjectNames';
import './team.css';

// Needed once in a while, so not loaded with the page.
const AddProjectDialog = lazy(() =>
  import('../components/AddProjectDialog').then((m) => ({ default: m.AddProjectDialog })),
);

const POLL_MS = 1500;
/** Shown at once when the page is opened again. */
const cache = new Map<number | null, ProjectTeam[]>();

/** What one project's bots have besides their conversations. */
const VIEWS = ['routines', 'activity', 'specialists', 'vault', 'tools', 'skills'] as const;
type View = (typeof VIEWS)[number];
const VIEW_NAMES: Record<View, string> = {
  routines: 'Routines',
  activity: 'Team activity',
  specialists: 'Subagents',
  vault: 'Vault',
  tools: 'Tools and other apps',
  skills: 'Skills',
};
type ProjectCommand = View | 'new' | 'channel' | 'rules' | 'open';

/** In the address a thread is its number, and a channel "c" with its number. */
const roomKey = (id: number) => `c${id}`;

const needsAttention = (agent: TeamAgent, reading?: number) =>
  agent.threads.some(
    (t) => !t.archived && (t.state === 'needs-you' || (t.unread > 0 && t.id !== reading)),
  );

const agentUnread = (agent: TeamAgent, reading?: number) =>
  agent.threads.reduce((n, t) => n + (!t.archived && t.id !== reading ? t.unread : 0), 0);

const agentNeedsYou = (agent: TeamAgent) =>
  agent.threads.some((t) => !t.archived && t.state === 'needs-you');

/** A hidden bot comes back into the list for as long as it wants something. */
const isPutAway = (agent: TeamAgent, reading?: number) =>
  agent.place === 'hidden' && !needsAttention(agent, reading);

const LIST_HIDDEN_KEY = 'pb.team.listHidden';
type ListFilter = 'all' | 'unread' | 'needs-you';
type RowMenu =
  | { kind: 'agent'; agent: TeamAgent; team: ProjectTeam; x: number; y: number }
  | { kind: 'room'; room: Room; x: number; y: number };
type AgentRowCommand = 'new' | 'pin' | 'folder' | 'up' | 'down' | 'edit' | 'hide';
type RoomRowCommand = 'edit' | 'delete';

function readListHidden(): boolean {
  try {
    return localStorage.getItem(LIST_HIDDEN_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * The bots as a chat app: who there is on the left, one conversation on the right. It shows one
 * project, or with `projectId` null every project that has bots.
 */
export function TeamPanel({ projectId, visible }: { projectId: number | null; visible: boolean }) {
  const [signIn, setSignIn] = useState<{
    projectId: number;
    agentId: number;
    threadId: number;
    url: string;
  } | null>(null);
  const [teams, setTeams] = useState<ProjectTeam[] | null>(cache.get(projectId) ?? null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<{ agent: TeamAgent | null; projectId: number } | null>(
    null,
  );
  const [roomDialog, setRoomDialog] = useState<{ room: Room | null; projectId: number } | null>(
    null,
  );
  const [rules, setRules] = useState<number | null>(null);
  const [starting, setStarting] = useState(false);
  const [listFilter, setListFilter] = useState<ListFilter>('all');
  const [showFilter, setShowFilter] = useState(false);
  const [filterQuery, setFilterQuery] = useState('');
  const [listHidden, setListHiddenState] = useState(readListHidden);
  const [rowMenu, setRowMenu] = useState<RowMenu | null>(null);
  const [folderFor, setFolderFor] = useState<{ agent: TeamAgent; team: ProjectTeam } | null>(null);
  const [deletingRoom, setDeletingRoom] = useState<Room | null>(null);
  const filterInput = useRef<HTMLInputElement>(null);
  const filterToggle = useRef<HTMLButtonElement>(null);
  const closeRowMenu = useCallback(() => setRowMenu(null), []);
  const setListHidden = (next: boolean) => {
    setListHiddenState(next);
    try {
      if (next) localStorage.setItem(LIST_HIDDEN_KEY, '1');
      else localStorage.removeItem(LIST_HIDDEN_KEY);
    } catch {
      // Storage blocked: lasts as long as the page.
    }
  };
  useEffect(() => {
    if (showFilter) filterInput.current?.focus();
  }, [showFilter]);
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();

  const load = useCallback(async () => {
    try {
      const read =
        projectId === null
          ? await teamApi.teams()
          : await Promise.all([teamApi.team(projectId), teamApi.rooms(projectId)]).then(
              ([agents, rooms]) => [{ projectId, projectName: '', agents, rooms }],
            );
      const now = keepSame(cache.get(projectId), read);
      cache.set(projectId, now);
      setTeams(now);
      setError('');
    } catch (e) {
      // The bar at the top says that already.
      if (!isNoAnswer(e)) setError((e as Error).message);
    }
  }, [projectId]);
  useEffect(() => {
    if (!visible) return;
    return serialPoll(load, POLL_MS, { pauseWhenHidden: true });
  }, [visible, load]);

  /** Three bots that already know how to share work, on a CLI this computer has. */
  const startTeam = async (project: number) => {
    setStarting(true);
    try {
      const installed = (await api.listProviders()).filter((p) => p.available).map((p) => p.id);
      const model = await teamApi.newBotModel();
      if (!model) throw new Error('No AI tool is installed yet. Open Settings to add one.');
      for (const { name, title, instructions } of STARTERS)
        await teamApi.createAgent(project, {
          ...blank,
          name,
          title,
          instructions,
          targets: [model],
        });
      // The bots are ready to talk to; the subagents may take a moment longer.
      await load();
      setStarting(false);
      await addStarterSubagents(project, installed);
    } catch (e) {
      setError((e as Error).message);
    }
    await load();
    setStarting(false);
  };

  const wanted = params.get('chat');
  const find = Number(params.get('message')) || null;
  const [kept, setKept] = useState<number | null>(null);
  const view = VIEWS.find((v) => v === wanted);
  // The keyboard goes along into a view, and back to what opened it.
  const root = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const before = useRef(view);
  useEffect(() => {
    if (before.current === view) return;
    before.current = view;
    if (view) {
      const panel = root.current?.querySelector<HTMLElement>('.team-chat');
      if (panel) panel.tabIndex = -1;
      panel?.focus({ preventScroll: true });
    } else if (wanted === null && opener.current) {
      // A bot's own menu was drawn again, and on a phone only the list is there now.
      const label = opener.current.getAttribute('aria-label');
      const buttons = [...(root.current?.querySelectorAll<HTMLElement>('button') ?? [])].filter(
        (b) => b.checkVisibility?.() ?? true,
      );
      (
        buttons.find((b) => b === opener.current) ??
        buttons.find((b) => label && b.getAttribute('aria-label') === label) ??
        buttons.find((b) => b.getAttribute('aria-current')) ??
        buttons[0]
      )?.focus();
    }
  }, [view, wanted]);
  /** A thread, one of a project's other views, or nothing: the list on a phone. */
  const open = (
    target: { thread: number } | { room: number } | { view: View; projectId: number } | null,
  ) => {
    setParams((now) => {
      const next = new URLSearchParams(now);
      next.delete('chat');
      next.delete('in');
      next.delete('message');
      if (target && 'thread' in target) next.set('chat', String(target.thread));
      else if (target && 'room' in target) next.set('chat', roomKey(target.room));
      else if (target) {
        next.set('chat', target.view);
        if (projectId === null) next.set('in', String(target.projectId));
      }
      return next;
    });
  };
  const openThread = (thread: number) => open({ thread });
  const saveSignIn = (projectId: number) => (agentId: number, threadId: number, url: string) =>
    setSignIn({ projectId, agentId, threadId, url });

  const agents = (teams ?? []).flatMap((team) => team.agents);
  const all = agents.flatMap((agent) => agent.threads.map((thread) => ({ agent, thread })));
  const rooms = (teams ?? []).flatMap((team) => team.rooms);
  const room = rooms.find((r) => roomKey(r.id) === wanted);
  const viewOf = projectId ?? Number(params.get('in'));
  const chosen = all.find((x) => String(x.thread.id) === wanted);
  // On a wide window something is always open: what was said last. A phone starts at the list. It stays
  // the same one until the owner picks another: bots at work would move it under their hands.
  const latest = all
    .filter((x) => !x.thread.archived && !isPutAway(x.agent))
    .reduce<(typeof all)[number] | undefined>(
      (best, x) => (!best || (x.thread.last?.at ?? '') > (best.thread.last?.at ?? '') ? x : best),
      undefined,
    );
  // A phone shows the list alone. A conversation behind it would count as read.
  const beside = !window.matchMedia?.('(max-width: 768px)').matches;
  const first = all.find((x) => x.thread.id === kept && !x.thread.archived) ?? latest;
  const shown =
    view || room ? undefined : (chosen ?? (wanted === null && beside ? first : undefined));
  const keep = wanted === null ? (first?.thread.id ?? null) : null;
  if (keep !== kept) setKept(keep);

  if (!teams)
    return error ? (
      <div className="error-banner" role="alert">
        {error}
      </div>
    ) : (
      <div className="team skeleton" aria-busy="true" aria-label="Loading bots" />
    );

  const pick = (command: ProjectCommand, project: number) => {
    if (command === 'new') setEditing({ agent: null, projectId: project });
    else if (command === 'channel') setRoomDialog({ room: null, projectId: project });
    else if (command === 'rules') setRules(project);
    else if (command === 'open') void navigate(`/projects/${project}?tab=overview`);
    else open({ view: command, projectId: project });
  };
  const row = (team: ProjectTeam) => (agent: TeamAgent) => (
    <li key={agent.id}>
      <AgentRow
        agent={agent}
        current={shown?.agent.id === agent.id}
        reading={shown?.thread.id}
        onOpen={openThread}
        onContextMenu={(e) => {
          e.preventDefault();
          setRowMenu({ kind: 'agent', agent, team, x: e.clientX, y: e.clientY });
        }}
      />
    </li>
  );
  const roomItem = (r: Room) => (
    <li key={roomKey(r.id)}>
      <RoomRow
        room={r}
        current={r === room}
        onOpen={() => open({ room: r.id })}
        onContextMenu={(e) => {
          e.preventDefault();
          setRowMenu({ kind: 'room', room: r, x: e.clientX, y: e.clientY });
        }}
      />
    </li>
  );

  const unreadCount =
    agents.filter((a) => agentUnread(a, shown?.thread.id) > 0).length +
    rooms.filter((r) => r !== room && r.unread > 0).length;
  const needsYouCount =
    agents.filter(agentNeedsYou).length + rooms.filter((r) => r.needsYou).length;
  const activeFilter: ListFilter =
    listFilter === 'needs-you' && needsYouCount === 0 ? 'all' : listFilter;
  const needle = filterQuery.trim().toLowerCase();
  const isFiltering = activeFilter !== 'all' || needle !== '';

  const agentMatches = (agent: TeamAgent, projectName: string) => {
    if (activeFilter === 'unread' && agentUnread(agent, shown?.thread.id) === 0) return false;
    if (activeFilter === 'needs-you' && !agentNeedsYou(agent)) return false;
    if (!needle) return true;
    return `${agent.name} ${agent.title} ${agent.folder ?? ''} ${projectName}`
      .toLowerCase()
      .includes(needle);
  };
  const roomMatches = (r: Room, projectName: string) => {
    if (activeFilter === 'unread' && (r === room || r.unread === 0)) return false;
    if (activeFilter === 'needs-you' && !r.needsYou) return false;
    if (!needle) return true;
    return `${r.name} ${r.purpose} ${r.members.map((m) => m.name).join(' ')} ${projectName}`
      .toLowerCase()
      .includes(needle);
  };

  const list = (team: ProjectTeam) => {
    const renderRow = row(team);
    if (isFiltering) {
      const matchedRooms = team.rooms.filter((r) => roomMatches(r, team.projectName));
      const matchedAgents = team.agents.filter((a) => agentMatches(a, team.projectName));
      if (!matchedRooms.length && !matchedAgents.length) return null;
      return (
        <ul>
          {matchedRooms.map(roomItem)}
          {matchedAgents.map(renderRow)}
        </ul>
      );
    }
    const hidden = team.agents.filter((a) => isPutAway(a, shown?.thread.id));
    const pinned = team.agents.filter((a) => a.place === 'pinned');
    const others = team.agents.filter((a) => a.place !== 'pinned' && !hidden.includes(a));
    const folders = new Map<string, TeamAgent[]>();
    const loose = others.filter((a) => {
      if (!a.folder || needsAttention(a, shown?.thread.id)) return true;
      const group = folders.get(a.folder) ?? [];
      group.push(a);
      folders.set(a.folder, group);
      return false;
    });
    const separatePinned = pinned.length > 0 && team.rooms.length + loose.length + folders.size > 0;
    return (
      <>
        {separatePinned && <ul className="team-pinned-list">{pinned.map(renderRow)}</ul>}
        <ul>
          {!separatePinned && pinned.map(renderRow)}
          {team.rooms.map(roomItem)}
          {loose.map(renderRow)}
        </ul>
        {[...folders]
          .sort(([a], [b]) => compareNames(a, b))
          .map(([folder, members]) => (
            <BotFolder key={folder} projectId={team.projectId} name={folder} count={members.length}>
              {members.map(renderRow)}
            </BotFolder>
          ))}
        {hidden.length > 0 && (
          <details className="team-hidden" open={hidden.some((a) => a.id === shown?.agent.id)}>
            <summary>
              <ChevronRightIcon size={14} className="changes-chevron" />
              <EyeOffIcon size={14} />
              <span>Hidden ({hidden.length})</span>
            </summary>
            <ul>{hidden.map(renderRow)}</ul>
          </details>
        )}
      </>
    );
  };

  const singleGroup = projectId !== null ? list(teams[0]!) : null;
  const renderedGroups =
    projectId !== null
      ? []
      : teams.flatMap((team) => {
          const content = list(team);
          if (!content) return [];
          return [
            <section key={team.projectId} aria-label={team.projectName}>
              <div className="team-group-head">
                <h3>
                  <Link
                    to={`/projects/${team.projectId}?tab=board`}
                    title={`Open the board of ${team.projectName}`}
                  >
                    {team.projectName}
                  </Link>
                </h3>
                <ProjectMenu
                  name={team.projectName}
                  channels={team.agents.length > 1}
                  all
                  onPick={(command) => pick(command, team.projectId)}
                />
              </div>
              {content}
            </section>,
          ];
        });
  const hasGroups = projectId !== null ? singleGroup !== null : renderedGroups.length > 0;

  const backToBots = (
    <button
      type="button"
      className="icon-round team-back"
      aria-label="Back to bots"
      onClick={() => open(null)}
    >
      <ArrowLeftIcon />
    </button>
  );
  const showListButton = listHidden ? (
    <button
      type="button"
      className="icon-round team-list-toggle"
      aria-label="Show bot list"
      title="Show bot list"
      onClick={() => setListHidden(false)}
    >
      <SidebarIcon size={18} />
    </button>
  ) : null;
  const viewBack = (
    <>
      {backToBots}
      {showListButton}
    </>
  );
  const hasAny = agents.length + rooms.length > 0;
  const rowAct = async (action: () => Promise<unknown>) => {
    try {
      await action();
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <>
      <div
        ref={root}
        onFocus={(e) => {
          if (!view) opener.current = e.target;
        }}
        className={`team${wanted === null ? '' : ' has-open'}${agents.length || view ? '' : ' is-empty'}${listHidden && (agents.length > 0 || !!view) ? ' is-list-hidden' : ''}`}
      >
        <aside className="team-list" aria-label="Bots">
          <div className="team-list-head">
            <h2>Bots</h2>
            {hasAny && (
              <>
                <button
                  ref={filterToggle}
                  type="button"
                  className={`icon-round${showFilter || filterQuery ? ' is-active' : ''}`}
                  aria-label="Filter bots"
                  title="Filter bots and channels"
                  aria-pressed={showFilter}
                  onClick={() => {
                    if (showFilter) {
                      setShowFilter(false);
                      setFilterQuery('');
                    } else setShowFilter(true);
                  }}
                >
                  <SearchIcon size={18} />
                </button>
                <button
                  type="button"
                  className="icon-round team-list-toggle"
                  aria-label="Hide bot list"
                  title="Hide bot list"
                  onClick={() => setListHidden(true)}
                >
                  <SidebarIcon size={18} />
                </button>
              </>
            )}
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() =>
                setEditing({
                  agent: null,
                  projectId: projectId ?? shown?.agent.projectId ?? teams[0]?.projectId ?? 0,
                })
              }
            >
              <PlusIcon size={14} /> New bot
            </button>
            {projectId !== null && (
              <ProjectMenu
                name="this project"
                channels={agents.length > 1}
                onPick={(command) => pick(command, projectId)}
              />
            )}
          </div>
          {hasAny && showFilter && (
            <div className="team-list-search">
              <input
                ref={filterInput}
                type="search"
                className="input"
                aria-label="Filter bots and channels"
                placeholder="Filter bots and channels"
                value={filterQuery}
                onChange={(e) => setFilterQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Escape') return;
                  e.preventDefault();
                  if (filterQuery) setFilterQuery('');
                  else {
                    setShowFilter(false);
                    filterToggle.current?.focus();
                  }
                }}
              />
            </div>
          )}
          {hasAny && (
            <div className="team-list-filters" role="group" aria-label="Filter bots">
              <button
                type="button"
                className="team-filter-chip"
                aria-pressed={activeFilter === 'all'}
                onClick={() => setListFilter('all')}
              >
                All
              </button>
              <button
                type="button"
                className="team-filter-chip"
                aria-pressed={activeFilter === 'unread'}
                onClick={() => setListFilter('unread')}
              >
                <span>Unread</span>
                {unreadCount > 0 && <span className="team-filter-count">{unreadCount}</span>}
              </button>
              {needsYouCount > 0 && (
                <button
                  type="button"
                  className="team-filter-chip"
                  aria-pressed={activeFilter === 'needs-you'}
                  onClick={() => setListFilter('needs-you')}
                >
                  <span className="team-needs-dot" aria-hidden="true" />
                  <span>Needs you</span>
                  <span className="team-filter-count">{needsYouCount}</span>
                </button>
              )}
            </div>
          )}
          {error && (
            <div className="error-banner" role="alert">
              {error}
            </div>
          )}
          <div className="team-groups">
            {hasGroups
              ? projectId !== null
                ? singleGroup
                : renderedGroups
              : isFiltering && (
                  <div className="team-filter-empty">
                    <p>
                      {needle
                        ? `Nothing matches “${filterQuery.trim()}”.`
                        : activeFilter === 'unread'
                          ? 'No unread messages.'
                          : 'Nothing needs you right now.'}
                    </p>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        setListFilter('all');
                        setFilterQuery('');
                      }}
                    >
                      Show all
                    </button>
                  </div>
                )}
          </div>
        </aside>

        <Safe
          className="team-chat"
          at={view ? `${view}-${viewOf}` : room ? roomKey(room.id) : (shown?.thread.id ?? null)}
          back={{ label: 'Back to bots', onClick: () => open(null) }}
        >
          {view === 'activity' ? (
            <Activity
              key={viewOf}
              projectId={viewOf}
              visible={visible}
              onOpen={openThread}
              onBack={() => open(null)}
              showList={showListButton}
            />
          ) : view ? (
            <div
              className="team-chat team-specialists"
              key={`${view}-${viewOf}`}
              role="region"
              aria-label={VIEW_NAMES[view]}
            >
              {(view === 'vault' || view === 'tools') && (
                <div className="view-head">
                  {viewBack}
                  {view === 'vault' ? <KeyIcon size={16} /> : <PlugIcon size={16} />}
                  <strong>{VIEW_NAMES[view]}</strong>
                </div>
              )}
              {view === 'vault' ? (
                <VaultPanel
                  projectId={viewOf}
                  agents={agents.filter((a) => a.projectId === viewOf)}
                />
              ) : view === 'tools' ? (
                <ToolsPanel
                  projectId={viewOf}
                  agents={agents.filter((a) => a.projectId === viewOf)}
                  onVault={() => open({ view: 'vault', projectId: viewOf })}
                />
              ) : view === 'skills' ? (
                <SkillsPanel
                  back={viewBack}
                  projectId={viewOf}
                  agents={agents.filter((a) => a.projectId === viewOf)}
                />
              ) : view === 'routines' ? (
                <RoutinesPanel
                  back={viewBack}
                  projectId={viewOf}
                  agents={agents.filter((a) => a.projectId === viewOf)}
                  rooms={rooms.filter((r) => r.projectId === viewOf)}
                  onOpen={openThread}
                  onOpenRoom={(id) => open({ room: id })}
                />
              ) : (
                <SpecialistsPanel projectId={viewOf} back={viewBack} />
              )}
            </div>
          ) : room ? (
            <ProjectOfChat value={room.projectId}>
              <RoomView
                key={roomKey(room.id)}
                room={room}
                visible={visible}
                find={find}
                showList={showListButton}
                onEdit={() => setRoomDialog({ room, projectId: room.projectId })}
                onVault={() => open({ view: 'vault', projectId: room.projectId })}
                onSaveSignIn={saveSignIn(room.projectId)}
                onBack={() => open(null)}
                onChanged={load}
              />
            </ProjectOfChat>
          ) : shown ? (
            <ProjectOfChat value={shown.agent.projectId}>
              <Conversation
                key={shown.agent.id}
                agent={shown.agent}
                agents={agents.filter((a) => a.projectId === shown.agent.projectId)}
                thread={shown.thread}
                visible={visible}
                find={find}
                showList={showListButton}
                onSelectThread={openThread}
                onEdit={() => setEditing({ agent: shown.agent, projectId: shown.agent.projectId })}
                onVault={() => open({ view: 'vault', projectId: shown.agent.projectId })}
                onSaveSignIn={saveSignIn(shown.agent.projectId)}
                onTools={() => open({ view: 'tools', projectId: shown.agent.projectId })}
                onRoutines={() => open({ view: 'routines', projectId: shown.agent.projectId })}
                onBack={() => open(null)}
                onChanged={load}
              />
            </ProjectOfChat>
          ) : agents.length ? (
            <section className="team-chat team-welcome">
              <p>That conversation is gone.</p>
              <button type="button" className="btn" onClick={() => open(null)}>
                Show the latest one
              </button>
            </section>
          ) : (
            <Welcome
              busy={starting}
              projectId={projectId}
              onTeam={(project) => void startTeam(project)}
              onOwn={(project) => setEditing({ agent: null, projectId: project })}
            />
          )}
        </Safe>
      </div>

      {rowMenu?.kind === 'agent' &&
        (() => {
          const { agent: target, team, x, y } = rowMenu;
          const besideList = botsBeside(team.agents, target);
          const at = besideList.findIndex((a) => a.id === target.id);
          const items: ContextMenuItem<AgentRowCommand>[] = [
            { command: 'new', label: 'New thread', icon: <PlusIcon /> },
            {
              command: 'pin',
              label: target.place === 'pinned' ? 'Unpin' : 'Pin to the top',
              icon: <PinIcon />,
              divider: true,
            },
            { command: 'folder', label: 'Move to folder', icon: <FolderIcon /> },
            { command: 'up', label: 'Move up', icon: <ArrowUpIcon />, disabled: at <= 0 },
            {
              command: 'down',
              label: 'Move down',
              icon: <ArrowDownIcon />,
              disabled: at === besideList.length - 1,
            },
            {
              command: 'edit',
              label: `Edit ${target.name}`,
              icon: <PencilIcon />,
              divider: true,
            },
            {
              command: 'hide',
              label: target.place === 'hidden' ? 'Show in the list' : 'Hide from the list',
              icon: target.place === 'hidden' ? <EyeIcon /> : <EyeOffIcon />,
            },
          ];
          return (
            <ContextMenu
              x={x}
              y={y}
              items={items}
              label={`Actions for ${target.name}`}
              onPick={(command) => {
                setRowMenu(null);
                if (command === 'new')
                  void rowAct(async () => {
                    const { id } = await teamApi.createThread(target.id);
                    await load();
                    openThread(id);
                  });
                else if (command === 'pin' || command === 'hide') {
                  const place = command === 'pin' ? 'pinned' : 'hidden';
                  void rowAct(() =>
                    teamApi.setPlace(target.id, target.place === place ? null : place),
                  );
                } else if (command === 'folder') setFolderFor({ agent: target, team });
                else if (command === 'up' || command === 'down')
                  void rowAct(() => teamApi.move(target.id, command));
                else if (command === 'edit')
                  setEditing({ agent: target, projectId: target.projectId });
              }}
              onClose={closeRowMenu}
            />
          );
        })()}
      {rowMenu?.kind === 'room' && (
        <ContextMenu
          x={rowMenu.x}
          y={rowMenu.y}
          items={[
            {
              command: 'edit' as RoomRowCommand,
              label: 'Edit: name, bots and lead',
              icon: <PencilIcon />,
            },
            {
              command: 'delete' as RoomRowCommand,
              label: 'Delete this channel',
              icon: <TrashIcon />,
              danger: true,
              divider: true,
            },
          ]}
          label={`Actions for ${rowMenu.room.name}`}
          onPick={(command) => {
            const target = rowMenu.room;
            setRowMenu(null);
            if (command === 'edit') setRoomDialog({ room: target, projectId: target.projectId });
            else setDeletingRoom(target);
          }}
          onClose={closeRowMenu}
        />
      )}
      {folderFor && (
        <BotFolderDialog
          agent={folderFor.agent}
          agents={folderFor.team.agents}
          onChanged={load}
          onClose={() => setFolderFor(null)}
        />
      )}
      <ConfirmDelete
        hideTrigger
        open={deletingRoom !== null}
        onDismiss={() => setDeletingRoom(null)}
        label={deletingRoom ? `Delete ${deletingRoom.name}` : 'Delete channel'}
        heading={deletingRoom ? `Delete the channel ${deletingRoom.name}?` : 'Delete channel?'}
        message="What was said here and its routines are deleted, and open work is stopped. The bots, their own chats and the files they changed stay."
        onConfirm={async () => {
          if (!deletingRoom) return;
          await teamApi.deleteRoom(deletingRoom.id);
          if (room?.id === deletingRoom.id) open(null);
          await load();
        }}
      />

      {editing && (
        <AgentDialog
          projectId={editing.projectId}
          chooseProject={projectId === null && !editing.agent}
          agent={editing.agent}
          team={agents}
          onClose={() => setEditing(null)}
          onSaved={(agent) => {
            void load();
            if (!editing.agent) openThread(agent.threads[0]!.id);
          }}
        />
      )}
      {signIn && (
        <SaveSignIn
          {...signIn}
          agents={agents.filter((a) => a.projectId === signIn.projectId)}
          onClose={() => {
            setSignIn(null);
            void load();
          }}
        />
      )}
      {roomDialog && (
        <RoomDialog
          projectId={roomDialog.projectId}
          room={roomDialog.room}
          agents={agents.filter((a) => a.projectId === roomDialog.projectId)}
          onClose={() => setRoomDialog(null)}
          onSaved={(saved) => {
            void load();
            open({ room: saved.id });
          }}
        />
      )}
      {rules !== null && <RulesDialog projectId={rules} onClose={() => setRules(null)} />}
    </>
  );
}

/** What a project's bots share: routines, subagents, their rules and what they said. */
function ProjectMenu({
  name,
  channels,
  all,
  onPick,
}: {
  name: string;
  /** There are bots enough for one. */
  channels: boolean;
  /** In the list of every project: also what the project's own page has around the list. */
  all?: boolean;
  onPick: (command: ProjectCommand) => void;
}) {
  const [at, setAt] = useState<{ x: number; y: number; anchor: HTMLElement } | null>(null);
  const close = useCallback(() => setAt(null), []);
  const items: ContextMenuItem<ProjectCommand>[] = [
    ...(all ? [{ command: 'new' as const, label: 'New bot here', icon: <PlusIcon /> }] : []),
    ...(channels
      ? [
          {
            command: 'channel' as const,
            label: 'New channel',
            sub: 'One chat with several bots',
            icon: <ChannelIcon />,
          },
        ]
      : []),
    {
      command: 'routines',
      label: 'Routines',
      sub: 'Work that starts by itself',
      icon: <ClockIcon />,
      divider: channels,
    },
    { command: 'vault', label: 'Vault', sub: 'Website sign-ins and keys', icon: <KeyIcon /> },
    {
      command: 'tools',
      label: 'Tools and other apps',
      sub: 'Connect programs and services',
      icon: <PlugIcon />,
    },
    {
      command: 'skills',
      label: 'Skills',
      sub: 'How to do one kind of work',
      icon: <SkillIcon />,
    },
    {
      command: 'specialists',
      label: 'Subagents',
      sub: 'Helpers for one job, with backups',
      icon: <SubagentIcon />,
    },
    {
      command: 'activity',
      label: 'Team activity',
      sub: 'What bots said to each other',
      icon: <ActivityIcon />,
    },
    {
      command: 'rules',
      label: 'What bots may do',
      sub: 'Files, websites and each other',
      icon: <ShieldIcon />,
    },
    ...(all
      ? [
          {
            command: 'open' as const,
            label: 'Open the project',
            icon: <ExternalLinkIcon />,
            divider: true,
          },
        ]
      : []),
  ];
  return (
    <>
      <button
        type="button"
        className="icon-round"
        aria-label={`More for ${name}`}
        title="Channels, routines, vault, subagents and rules"
        aria-haspopup="menu"
        aria-expanded={at !== null}
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          setAt(at ? null : { x: box.right, y: box.bottom + 4, anchor: e.currentTarget });
        }}
      >
        <MoreVerticalIcon />
      </button>
      {at && (
        <ContextMenu
          x={at.x}
          y={at.y}
          anchor={at.anchor}
          items={items}
          label={`More for ${name}`}
          onPick={(command) => {
            setAt(null);
            onPick(command);
          }}
          onClose={close}
        />
      )}
    </>
  );
}

function Welcome({
  busy,
  projectId,
  onTeam,
  onOwn,
}: {
  busy: boolean;
  /** Null: the owner chooses the project here. */
  projectId: number | null;
  onTeam: (projectId: number) => void;
  onOwn: (projectId: number) => void;
}) {
  const projects = useProjectNames(projectId === null);
  const [adding, setAdding] = useState(false);
  const navigate = useNavigate();
  const [chosen, setChosen] = useState<number | null>(null);
  const project = projectId ?? chosen ?? projects?.[0]?.id ?? null;
  if (projectId === null && projects?.length === 0)
    return (
      <>
        <section className="team-chat team-welcome">
          <img className="team-welcome-art" src={workshop} alt="" width={1280} height={555} />
          <h2>Add your first project</h2>
          <p>A project is a folder on this computer. Your bots work in it.</p>
          <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}>
            <PlusIcon size={14} /> Add project
          </button>
        </section>
        {adding && (
          <Suspense fallback={null}>
            <AddProjectDialog
              open
              onClose={() => setAdding(false)}
              onAdded={(project) => void navigate(`/projects/${project.id}`)}
              onAddedMany={() => void navigate('/')}
            />
          </Suspense>
        )}
      </>
    );
  return (
    <section className="team-chat team-welcome">
      <img className="team-welcome-art" src={workshop} alt="" width={1280} height={555} />
      <h2>Meet your team</h2>
      <p>
        Tell one bot what you want. It gets help from the others and comes back with the answer.
      </p>
      {projectId === null && projects && project !== null && (
        <div className="field">
          <label>Which project should they work on?</label>
          <Dropdown
            label="Project"
            value={project}
            options={projects.map((p) => ({ value: p.id, label: p.name }))}
            onChange={setChosen}
          />
        </div>
      )}
      <button
        type="button"
        className="btn btn-primary"
        disabled={busy || project === null}
        onClick={() => onTeam(project!)}
      >
        {busy ? 'Setting up your team' : 'Start with a team of three'}
      </button>
      <ul>
        {STARTERS.map((s) => (
          <li key={s.name}>
            <strong>{s.name}</strong> {s.does}
          </li>
        ))}
      </ul>
      <button
        type="button"
        className="team-own"
        disabled={project === null}
        onClick={() => onOwn(project!)}
      >
        or make your own bot
      </button>
    </section>
  );
}
