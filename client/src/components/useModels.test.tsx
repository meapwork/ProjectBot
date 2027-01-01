// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../api';
import { accountsChanged } from './useAccounts';
import { forgetModels, prefetchModels, useModels } from './useModels';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  forgetModels();
});

const reply = (id: string) => ({
  models: [{ id, label: id, efforts: [], isDefault: true, description: null }],
  asOf: null,
  error: null,
});

it('keeps the pool, computer and pinned catalogs separate, then updates a mounted picker', async () => {
  const load = vi
    .spyOn(api, 'models')
    .mockImplementation(async (_provider, _fresh, id) => reply(String(id ?? 'pool')));
  const { result, rerender } = renderHook((id: number | null) => useModels('claude', id), {
    initialProps: null as number | null,
  });
  await waitFor(() => expect(result.current?.models[0]?.id).toBe('pool'));
  rerender(0);
  expect(result.current).toBeNull();
  await waitFor(() => expect(result.current?.models[0]?.id).toBe('0'));
  rerender(3);
  await waitFor(() => expect(result.current?.models[0]?.id).toBe('3'));
  load.mockResolvedValueOnce(reply('renewed'));
  act(() => {
    forgetModels('claude');
    accountsChanged('claude');
  });
  await waitFor(() => expect(result.current?.models[0]?.id).toBe('renewed'));
});

it('follows a partial pool answer and stops once all accounts have answered', async () => {
  const load = vi
    .spyOn(api, 'models')
    .mockResolvedValueOnce({ ...reply('first'), pending: true })
    .mockResolvedValue(reply('all'));
  const { result } = renderHook(() => useModels('codex'));
  await waitFor(() => expect(result.current?.pending).toBe(true));
  await waitFor(() => expect(result.current?.models[0]?.id).toBe('all'), { timeout: 4000 });
  expect(load).toHaveBeenCalledTimes(2);
});

it('prefetches sibling providers once so switching tools shows models on the first render', async () => {
  const load = vi
    .spyOn(api, 'models')
    .mockImplementation(async (provider) => reply(`${provider}-m1`));
  prefetchModels(['claude', 'codex']);
  prefetchModels(['claude', 'codex']);
  expect(load).toHaveBeenCalledTimes(2);
  await waitFor(() => {
    const { result, unmount } = renderHook(() => useModels('codex'));
    expect(result.current?.models[0]?.id).toBe('codex-m1');
    unmount();
  });
});
