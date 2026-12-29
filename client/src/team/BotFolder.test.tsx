// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { BotFolder } from './BotFolder';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const show = (projectId = 1, name = 'Shop') => {
  cleanup();
  render(
    <BotFolder projectId={projectId} name={name} count={2}>
      <li>Ada</li>
    </BotFolder>,
  );
  return screen.getByRole<HTMLDetailsElement>('group');
};
const turn = (folder: HTMLDetailsElement, open: boolean) => {
  folder.open = open;
  fireEvent(folder, new Event('toggle'));
};

it('stays closed until it is opened again, and only that one', () => {
  turn(show(), false);
  expect(show().open).toBe(false);
  expect(show(2).open).toBe(true);
  expect(show(1, 'Reviews').open).toBe(true);
  turn(show(), true);
  expect(show().open).toBe(true);
});

it('is open when what was kept cannot be read', () => {
  localStorage.setItem('pb.team.closedFolders', '{');
  expect(show().open).toBe(true);
  localStorage.setItem('pb.team.closedFolders', '{"a":1}');
  expect(show().open).toBe(true);
});
