import { SERVER_NAME } from './onServer';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { Link, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router';
import type { ProjectTeam, SaidMatch } from '../../shared/team';
import { formatRelative } from './format';
import type { ProjectSummary } from '../../shared/types';
import { api } from './api';
import { InboxButton } from './components/InboxButton';
import { MobileTabBar } from './components/MobileTabBar';
import {
  allProjectsBoardHref,
  projectBoardId,
  sectionHref,
  sectionOf,
  useSectionMemory,
} from './sectionMemory';
import { ProjectSidebar } from './components/ProjectSidebar';
import { ScreenUseButton } from './components/ScreenUseButton';
import { ServerDown } from './components/ServerDown';
import { Safe } from './components/Safe';
import { ThemeSwitch } from './components/ThemeSwitch';
import {
  BoardIcon,
  ChannelIcon,
  FolderIcon,
  FoldersIcon,
  MenuIcon,
  MessageIcon,
  MonitorIcon,
  SearchIcon,
  SettingsIcon,
  StoreIcon,
  TeamIcon,
} from './components/icons';
import { AgentAvatar } from './team/AgentAvatar';
import { RememberLastPage } from './lastPage';
import { useProjectHref } from './projectTabs';
import { installShortcuts, loadShortcuts } from './shortcuts';
import { teamApi } from './team/teamApi';
import {
  loadBoardPage,
  loadBotsPage,
  loadMarketplacePage,
  loadPreviewPage,
  loadProjectPage,
  loadProjectsPage,
  loadSettingsPage,
  loadWorkspacePage,
  prefetchRoute,
  preloadPrimaryRoutes,
} from './routeLoaders';

const ProjectsPage = lazy(() => loadProjectsPage().then((m) => ({ default: m.ProjectsPage })));
const ProjectPage = lazy(() => loadProjectPage().then((m) => ({ default: m.ProjectPage })));
const BoardPage = lazy(() => loadBoardPage().then((m) => ({ default: m.BoardPage })));
const BotsPage = lazy(() => loadBotsPage().then((m) => ({ default: m.BotsPage })));
const WorkspacePage = lazy(() => loadWorkspacePage().then((m) => ({ default: m.WorkspacePage })));
const PreviewPage = lazy(() => loadPreviewPage().then((m) => ({ default: m.PreviewPage })));
const MarketplacePage = lazy(() =>
  loadMarketplacePage().then((m) => ({ default: m.MarketplacePage })),
);
const SettingsPage = lazy(() => loadSettingsPage().then((m) => ({ default: m.SettingsPage })));

const PHONE_QUERY = '(max-width: 768px)';
/** Icons in the guide are 24px; the 16px viewBox needs a thinner stroke at that size. */
const GUIDE_ICON = { size: 24, strokeWidth: 1.15 };

/**
 * The slim menu is the same on every page. The menu button opens it over the page with the project
 * list, and any navigation closes it again.
 */
function useGuide(button: RefObject<HTMLButtonElement | null>) {
  const location = useLocation();
  // Tied to the history entry it was opened on, so any navigation closes it.
  const [drawerKey, setDrawerKey] = useState<string | null>(null);
  const drawer = drawerKey === location.key;

  useEffect(() => {
    if (!window.matchMedia) return;
    const phone = window.matchMedia(PHONE_QUERY);
    const close = () => setDrawerKey(null);
    phone.addEventListener('change', close);
    return () => phone.removeEventListener('change', close);
  }, []);

  useEffect(() => {
    if (!drawer) return;
    document.querySelector<HTMLElement>('.guide-nav a')?.focus();
    const onKey = (e: KeyboardEvent) => {
      // Menus and dialogs inside the drawer claim their own Esc first.
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if ((e.target as Element).closest?.('dialog')) return;
      setDrawerKey(null);
      button.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawer, button]);

  return {
    drawer,
    toggle: () => setDrawerKey(drawer ? null : location.key),
    close: () => {
      setDrawerKey(null);
      button.current?.focus();
    },
    dismiss: () => setDrawerKey(null),
  };
}

interface Found {
  key: string;
  label: string;
  detail: string;
  href: string;
  icon: ReactNode;
}

/** The masthead search: finds a bot or a project by name and opens it. */
function Search({ asked, onDone }: { asked: boolean; onDone: () => void }) {
  // On a phone the box is there only while it is used.
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (asked) input.current?.focus();
  }, [asked]);
  const navigate = useNavigate();
  const hrefFor = useProjectHref();
  const listId = useId();
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [teams, setTeams] = useState<ProjectTeam[]>([]);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState('');
  const [said, setSaid] = useState<{ q: string; found: SaidMatch[] } | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const q = query.trim().toLowerCase();
  const has = (...words: string[]) => words.some((w) => w.toLowerCase().includes(q));
  const matches: Found[] = q
    ? [
        ...teams.flatMap((team) =>
          team.agents
            .filter((a) => has(a.name, a.title))
            .map((a) => ({
              key: `bot-${a.id}`,
              label: a.name,
              detail: `Bot in ${team.projectName}`,
              href: `/bots?chat=${a.threads.find((t) => t.main)!.id}`,
              icon: (
                <AgentAvatar
                  id={a.id}
                  size={20}
                  avatar={a.avatar}
                  image={a.avatarImage}
                  color={a.color}
                />
              ),
            })),
        ),
        ...teams.flatMap((team) =>
          team.rooms
            .filter((r) => has(r.name))
            .map((r) => ({
              key: `room-${r.id}`,
              label: r.name,
              detail: `Channel in ${team.projectName}`,
              href: `/bots?chat=c${r.id}`,
              icon: <ChannelIcon size={16} />,
            })),
        ),
        ...(projects ?? [])
          .filter((p) => has(p.name, p.path))
          .map((p) => ({
            key: `project-${p.id}`,
            label: p.name,
            detail: p.path,
            href: hrefFor(p.id),
            icon: <FolderIcon size={16} />,
          })),
      ].slice(0, 8)
    : [];
  // Names first: they are what most searches are for.
  if (said?.q === q)
    matches.push(
      ...said.found.map((m) => ({
        key: `said-${m.message}-${m.who ?? ''}`,
        label: `${m.who ?? 'You'}: ${m.text}`,
        detail: `${m.where} in ${m.project}, ${formatRelative(m.at)}`,
        href: `/bots?chat=${m.room === null ? m.thread : `c${m.room}`}&message=${m.message}`,
        icon: <MessageIcon size={16} />,
      })),
    );
  const looking = q.length > 1 && said?.q !== q;
  useEffect(() => {
    if (q.length < 2) return;
    let here = true;
    const timer = setTimeout(
      () =>
        teamApi.search(q).then(
          (found) => here && setSaid({ q, found }),
          () => here && setSaid({ q, found: [] }),
        ),
      200,
    );
    return () => {
      here = false;
      clearTimeout(timer);
    };
  }, [q]);
  const shown = open && q !== '';

  // Read on focus, not polled: the sidebar already follows the list, and this is only a jump box.
  const load = () => {
    setOpen(true);
    setFailed(false);
    api.listProjects().then(setProjects, () => setFailed(true));
    // Projects can still be found without them.
    teamApi.teams().then(setTeams, () => undefined);
  };
  const go = (index: number) => {
    const found = matches[index];
    if (!found) return;
    setQuery('');
    setOpen(false);
    onDone();
    navigate(found.href);
  };

  return (
    <form
      className="masthead-search"
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        go(active);
      }}
    >
      <div className="search-box">
        <input
          type="text"
          role="combobox"
          aria-label="Search bots, projects and messages"
          aria-expanded={shown}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={shown && matches[active] ? `${listId}-${active}` : undefined}
          autoComplete="off"
          enterKeyHint="go"
          placeholder="Search"
          value={query}
          onFocus={load}
          ref={input}
          onBlur={() => {
            setOpen(false);
            onDone();
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              setOpen(true);
              const step = e.key === 'ArrowDown' ? 1 : -1;
              setActive((i) => (matches.length ? (i + step + matches.length) % matches.length : 0));
            } else if (e.key === 'Escape') {
              // First Esc closes the list, the next clears the box.
              e.preventDefault();
              if (shown) setOpen(false);
              else {
                setQuery('');
                onDone();
              }
            }
          }}
        />
        <button type="submit" className="search-go" aria-label="Open the first match">
          <SearchIcon size={20} strokeWidth={1.3} />
        </button>
      </div>
      <ul
        className="search-results"
        id={listId}
        role="listbox"
        aria-label="Matches"
        hidden={!shown}
      >
        {matches.map((found, i) => (
          <li
            key={found.key}
            id={`${listId}-${i}`}
            role="option"
            aria-selected={i === active}
            // Before blur, which would close the list under the pointer.
            onPointerDown={(e) => e.preventDefault()}
            onPointerMove={() => setActive(i)}
            onClick={() => go(i)}
          >
            {found.icon}
            <span className="search-label truncate">{found.label}</span>
            <span className="search-path truncate">{found.detail}</span>
          </li>
        ))}
        {matches.length === 0 && (
          <li className="search-empty" role="presentation">
            {failed
              ? 'Could not load the project list.'
              : projects === null || looking
                ? 'Loading…'
                : `Nothing matches “${query.trim()}”`}
          </li>
        )}
      </ul>
    </form>
  );
}

