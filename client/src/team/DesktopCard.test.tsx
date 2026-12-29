// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { TeamThread } from '../../../shared/team';
import { DesktopCard } from './Conversation';
import { teamApi } from './teamApi';
import { stateWords } from './words';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const desktop = {
  app: null,
  doing: null,
  asked: { id: 'q1', kind: 'app' as const, text: 'May it use Notes?', about: 'Notes' },
  allowed: [],
};

it('asks for an app and sends the answer to exactly this question', async () => {
  const allow = vi.spyOn(teamApi, 'desktopAllow').mockResolvedValue(undefined);
  const act = async (action: () => Promise<unknown>) => void (await action());
  render(<DesktopCard threadId={7} name="Fern" desktop={desktop} act={act} />);
  expect(screen.getByRole('heading', { name: 'May it use Notes?' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Do not allow' }));
  await waitFor(() => expect(allow).toHaveBeenCalledWith(7, 'q1', false));
  fireEvent.click(await screen.findByRole('button', { name: 'Allow for this task' }));
  await waitFor(() => expect(allow).toHaveBeenLastCalledWith(7, 'q1', true));
});

it('says in the list what it waits for', () => {
  const thread = { state: 'needs-you', asks: [], waitingFor: [], desktop } as unknown as TeamThread;
  expect(stateWords(thread)).toBe('May it use Notes?');
});
