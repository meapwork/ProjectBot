// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TeamDefaultsView } from '../../../shared/team';
import { api } from '../api';
import { teamApi } from '../team/teamApi';
import { accountsApi } from './accountsApi';
import { NewBotsModel } from './NewBotsModel';

const first = { providerId: 'codex', model: 'one', accountId: null, reasoningEffort: 'high' };
const backup = { ...first, providerId: 'claude', model: 'two' };
const plan = { targets: [first, backup], switchAtPercent: 10 };
const shared = {
  bot: first,
  subagent: null,
  effectiveBot: first,
  effectiveSubagent: first,
  botPlan: plan,
  subagentPlan: plan,
};
const view: TeamDefaultsView = {
  ...shared,
  customBots: 2,
  customSubagents: 1,
  projects: [{ ...shared, projectId: 5, projectName: 'Garden' }],
};

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
  vi.spyOn(api, 'models').mockResolvedValue({ models: [], asOf: null, error: null });
  vi.spyOn(accountsApi, 'list').mockResolvedValue([]);
  vi.spyOn(teamApi, 'defaults').mockResolvedValue(view);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
async function edit() {
  render(<NewBotsModel onError={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: /^Bots/ }));
}

it('saves one ordered list, keeps overrides and retries a failed save in place', async () => {
  const save = vi
    .spyOn(teamApi, 'setDefaults')
    .mockRejectedValueOnce(new Error('Try later'))
    .mockResolvedValue(view);
  await edit();
  click('Move backup 1 up');
  click('Save');
  expect((await screen.findByRole('alert')).textContent).toBe('Try later');
  expect(save).toHaveBeenCalledWith({
    bot: { ...plan, targets: [backup, first] },
    applyToAll: false,
  });
  click('Remove backup 1');
  expect(screen.queryByRole('button', { name: 'Use a backup' })).toBeNull();
  click('Save');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(save).toHaveBeenLastCalledWith({
    bot: { targets: [backup], switchAtPercent: null },
    applyToAll: false,
  });
});

it('counts overrides and needs a separate confirmation before replacing them', async () => {
  const save = vi.spyOn(teamApi, 'setDefaults').mockResolvedValue(view);
  await edit();
  fireEvent.click(screen.getByRole('checkbox', { name: /Use for all bots and subagents/ }));
  click('Apply to all');
  const confirm = () =>
    within(screen.getByRole('dialog', { name: 'Use these models for everyone?' }));
  expect(confirm().getByText(/1 project, 2 bots, 1 subagent/)).toBeTruthy();
  fireEvent.click(confirm().getByRole('button', { name: 'Cancel' }));
  expect(save).not.toHaveBeenCalled();
  click('Apply to all');
  fireEvent.click(confirm().getByRole('button', { name: 'Apply to all' }));
  await waitFor(() => expect(save).toHaveBeenCalledWith({ bot: plan, applyToAll: true }));
});

it('restores a project to shared choices without writing the global list', async () => {
  const local = vi.spyOn(teamApi, 'setProjectDefaults').mockResolvedValue({ ...shared, bot: null });
  const global = vi.spyOn(teamApi, 'setDefaults');
  render(<NewBotsModel onError={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Model scope' }));
  fireEvent.click(screen.getByRole('option', { name: /Garden/ }));
  const bots = () => screen.getByRole('button', { name: /^Bots/ });
  expect(within(bots()).getByText('Custom')).toBeTruthy();
  fireEvent.click(bots());
  expect(screen.queryByRole('checkbox')).toBeNull();
  click('Use shared models');
  await waitFor(() => expect(within(bots()).getByText('Inherited')).toBeTruthy());
  expect(local).toHaveBeenCalledWith(5, { bot: null });
  expect(global).not.toHaveBeenCalled();
});
