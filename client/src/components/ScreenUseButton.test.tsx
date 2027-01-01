// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import type { ScreenUse } from '../../../shared/screenUse';
import { DEFAULT_RULES } from '../../../shared/team';
import { ScreenUseButton } from './ScreenUseButton';
import { screenUseApi } from './screenUseApi';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const status = (over: Partial<ScreenUse> = {}): ScreenUse => ({
  available: true,
  fast: true,
  on: false,
  shortcut: 'Alt+Shift+Space',
  taken: false,
  place: 'top',
  bot: 1,
  bots: [
    { id: 1, name: 'Atlas', project: 'Shop', apps: true },
    { id: 2, name: 'Fern', project: 'Shop', apps: false },
  ],
  problem: null,
  measures: false,
  language: 'en',
  voice: { state: 'ready', percent: 0, problem: null },
  ...over,
});
const fern = { id: 2, name: 'Fern', rules: null };
const show = (button = <ScreenUseButton />) => render(<MemoryRouter>{button}</MemoryRouter>);

it('starts it for the bot whose chat this is, and the menu then names that bot', async () => {
  const get = vi.spyOn(screenUseApi, 'status').mockResolvedValue(status());
  const after = status({ on: true, bot: 2, bots: [{ ...status().bots[1]!, apps: true }] });
  const change = vi.spyOn(screenUseApi, 'change').mockImplementation(async () => {
    get.mockResolvedValue(after);
    return after;
  });
  show(
    <>
      <ScreenUseButton bot={fern} />
      <ScreenUseButton />
    </>,
  );
  await screen.findByRole('button', { name: 'Screen Use with Atlas' });
  fireEvent.click(await screen.findByRole('button', { name: 'Screen Use with Fern' }));
  expect(change).toHaveBeenCalledWith({ bot: 2, on: true, use: true, listen: true });
  await screen.findByText('Alt + Shift + Space');
  expect(screen.getAllByRole('button', { name: 'Screen Use with Fern' })).toHaveLength(2);
});

it('says what went wrong', async () => {
  vi.spyOn(screenUseApi, 'status').mockResolvedValue(status());
  vi.spyOn(screenUseApi, 'change').mockResolvedValue(status({ problem: 'It ended.' }));
  const onError = vi.fn();
  show(<ScreenUseButton bot={fern} onError={onError} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Screen Use with Fern' }));
  await vi.waitFor(() => expect(onError).toHaveBeenCalledWith('It ended.'));
});

it('is not there for a bot that only reads, without a bot, or where it cannot work', async () => {
  const get = vi.spyOn(screenUseApi, 'status').mockResolvedValue(status());
  const reads = { ...fern, rules: { ...DEFAULT_RULES, work: 'read' as const } };
  const { container, unmount } = show(<ScreenUseButton bot={reads} />);
  await vi.waitFor(() => expect(get).toHaveBeenCalledTimes(1));
  expect(container.innerHTML).toBe('');
  unmount();
  for (const other of [{ bot: null, bots: [] }, { available: false }]) {
    get.mockClear();
    get.mockResolvedValue(status(other));
    const shown = show();
    await vi.waitFor(() => expect(get).toHaveBeenCalledTimes(1));
    expect(shown.container.innerHTML).toBe('');
    shown.unmount();
  }
});
