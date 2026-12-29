import { NavLink, useLocation } from 'react-router';
import { BoardIcon, FoldersIcon, SettingsIcon, TeamIcon } from './icons';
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
      <NavLink to="/bots" className={() => active('/bots')}>
        <TeamIcon size={20} />
        <span>Bots</span>
      </NavLink>
      <NavLink to="/" className={() => active('/')}>
        <FoldersIcon size={20} />
        <span>Projects</span>
      </NavLink>
      <NavLink
        to={onProjectBoard ? allProjectsBoardHref() : sectionHref('/board')}
        className={() => active('/board')}
      >
        <BoardIcon size={20} />
        <span>Board</span>
      </NavLink>
      <NavLink
        to={sectionHref('/settings')}
        className={() => active('/settings', '/preview', '/marketplace')}
      >
        <SettingsIcon size={20} />
        <span>Settings</span>
      </NavLink>
    </nav>
  );
}
