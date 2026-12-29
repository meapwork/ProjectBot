// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TeamAgent } from '../../../shared/team';
import { MemoryDialog, Remembered } from './MemoryDialog';
import { teamApi } from './teamApi';

const note = (id: number, text: string) => ({ id, text, byOwner: true, at: '' });
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('keeps notes of one bot and of all bots apart, and shares one with a click', async () => {
  let own = [note(1, 'Short answers')];
  let all = [note(1, 'Prices with tax')];
  vi.spyOn(teamApi, 'memories').mockImplementation(async () => own);
  vi.spyOn(teamApi, 'projectMemories').mockImplementation(async () => all);
  vi.spyOn(teamApi, 'shareMemory').mockImplementation(async () => {
    all = [...all, note(2, 'Short answers')];
    own = [];
  });
  vi.spyOn(teamApi, 'lookBack').mockResolvedValue({ every: null });
  const add = vi.spyOn(teamApi, 'addProjectMemory').mockResolvedValue([]);
  render(
    <MemoryDialog
      agent={{ id: 7, projectId: 3, name: 'Atlas' } as TeamAgent}
      onClose={() => undefined}
    />,
  );
  expect(await screen.findByRole('region', { name: 'Only Atlas' })).toBeTruthy();
  // What all know can be changed and forgotten, not shared again.
  expect(screen.queryByRole('button', { name: 'Tell all bots: Prices with tax' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Tell all bots: Short answers' }));
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Only Atlas' })).toBeNull());
  expect(screen.getByRole('region', { name: 'All bots in this project' }).textContent).toContain(
    'Short answers',
  );

  fireEvent.click(screen.getByRole('button', { name: /Who remembers it/ }));
  fireEvent.click(await screen.findByRole('option', { name: 'All bots' }));
  fireEvent.change(screen.getByLabelText('Something to remember'), {
    target: { value: 'Ship on Fridays' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Add' }));
  await waitFor(() => expect(add).toHaveBeenCalledWith(3, 'Ship on Fridays'));
});

it('looks back only when the owner chooses how often', async () => {
  let every: number | null = null;
  vi.spyOn(teamApi, 'memories').mockResolvedValue([]);
  vi.spyOn(teamApi, 'projectMemories').mockResolvedValue([]);
  vi.spyOn(teamApi, 'lookBack').mockImplementation(async () => ({ every }));
  const set = vi
    .spyOn(teamApi, 'setLookBack')
    .mockImplementation(async (_id, n) => ({ every: (every = n) }));
  render(
    <MemoryDialog
      agent={{ id: 7, projectId: 3, name: 'Atlas' } as TeamAgent}
      onClose={() => undefined}
    />,
  );
  const choice = await screen.findByRole('button', { name: /Look for what it missed/ });
  expect(choice.textContent).toContain('Off');
  fireEvent.click(choice);
  fireEvent.click(await screen.findByRole('option', { name: 'Every 20 messages' }));
  await waitFor(() => expect(choice.textContent).toContain('Every 20 messages'));
  expect(set).toHaveBeenCalledWith(7, 20);
});

it('says under an answer who will remember, and forgets the right one', () => {
  const forgetAll = vi.spyOn(teamApi, 'forgetProjectMemory').mockResolvedValue(undefined);
  render(
    <Remembered
      notes={[
        { id: 1, text: 'A' },
        { id: 1, text: 'B', shared: true },
      ]}
      act={async (run) => void (await run())}
    />,
  );
  expect(screen.getByText('Will remember: A')).toBeTruthy();
  expect(screen.getByText('All bots will remember: B')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Forget: B' }));
  expect(forgetAll).toHaveBeenCalledWith(1);
});

it('imports bulleted notes from another AI chat into the chosen scope', async () => {
  vi.spyOn(teamApi, 'memories').mockResolvedValue([]);
  vi.spyOn(teamApi, 'projectMemories').mockResolvedValue([]);
  vi.spyOn(teamApi, 'lookBack').mockResolvedValue({ every: null });
  const addOwn = vi.spyOn(teamApi, 'addMemory').mockResolvedValue([]);
  const addAll = vi.spyOn(teamApi, 'addProjectMemory').mockResolvedValue([]);
  render(
    <MemoryDialog
      agent={{ id: 7, projectId: 3, name: 'Atlas' } as TeamAgent}
      onClose={() => undefined}
    />,
  );
  const summary = await screen.findByText('Import from another AI');
  fireEvent.click(summary);
  const box = screen.getByLabelText('2. Paste the lines here') as HTMLTextAreaElement;
  fireEvent.change(box, {
    target: {
      value: '# Preferences\n- Keep replies short\n1. Use metric units\nkeep replies short\n',
    },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Import 2 notes' }));
  expect(await screen.findByText('Added 2 notes.')).toBeTruthy();
  expect(addOwn).toHaveBeenNthCalledWith(1, 7, 'Keep replies short');
  expect(addOwn).toHaveBeenNthCalledWith(2, 7, 'Use metric units');
  expect(addAll).not.toHaveBeenCalled();
  expect(box.value).toBe('');
});
