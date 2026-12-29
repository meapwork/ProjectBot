// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryItem } from '../../../shared/library';
import type { TeamAgent } from '../../../shared/team';
import { LibraryDialog } from './LibraryDialog';
import { teamApi } from './teamApi';

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const item = (over: Partial<LibraryItem>): LibraryItem => ({
  kind: 'link',
  name: 'https://a.test/one',
  target: 'https://a.test/one',
  bytes: null,
  picture: null,
  changed: null,
  who: 'Atlas',
  message: 7,
  thread: 3,
  room: null,
  at: '2026-12-02T10:00:00Z',
  ...over,
});
const show = (onClose = () => undefined) =>
  render(
    <MemoryRouter>
      <LibraryDialog
        agent={{ id: 1, name: 'Atlas', projectId: 2 } as TeamAgent}
        onClose={onClose}
      />
    </MemoryRouter>,
  );

it('lists files and links, filters and turns them round, and leads to the message', async () => {
  vi.spyOn(teamApi, 'library').mockResolvedValue({
    more: true,
    items: [
      item({}),
      item({ kind: 'sent', name: 'word.txt', target: 'x__word.txt', bytes: 21, who: null }),
      item({ kind: 'project', name: 'plan.md', target: 'docs/plan.md', room: 5, message: 4 }),
    ],
  });
  const closed = vi.fn();
  show(closed);
  const plan = await screen.findByRole('link', { name: 'plan.md' });
  expect(plan.getAttribute('href')).toBe('/projects/2?tab=files&file=docs%2Fplan.md');
  expect(screen.getByText('21 B · You')).toBeTruthy();
  expect(screen.getByText(/Older ones are not looked through/)).toBeTruthy();
  const chat = (name: string) =>
    screen.getByRole('link', { name: `Show in chat: ${name}` }).getAttribute('href');
  expect(chat('word.txt')).toBe('/bots?chat=3&message=7');
  expect(chat('plan.md')).toBe('/bots?chat=c5&message=4');

  fireEvent.click(screen.getByRole('button', { name: /^Links/ }));
  expect(screen.queryByText('word.txt')).toBeNull();
  expect(screen.getByRole('link', { name: 'a.test/one' }).getAttribute('target')).toBe('_blank');

  fireEvent.click(screen.getByRole('link', { name: 'Show in chat: https://a.test/one' }));
  expect(closed).toHaveBeenCalledTimes(1);
});

it('says what will show here when there is nothing', async () => {
  vi.spyOn(teamApi, 'library').mockResolvedValue({ items: [], more: false });
  show();
  expect(await screen.findByText(/Nothing yet/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Links/ })).toBeNull();
});
