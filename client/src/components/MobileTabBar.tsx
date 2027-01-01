import { NavLink, useLocation } from 'react-router';
import { BoardIcon, FoldersIcon, SettingsIcon, TeamIcon } from './icons';
import {
  loadBoardPage,
  loadBotsPage,
  loadProjectsPage,
  loadSettingsPage,
  prefetchRoute,
} from '../routeLoaders';
import { allProjectsBoardHref, projectBoardId, sectionHref, sectionOf } from '../sectionMemory';

/**
 * Bottom tab bar for phone widths (DESIGN.md, phone layout). Settings leads to Preview and Marketplace,
 * which wide windows have in their menu.
 */
export function MobileTabBar() {
  const { pathname, search } = useLocation();
  // A project's Board tab is part of Board (as in the guide).
  const onProjectBoard = projectBoardId(pathname, search) !== null;
  const section = onProjectBoard ? '/board' : sectionOf(pathname);
  const active = (...sections: string[]) => (sections.includes(section ?? '') ? 'is-active' : '');
  return (
    <nav className="tabbar" aria-label="Primary">
      <NavLink
        to="/bots"
        onPointerEnter={() => prefetchRoute(loadBotsPage)}
        onFocus={() => prefetchRoute(loadBotsPage)}
        className={() => active('/bots')}
      >
        <TeamIcon size={20} />
        <span>Bots</span>
      </NavLink>
      <NavLink
        to="/"
        onPointerEnter={() => prefetchRoute(loadProjectsPage)}
        onFocus={() => prefetchRoute(loadProjectsPage)}
        className={() => active('/')}
      >
        <FoldersIcon size={20} />
        <span>Projects</span>
      </NavLink>
      <NavLink
        to={onProjectBoard ? allProjectsBoardHref() : sectionHref('/board')}
        onPointerEnter={() => prefetchRoute(loadBoardPage)}
        onFocus={() => prefetchRoute(loadBoardPage)}
        className={() => active('/board')}
      >
        <BoardIcon size={20} />
        <span>Board</span>
      </NavLink>
      <NavLink
        to={sectionHref('/settings')}
        onPointerEnter={() => prefetchRoute(loadSettingsPage)}
        onFocus={() => prefetchRoute(loadSettingsPage)}
        className={() => active('/settings', '/preview', '/marketplace')}
      >
        <SettingsIcon size={20} />
        <span>Settings</span>
      </NavLink>
    </nav>
  );
}