export function App() {
  const location = useLocation();
  // A project's Board tab is part of Board: its menu is highlighted, and it leads to every
  // project's board from there.
  const onProjectBoard = projectBoardId(location.pathname, location.search) !== null;
  const homeActive = sectionOf(location.pathname) === '/' && !onProjectBoard;
  const menuButton = useRef<HTMLButtonElement>(null);
  const guide = useGuide(menuButton);
  const [searching, setSearching] = useState(false);
  const endSearch = useCallback(() => setSearching(false), []);
  // Each section reopens where it was left, scroll position included (PM-72).
  useSectionMemory();
  // Keyboard shortcuts (Settings > Keyboard shortcuts) work on every page (PM-244).
  useEffect(() => {
    installShortcuts();
    loadShortcuts();
  }, []);
  useEffect(() => preloadPrimaryRoutes(), []);
  return (
    <>
      <RememberLastPage />
      <header className={`topbar${searching ? ' is-searching' : ''}`}>
        <div className="topbar-start">
          <button
            ref={menuButton}
            type="button"
            className="icon-round menu-button"
            aria-label="Menu"
            aria-controls="guide"
            aria-expanded={guide.drawer}
            onClick={guide.toggle}
          >
            <MenuIcon size={24} strokeWidth={1.1} />
          </button>
          <Link
            to="/bots"
            className="brand"
            aria-label="ProjectBot"
            onPointerEnter={() => prefetchRoute(loadBotsPage)}
            onFocus={() => prefetchRoute(loadBotsPage)}
          >
            <img src="/favicon.svg" alt="" />
            <span>ProjectBot</span>
          </Link>
          {SERVER_NAME && (
            <span className="on-server truncate" title="This ProjectBot runs on a server">
              {SERVER_NAME}
            </span>
          )}
        </div>
        <Search asked={searching} onDone={endSearch} />
        <div className="topbar-right">
          <button
            type="button"
            className="icon-round search-open"
            aria-label="Search"
            title="Search"
            onClick={() => setSearching(true)}
          >
            <SearchIcon size={22} strokeWidth={1.3} />
          </button>
          <InboxButton />
          <ThemeSwitch />
          <NavLink
            to={sectionHref('/settings')}
            aria-label="Settings"
            title="Settings"
            onPointerEnter={() => prefetchRoute(loadSettingsPage)}
            onFocus={() => prefetchRoute(loadSettingsPage)}
            className={({ isActive }) => `icon-round${isActive ? ' is-active' : ''}`}
          >
            <SettingsIcon size={22} strokeWidth={1.2} />
          </NavLink>
        </div>
      </header>
      <ServerDown />
      <div className={`app-shell${guide.drawer ? ' has-drawer' : ''}`}>
        <div id="guide" className={`guide ${guide.drawer ? 'is-drawer' : 'is-mini'}`}>
          {/* The phone's tab bar begins with the same three. Every entry opens a page. */}
          <nav className="guide-nav" aria-label="Primary">
            <NavLink
              to="/bots"
              onPointerEnter={() => prefetchRoute(loadBotsPage)}
              onFocus={() => prefetchRoute(loadBotsPage)}
              className={({ isActive }) => (isActive ? 'is-active' : '')}
            >
              <TeamIcon {...GUIDE_ICON} />
              <span>Bots</span>
            </NavLink>
            <NavLink
              to="/"
              onPointerEnter={() => prefetchRoute(loadProjectsPage)}
              onFocus={() => prefetchRoute(loadProjectsPage)}
              className={() => (homeActive ? 'is-active' : '')}
            >
              <FoldersIcon {...GUIDE_ICON} />
              <span>Projects</span>
            </NavLink>
            <NavLink
              to={onProjectBoard ? allProjectsBoardHref() : sectionHref('/board')}
              onPointerEnter={() => prefetchRoute(loadBoardPage)}
              onFocus={() => prefetchRoute(loadBoardPage)}
              className={({ isActive }) => (isActive || onProjectBoard ? 'is-active' : '')}
            >
              <BoardIcon {...GUIDE_ICON} />
              <span>Board</span>
            </NavLink>
            <NavLink
              to={sectionHref('/preview')}
              onPointerEnter={() => prefetchRoute(loadPreviewPage)}
              onFocus={() => prefetchRoute(loadPreviewPage)}
              className={({ isActive }) => (isActive ? 'is-active' : '')}
            >
              <MonitorIcon {...GUIDE_ICON} />
              <span>Preview</span>
            </NavLink>
            <NavLink
              to={sectionHref('/marketplace')}
              onPointerEnter={() => prefetchRoute(loadMarketplacePage)}
              onFocus={() => prefetchRoute(loadMarketplacePage)}
              className={({ isActive }) => (isActive ? 'is-active' : '')}
            >
              <StoreIcon {...GUIDE_ICON} />
              <span>Marketplace</span>
            </NavLink>
            <ScreenUseButton />
          </nav>
          {/* Mounted while hidden too: it owns the shortcuts that step through projects. The
              terminals page has its own list to step through. */}
          {(guide.drawer || location.pathname !== '/workspace') && (
            <Safe>
              <ProjectSidebar onNavigate={guide.dismiss} />
            </Safe>
          )}
        </div>
        {guide.drawer && <div className="guide-scrim" aria-hidden="true" onClick={guide.close} />}
        <div className="app-main" inert={guide.drawer}>
          <Safe page at={location.pathname}>
            <Suspense fallback={<main className="page" aria-busy="true" />}>
              <Routes>
                <Route path="/" element={<ProjectsPage />} />
                <Route path="/board" element={<BoardPage />} />
                <Route path="/projects/:id" element={<ProjectPage />} />
                <Route path="/bots" element={<BotsPage />} />
                <Route path="/workspace" element={<WorkspacePage />} />
                <Route path="/preview" element={<PreviewPage />} />
                <Route path="/marketplace" element={<MarketplacePage />} />
                <Route path="/settings" element={<SettingsPage />} />
                <Route
                  path="*"
                  element={
                    <main className="page">
                      <div className="empty">
                        <h2>Page not found</h2>
                        <Link to="/">Back to projects</Link>
                      </div>
                    </main>
                  }
                />
              </Routes>
            </Suspense>
          </Safe>
        </div>
      </div>
      <MobileTabBar />
    </>
  );
}
