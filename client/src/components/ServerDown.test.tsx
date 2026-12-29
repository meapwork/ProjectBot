// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ask, isNoAnswer, NO_ANSWER } from '../lib/ask';
import { serialPoll } from '../lib/serialPoll';
import { ServerDown } from './ServerDown';

let up = false;
beforeEach(() => {
  up = false;
  vi.useFakeTimers();
  vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
    if (init?.signal?.aborted) throw new DOMException('stopped', 'AbortError');
    if (!up) throw new TypeError('Failed to fetch');
    return new Response('{}');
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('says once that the app has stopped, in plain words, until it is back', async () => {
  render(<ServerDown />);
  const failed = await act(() => ask('/api/team').catch((e: unknown) => e));
  expect(isNoAnswer(failed)).toBe(true);
  await act(() => vi.advanceTimersByTimeAsync(10));
  expect(screen.getByRole('status').textContent).toContain(NO_ANSWER);
  up = true;
  await act(() => vi.advanceTimersByTimeAsync(2100));
  expect(screen.getByRole('status').textContent).toBe('');
});

it('takes one lost request or one the page stopped for no more than that', async () => {
  render(<ServerDown />);
  up = true;
  const stopped = new AbortController();
  stopped.abort();
  const error = await act(() => ask('/x', { signal: stopped.signal }).catch((e: unknown) => e));
  expect(isNoAnswer(error)).toBe(false);
  expect(screen.getByRole('status').textContent).toBe('');
});

it('reads again at once when it is back, however long the usual wait', async () => {
  const read = vi.fn(() => ask('/api/usage'));
  const stop = serialPoll(read, 60_000);
  await vi.advanceTimersByTimeAsync(3000);
  expect(read).toHaveBeenCalledTimes(1);
  up = true;
  await vi.advanceTimersByTimeAsync(2100);
  expect(read).toHaveBeenCalledTimes(2);
  stop();
});
