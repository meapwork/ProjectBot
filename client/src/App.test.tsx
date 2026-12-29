// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from './api';
import type { ProjectTeam } from '../../shared/team';
import { App } from './App';
import { teamApi } from './team/teamApi';

vi.mock('./components/ProjectSidebar', () => ({
  ProjectSidebar: () => <aside>Project sidebar</aside>,
}));
vi.mock('./components/MobileTabBar', () => ({ MobileTabBar: () => null }));
vi.mock('./components/ThemeSwitch', () => ({ ThemeSwitch: () => null }));
function Page({ name }: { name: string }) {
  const location = useLocation();
  return (
    <h1>
      {name}
      {location.search}
    </h1>
  );
}
vi.mock('./pages/ProjectsPage', () => ({ ProjectsPage: () => <Page name="Projects page" /> }));
vi.mock('./pages/ProjectPage', () => ({ ProjectPage: () => <Page name="Project page" /> }));
vi.mock('./pages/BoardPage', () => ({ BoardPage: () => <Page name="Board page" /> }));
vi.mock('./pages/BotsPage', () => ({ BotsPage: () => <Page name="Bots page" /> }));
vi.mock('./pages/WorkspacePage', () => ({ WorkspacePage: () => <Page name="Agents page" /> }));
vi.mock('./pages/SettingsPage', () => ({ SettingsPage: () => <Page name="Settings page" /> }));
afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each([
  ['/', 'Projects page', true],
  ['/projects/7?tab=agents', 'Project page?tab=agents', true],
  ['/board?project=7', 'Board page?project=7', true],
  ['/workspace?open=12', 'Agents page?open=12', false],
  ['/settings', 'Settings page', true],
])('loads direct route %s and preserves query/sidebar behavior', async (path, heading, sidebar) => {
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
  await screen.findByRole('heading', { name: heading });
  expect(!!screen.queryByText('Project sidebar')).toBe(sidebar);
  expect(screen.getByRole('navigation', { name: 'Primary' })).toBeTruthy();
});

it('keeps shell navigation working when switching deferred pages', async () => {
  render(
    <MemoryRouter>
      <App />
    </MemoryRouter>,
  );
  await screen.findByRole('heading', { name: 'Projects page' });
  fireEvent.click(screen.getByRole('link', { name: 'Board' }));
  await screen.findByRole('heading', { name: 'Board page' });
  fireEvent.click(screen.getByRole('link', { name: 'Settings' }));
  await screen.findByRole('heading', { name: 'Settings page' });
});

it("highlights Board, not Projects, on a project's Board tab, and Board leads to every project's board (PM-307)", async () => {
  sessionStorage.setItem(
    'pm-section-paths',
    JSON.stringify({ '/board': '/board?project=3&show=active' }),
  );
  render(
    <MemoryRouter initialEntries={['/projects/9?tab=board']}>
      <App />
    </MemoryRouter>,
  );
  await screen.findByRole('heading', { name: 'Project page?tab=board' });
  const board = screen.getByRole('link', { name: 'Board' });
  expect(board.classList.contains('is-active')).toBe(true);
  expect(screen.getByRole('link', { name: 'Projects' }).classList.contains('is-active')).toBe(
    false,
  );
  // The board as last left, but for every project.
  expect(board.getAttribute('href')).toBe('/board?show=active');
});

function open(path = '/') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}
const menu = () => screen.getByRole('button', { name: 'Menu' });
const guide = () => document.getElementById('guide')!;

