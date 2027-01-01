// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ScreenUse } from '../../../shared/screenUse';
import { ScreenUsePanel } from './ScreenUsePanel';
import { screenUseApi } from './screenUseApi';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const status = (over: Partial<ScreenUse> = {}): ScreenUse => ({
  available: true,
  fast: true,
  on: true,
  shortcut: 'Ctrl+Alt+Space',
  taken: false,
  place: 'top',
  bot: 1,
  bots: [{ id: 1, name: 'Atlas', project: 'Shop', apps: false }],
  problem: null,
  measures: false,
  language: 'en',
  voice: { state: 'ready', percent: 0, problem: null },
  ...over,
});

it('turns on everything with one press, also for another bot later', async () => {
  vi.spyOn(screenUseApi, 'status').mockResolvedValue(status({ on: false }));
  const change = vi.spyOn(screenUseApi, 'change').mockResolvedValue(status());
  render(<ScreenUsePanel onError={() => undefined} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Turn on' }));
  expect(change).toHaveBeenLastCalledWith({ on: true, use: true });
  // On, but the bot that is chosen now may not use the screen yet.
  await screen.findByRole('button', { name: 'Turn off' });
  fireEvent.click(screen.getByRole('button', { name: 'Turn on' }));
  expect(change).toHaveBeenLastCalledWith({ on: true, use: true });
});

it('offers something to say once a bot may use the screen', async () => {
  const ready = status({ bots: [{ id: 1, name: 'Atlas', project: 'Shop', apps: true }] });
  vi.spyOn(screenUseApi, 'status').mockResolvedValue(ready);
  const change = vi.spyOn(screenUseApi, 'change').mockResolvedValue(ready);
  render(<ScreenUsePanel onError={() => undefined} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Try it' }));
  expect(change).toHaveBeenLastCalledWith({ practice: true });
});

it('says when another program has the shortcut, and is not shown where it cannot be', async () => {
  const get = vi.spyOn(screenUseApi, 'status').mockResolvedValue(status({ taken: true }));
  const shown = render(<ScreenUsePanel onError={() => undefined} />);
  expect((await screen.findByRole('alert')).textContent).toMatch(
    /already uses Ctrl \+ Alt \+ Space/,
  );
  shown.unmount();
  get.mockResolvedValue(status({ available: false }));
  const { container } = render(<ScreenUsePanel onError={() => undefined} />);
  await vi.waitFor(() => expect(get).toHaveBeenCalledTimes(2));
  expect(container.innerHTML).toBe('');
});

it('lets the owner choose between the quick model and the bot’s own', async () => {
  vi.spyOn(screenUseApi, 'status').mockResolvedValue(status());
  const change = vi.spyOn(screenUseApi, 'change').mockResolvedValue(status({ fast: false }));
  render(<ScreenUsePanel onError={() => undefined} />);
  fireEvent.click(await screen.findByRole('button', { name: /^Speed/ }));
  fireEvent.click(await screen.findByRole('option', { name: 'The bot’s own model' }));
  expect(change).toHaveBeenLastCalledWith({ fast: false });
  await screen.findByText(/in its main chat/);
});
