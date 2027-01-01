// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ScreenTimesReport } from '../../../shared/screenUse';
import { ScreenUseTimes } from './ScreenUseTimes';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('loads on opening and compares finish and first action using the runs for each stage', async () => {
  const report: ScreenTimesReport = {
    kinds: [
      { kind: 'microphone', count: 0, stages: [] },
      { kind: 'plain', count: 3, stages: [{ stage: 'done', count: 3, median: 640, slow: 1_250 }] },
      {
        kind: 'fast',
        count: 2,
        stages: [
          { stage: 'trips', count: 2, median: 1, slow: 2 },
          { stage: 'answer', count: 2, median: 220, slow: 500 },
          { stage: 'act', count: 2, median: 610, slow: 810 },
          { stage: 'withAction', count: 2, median: 930, slow: 1_370 },
          { stage: 'done', count: 2, median: 930, slow: 1_370 },
        ],
      },
      {
        kind: 'bot',
        count: 5,
        stages: [
          { stage: 'handoff', count: 1, median: 195, slow: 195 },
          { stage: 'trips', count: 5, median: 2, slow: 4 },
          { stage: 'act', count: 3, median: 4_046, slow: 7_403 },
          { stage: 'after', count: 3, median: 2_169, slow: 8_506 },
          { stage: 'withAction', count: 3, median: 6_998, slow: 13_312 },
          { stage: 'done', count: 5, median: 5_113, slow: 10_291 },
        ],
      },
    ],
    newest: [],
  };
  const get = vi.fn(async () => Response.json(report));
  vi.stubGlobal('fetch', get);
  render(<ScreenUseTimes />);
  expect(get).not.toHaveBeenCalled();
  const details = screen.getByText('Where the time goes').closest('details')!;
  details.open = true;
  fireEvent(details, new Event('toggle'));
  const finish = within(await screen.findByRole('table', { name: 'Time to finish' }));
  expect(finish.getByRole('row', { name: 'Time to finish Runs Median P90' })).toBeTruthy();
  expect(finish.getByRole('row', { name: 'Local action 3 640 ms 1.25 s' })).toBeTruthy();
  expect(finish.getByRole('row', { name: 'Fast control 2 930 ms 1.37 s' })).toBeTruthy();
  expect(finish.getByRole('row', { name: 'Bot turn 5 5.11 s 10.29 s' })).toBeTruthy();
  expect(
    finish.getByRole('row', { name: 'Bot turn with an action 3 7.00 s 13.31 s' }),
  ).toBeTruthy();
  expect(screen.queryByText('Fast control with an action')).toBeNull();
  expect(screen.getAllByText('Bot turn with an action')).toHaveLength(1);
  const first = within(screen.getByRole('table', { name: 'First action' }));
  expect(first.getByRole('row', { name: 'Bot turn 3 4.05 s 7.40 s' })).toBeTruthy();
  expect(first.getByRole('row', { name: 'Fast control 2 610 ms 810 ms' })).toBeTruthy();
  expect(first.queryByText('Local action')).toBeNull();
  const fast = within(screen.getByRole('table', { name: 'Fast control' }));
  expect(fast.getByRole('row', { name: 'Model calls 2 1 2' })).toBeTruthy();
  expect(fast.getByRole('row', { name: 'First model reply 2 220 ms 500 ms' })).toBeTruthy();
  const bot = within(screen.getByRole('table', { name: 'Bot turn' }));
  expect(bot.getByRole('row', { name: 'Estimated model calls 5 2 4' })).toBeTruthy();
  expect(bot.getByRole('row', { name: 'Fast control handoff 1 195 ms 195 ms' })).toBeTruthy();
  expect(bot.getByRole('row', { name: 'First action to finish 3 2.17 s 8.51 s' })).toBeTruthy();
  expect(screen.queryByText('Microphone')).toBeNull();
});

it('refreshes in order while open and ignores a late response from a previous opening', async () => {
  vi.useFakeTimers();
  let resolve!: (response: Response) => void;
  const delayed = new Promise<Response>((done) => (resolve = done));
  const get = vi
    .fn()
    .mockReturnValueOnce(delayed)
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ kinds: [], newest: [] }));
  vi.stubGlobal('fetch', get);
  render(<ScreenUseTimes />);
  const details = screen.getByText('Where the time goes').closest('details')!;
  const toggle = (open: boolean) => {
    details.open = open;
    fireEvent(details, new Event('toggle'));
  };
  toggle(true);
  await act(() => vi.advanceTimersByTimeAsync(6_000));
  expect(get).toHaveBeenCalledOnce();
  toggle(false);
  await act(async () => toggle(true));
  expect(screen.getByRole('alert').textContent).toContain('503');
  await act(() => vi.advanceTimersByTimeAsync(3_000));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText(/No timings yet/)).toBeTruthy();
  await act(async () => resolve(new Response(null, { status: 500 })));
  expect(screen.queryByRole('alert')).toBeNull();
  toggle(false);
  await act(() => vi.advanceTimersByTimeAsync(6_000));
  expect(get).toHaveBeenCalledTimes(3);
});