it.each([
  ['/board', 'Board page'],
  ['/workspace', 'Agents page'],
])(
  'opens the menu over %s with the project list, closed by Esc or by navigating',
  async (path, heading) => {
    open(path);
    await screen.findByRole('heading', { name: heading });
    // The same slim menu on every page.
    expect(guide().classList.contains('is-mini')).toBe(true);
    fireEvent.click(menu());
    expect(guide().classList.contains('is-drawer')).toBe(true);
    expect(screen.getByText('Project sidebar')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(guide().classList.contains('is-drawer')).toBe(false);
    expect(document.activeElement).toBe(menu());
    fireEvent.click(menu());
    fireEvent.click(screen.getByRole('link', { name: 'Projects' }));
    await screen.findByRole('heading', { name: 'Projects page' });
    expect(guide().classList.contains('is-drawer')).toBe(false);
  },
);

it('opens the search of a phone with its button, and lets go of it with Esc', async () => {
  vi.spyOn(api, 'listProjects').mockResolvedValue([]);
  vi.spyOn(teamApi, 'teams').mockResolvedValue([]);
  open();
  await screen.findByRole('heading', { name: 'Projects page' });
  const box = screen.getByRole('combobox', { name: 'Search bots, projects and messages' });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  expect(document.activeElement).toBe(box);
  expect(box.closest('.is-searching')).toBeTruthy();
  fireEvent.keyDown(box, { key: 'Escape' });
  expect(box.closest('.is-searching')).toBeNull();
});

it('finds what was said and opens it there', async () => {
  vi.spyOn(api, 'listProjects').mockResolvedValue([]);
  vi.spyOn(teamApi, 'teams').mockResolvedValue([]);
  const search = vi.spyOn(teamApi, 'search').mockResolvedValue([
    {
      message: 31,
      thread: 9,
      room: null,
      where: 'Forge',
      project: 'Beta',
      who: null,
      text: 'the blue mug',
      at: '2026-01-01T10:00:00.000Z',
    },
    {
      message: 40,
      thread: null,
      room: 5,
      where: 'Launch',
      project: 'Beta',
      who: 'Iris',
      text: 'a mug',
      at: '2026-01-01T10:00:00.000Z',
    },
  ]);
  open();
  await screen.findByRole('heading', { name: 'Projects page' });
  const box = screen.getByRole('combobox', { name: 'Search bots, projects and messages' });
  fireEvent.focus(box);
  fireEvent.change(box, { target: { value: 'm' } });
  fireEvent.change(box, { target: { value: 'mug' } });
  await screen.findByRole('option', { name: /You: the blue mug.*Forge in Beta/ });
  expect(search.mock.calls).toEqual([['mug']]);
  fireEvent.keyDown(box, { key: 'ArrowDown' });
  fireEvent.submit(box.closest('form')!);
  await screen.findByRole('heading', { name: /Bots page\?chat=c5&message=40/ });
});

it('finds a bot or a project from the header search with the keyboard', async () => {
  vi.spyOn(api, 'listProjects').mockResolvedValue([
    { id: 4, name: 'Alpha', path: '/code/alpha' },
    { id: 7, name: 'Beta', path: '/code/beta' },
  ] as unknown as Awaited<ReturnType<typeof api.listProjects>>);
  vi.spyOn(teamApi, 'teams').mockResolvedValue([
    {
      projectId: 7,
      projectName: 'Beta',
      agents: [{ id: 2, name: 'Forge', title: 'Builder', threads: [{ id: 9, main: true }] }],
      rooms: [{ id: 5, name: 'Launch' }],
    },
  ] as unknown as ProjectTeam[]);
  open();
  await screen.findByRole('heading', { name: 'Projects page' });
  const box = screen.getByRole('combobox', { name: 'Search bots, projects and messages' });
  fireEvent.focus(box);
  fireEvent.change(box, { target: { value: 'code' } });
  await screen.findByRole('option', { name: /Alpha/ });
  fireEvent.keyDown(box, { key: 'ArrowDown' });
  expect(screen.getByRole('option', { name: /Beta/ }).getAttribute('aria-selected')).toBe('true');
  fireEvent.submit(box.closest('form')!);
  await screen.findByRole('heading', { name: /Project page/ });
  expect((box as HTMLInputElement).value).toBe('');
  fireEvent.focus(box);
  fireEvent.change(box, { target: { value: 'build' } });
  await screen.findByRole('option', { name: /Forge.*Bot in Beta/ });
  fireEvent.submit(box.closest('form')!);
  await screen.findByRole('heading', { name: /Bots page\?chat=9/ });
  fireEvent.focus(box);
  fireEvent.change(box, { target: { value: 'laun' } });
  await screen.findByRole('option', { name: /Launch.*Channel in Beta/ });
  fireEvent.submit(box.closest('form')!);
  await screen.findByRole('heading', { name: /Bots page\?chat=c5/ });
});

it('opens a page from every entry of the menu, in one order', async () => {
  open();
  await screen.findByRole('heading', { name: 'Projects page' });
  const nav = document.querySelector('.guide-nav')!;
  expect([...nav.children].map((e) => [e.tagName, e.textContent])).toEqual(
    ['Bots', 'Projects', 'Board', 'Preview', 'Marketplace'].map((name) => ['A', name]),
  );
});
