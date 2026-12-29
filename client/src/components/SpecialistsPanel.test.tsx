// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SpecialistRun, SpecialistView } from '../../../shared/specialists';
import { SpecialistsPanel } from './SpecialistsPanel';
import { api } from '../api';
import { specialistsApi } from './specialistsApi';

vi.mock('./specialistsApi', () => ({
  specialistsApi: {
    list: vi.fn(),
    runs: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    cancel: vi.fn(),
  },
}));
vi.mock('./accountsApi', () => ({ accountsApi: { list: vi.fn(async () => []) } }));

beforeEach(() => {
  vi.spyOn(api, 'models').mockResolvedValue({
    models: [{ id: 'spare', label: 'Spare 1', description: null, efforts: [], isDefault: false }],
    asOf: '2026-12-25T10:00:00Z',
    error: null,
  });
  HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
    this.open = true;
  });
  HTMLDialogElement.prototype.close = vi.fn();
  vi.mocked(specialistsApi.list).mockResolvedValue([]);
  vi.mocked(specialistsApi.runs).mockResolvedValue([]);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const codex = { providerId: 'codex' as const, reasoningEffort: null, accountId: null };

it('offers the templates and saves an edited backup list in order', async () => {
  render(<SpecialistsPanel projectId={3} />);
  expect(await screen.findByRole('button', { name: 'Second opinion' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Illustrator' }));
  expect(specialistsApi.create).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Add a backup' }));
  fireEvent.click(screen.getByRole('button', { name: 'Model, backup 1' }));
  fireEvent.click(await screen.findByText('Spare 1'));
  fireEvent.click(screen.getByRole('button', { name: 'Move backup 1 up' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(specialistsApi.create).toHaveBeenCalled());
  expect(vi.mocked(specialistsApi.create).mock.calls[0]![0]).toMatchObject({
    projectId: 3,
    name: 'Illustrator',
    access: 'edit',
    targets: [
      { ...codex, providerId: 'claude', model: 'spare' },
      { ...codex, model: 'gpt-6-luna' },
    ],
  });
});

it('shows which targets are held, and recent runs with a cancel button', async () => {
  const view: SpecialistView = {
    id: 1,
    projectId: null,
    name: 'Reviewer',
    purpose: 'Reviews',
    instructions: '',
    access: 'read',
    timeoutMinutes: 10,
    rotation: 'in-order',
    switchAtPercent: null,
    createdAt: '',
    updatedAt: '',
    targets: [
      { ...codex, model: 'one' },
      { ...codex, model: 'two' },
    ],
    holds: [{ reason: 'Out of credits', until: null }, null],
    nextTarget: 1,
  };
  const run: SpecialistRun = {
    id: 9,
    specialistId: 1,
    specialistName: 'Reviewer',
    sessionId: 2,
    projectId: 3,
    task: 'Read the plan',
    status: 'running',
    attempts: [
      {
        target: view.targets[0]!,
        startedAt: '',
        endedAt: '',
        outcome: 'failed',
        reason: 'Out of credits',
      },
    ],
    answer: null,
    files: [],
    error: null,
    createdAt: '2030-01-01T00:00:00.000Z',
    startedAt: null,
    endedAt: null,
  };
  vi.mocked(specialistsApi.list).mockResolvedValue([view]);
  vi.mocked(specialistsApi.runs).mockResolvedValue([run]);
  render(<SpecialistsPanel projectId={null} />);
  expect(await screen.findByTitle('Out of credits')).toHaveProperty(
    'textContent',
    'Codex · onepaused',
  );
  expect(screen.getByText('ready')).toBeTruthy();
  expect(screen.getByText('1 attempt')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel run' }));
  expect(specialistsApi.cancel).toHaveBeenCalledWith(9);
});
