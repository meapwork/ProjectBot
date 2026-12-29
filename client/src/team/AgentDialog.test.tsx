// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ModelTarget, TeamAgent } from '../../../shared/team';
import { accountsApi } from '../components/accountsApi';
import { AgentDialog, blank } from './AgentDialog';
import { teamApi } from './teamApi';

const usual: ModelTarget = {
  providerId: 'codex',
  model: null,
  reasoningEffort: null,
  accountId: null,
};
const open = (initial?: Parameters<typeof AgentDialog>[0]['initial']) =>
  render(
    <AgentDialog
      projectId={7}
      agent={null}
      initial={initial}
      team={[]}
      onClose={vi.fn()}
      onSaved={vi.fn()}
    />,
  );
const save = async (create: { mock: { calls: unknown[][] } }) => {
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Iris' } });
  fireEvent.submit(document.querySelector('form')!);
  await waitFor(() => expect(create.mock.calls).toHaveLength(1));
  return (create.mock.calls[0]![1] as { targets: ModelTarget[] }).targets;
};

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
  };
  vi.spyOn(accountsApi, 'list').mockResolvedValue([]);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('starts a new bot with the default model from Settings', async () => {
  vi.spyOn(teamApi, 'newBotModel').mockResolvedValue(usual);
  const create = vi.spyOn(teamApi, 'createAgent').mockResolvedValue({} as TeamAgent);
  open();
  await waitFor(() =>
    expect(screen.getByRole('button', { name: /^AI tool/ }).textContent).toContain('Codex'),
  );
  expect(await save(create)).toEqual([usual]);
});

it('keeps the models that come with a bot', async () => {
  const asked = vi.spyOn(teamApi, 'newBotModel').mockResolvedValue(usual);
  const create = vi.spyOn(teamApi, 'createAgent').mockResolvedValue({} as TeamAgent);
  const targets = [{ ...blank.targets[0]!, model: 'haiku' }];
  open({ targets });
  expect(await save(create)).toEqual(targets);
  expect(asked).not.toHaveBeenCalled();
});
