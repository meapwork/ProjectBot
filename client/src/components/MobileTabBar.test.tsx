// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { MemoryRouter } from 'react-router';
import { MobileTabBar } from './MobileTabBar';

afterEach(cleanup);

it.each([
  ['/', 'Projects'],
  ['/projects/3', 'Projects'],
  ['/projects/3?tab=board', 'Board'],
  ['/bots', 'Bots'],
  ['/board', 'Board'],
  ['/preview', 'Settings'],
  ['/marketplace', 'Settings'],
  ['/settings', 'Settings'],
])('on %s marks only %s, and every entry opens a page', (path, name) => {
  render(
    <MemoryRouter initialEntries={[path]}>
      <MobileTabBar />
    </MemoryRouter>,
  );
  const links = screen.getAllByRole('link');
  expect(links.map((l) => l.textContent)).toEqual(['Bots', 'Projects', 'Board', 'Settings']);
  expect(links.filter((l) => l.className === 'is-active').map((l) => l.textContent)).toEqual([
    name,
  ]);
  expect(screen.queryByRole('button')).toBeNull();
});
