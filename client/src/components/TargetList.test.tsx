// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ModelTarget } from '../../../shared/team';
import { api } from '../api';
import { TargetList } from './TargetList';

const opencode: ModelTarget = {
  providerId: 'opencode',
  model: 'opencode/claude-sonnet-4-5',
  reasoningEffort: null,
  accountId: null,
};
const codex: ModelTarget = {
  providerId: 'codex',
  model: null,
  reasoningEffort: null,
  accountId: null,
};

beforeEach(() => {
  vi.spyOn(api, 'listProviders').mockResolvedValue([
    { id: 'claude', available: true, version: '1.0' },
    { id: 'codex', available: true, version: '1.0' },
    { id: 'opencode', available: true, version: '1.0' },
  ] as never);
  vi.spyOn(api, 'models').mockResolvedValue({
    models: [
      {
        id: 'gpt-5.3-codex',
        label: 'GPT-5.3 Codex',
        description: null,
        efforts: [],
        isDefault: true,
      },
      { id: 'haiku-9', label: 'Haiku 9', description: null, efforts: [], isDefault: false },
    ],
    asOf: '2026-12-30T10:00:00Z',
    error: null,
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('hides the rank header and reorder actions when there is only one target', () => {
  render(
    <TargetList
      targets={[opencode]}
      providers={['claude', 'codex', 'opencode']}
      accounts={[]}
      max={4}
      legend="Runs on"
      onChange={vi.fn()}
    />,
  );
  expect(screen.getByRole('button', { name: 'Model' })).toBeTruthy();
  expect(screen.queryByText('First choice')).toBeNull();
  expect(screen.queryByRole('button', { name: /^Move / })).toBeNull();
  expect(screen.queryByRole('button', { name: /^Remove / })).toBeNull();
  expect(screen.getByRole('button', { name: 'Add a backup' })).toBeTruthy();
});

it('renders numbered ranks, opens the two-column ModelMenu, reorders, and removes backups', async () => {
  const onChange = vi.fn();
  const { container } = render(
    <TargetList
      targets={[opencode, codex]}
      providers={['claude', 'codex', 'opencode']}
      accounts={[]}
      max={4}
      legend="Runs on"
      onChange={onChange}
    />,
  );
  const rows = container.querySelectorAll('.target-row');
  expect(rows).toHaveLength(2);
  expect(rows[0]!.classList.contains('is-primary')).toBe(true);
  expect(rows[1]!.classList.contains('is-primary')).toBe(false);
  expect(rows[0]!.querySelector('.target-step')?.textContent).toBe('1');
  expect(rows[1]!.querySelector('.target-step')?.textContent).toBe('2');

  const firstUp = screen.getByRole('button', { name: 'Move the first choice up' });
  const lastDown = screen.getByRole('button', { name: 'Move backup 1 down' });
  expect((firstUp as HTMLButtonElement).disabled).toBe(true);
  expect((lastDown as HTMLButtonElement).disabled).toBe(true);

  fireEvent.click(screen.getByRole('button', { name: 'Move backup 1 up' }));
  expect(onChange).toHaveBeenLastCalledWith([codex, opencode]);

  fireEvent.click(screen.getByRole('button', { name: 'Remove backup 1' }));
  expect(onChange).toHaveBeenLastCalledWith([opencode]);

  fireEvent.click(screen.getByRole('button', { name: 'Model, backup 1' }));
  const modelRow = await screen.findByRole('button', { name: /Haiku 9/ });
  fireEvent.click(modelRow);
  await waitFor(() =>
    expect(onChange).toHaveBeenLastCalledWith([
      opencode,
      { providerId: 'codex', model: 'haiku-9', reasoningEffort: null, accountId: null },
    ]),
  );
});

it('only appends a chosen backup and disables Add a backup at max', async () => {
  const onChange = vi.fn();
  const { rerender } = render(
    <TargetList
      targets={[opencode]}
      providers={['claude', 'codex', 'opencode']}
      accounts={[]}
      max={2}
      legend="Runs on"
      onChange={onChange}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Add a backup' }));
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole('button', { name: 'Haiku 9' }));
  expect(onChange).toHaveBeenCalledWith([
    opencode,
    { providerId: 'claude', model: 'haiku-9', reasoningEffort: null, accountId: null },
  ]);

  rerender(
    <TargetList
      targets={[opencode, codex]}
      providers={['claude', 'codex', 'opencode']}
      accounts={[]}
      max={2}
      legend="Runs on"
      onChange={onChange}
    />,
  );
  expect((screen.getByRole('button', { name: 'Add a backup' }) as HTMLButtonElement).disabled).toBe(
    true,
  );
});
