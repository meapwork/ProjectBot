// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ScreenTimesReport } from '../../../shared/screenUse';
import { ScreenUseTimes } from './ScreenUseTimes';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('asks for the times only once it is opened, and shows the usual and the slow one', async () => {
  const report: ScreenTimesReport = {
    kinds: [
      { kind: 'microphone', count: 0, stages: [] },
      { kind: 'plain', count: 3, stages: [{ stage: 'done', median: 640, slow: 1_250 }] },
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
  expect(await screen.findByText('Done without a bot (3)')).toBeTruthy();
  expect(screen.getByRole('row', { name: 'Last word until done 640 ms 1.3 s' })).toBeTruthy();
  expect(screen.queryByText(/Opening the microphone/)).toBeNull();
});
