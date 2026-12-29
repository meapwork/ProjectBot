// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { TrainingLogin } from '../../../shared/aiTraining';
import { teamApi } from './teamApi';
import { TrainingPanel } from './TrainingPanel';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const login: TrainingLogin = {
  providerId: 'claude',
  accountId: null,
  tool: 'Claude Code',
  label: 'This computer',
  email: 'one@example.com',
  off: false,
};

it('saves a tick for one AI login', async () => {
  vi.spyOn(teamApi, 'aiTraining').mockResolvedValue([login]);
  const set = vi.spyOn(teamApi, 'setAiTraining').mockResolvedValue([{ ...login, off: true }]);
  render(<TrainingPanel />);
  const box = await screen.findByRole<HTMLInputElement>('checkbox', { name: /Claude Code/ });
  expect(box.checked).toBe(false);
  fireEvent.click(box);
  expect(set).toHaveBeenCalledWith({ providerId: 'claude', accountId: null, off: true });
  await vi.waitFor(() => expect(box.checked).toBe(true));
});
