// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  BOT_COLORS,
  CREW_AVATAR_COUNT,
  type ModelTarget,
  type ProjectDefaultsView,
  type TeamAgent,
} from '../../../shared/team';
import { api } from '../api';
import { accountsApi } from '../components/accountsApi';
import { AgentDialog, blank } from './AgentDialog';
import { teamApi } from './teamApi';

const usual: ModelTarget = {
  providerId: 'codex',
  model: null,
  reasoningEffort: null,
  accountId: null,
};
const projOverride: ModelTarget = {
  providerId: 'grok',
  model: 'grok-3',
  reasoningEffort: 'low',
  accountId: null,
};
const defaults = (
  effectiveBot: ModelTarget,
  bot: ModelTarget | null = null,
): ProjectDefaultsView => ({
  bot,
  subagent: null,
  effectiveBot,
  effectiveSubagent: effectiveBot,
});
const open = (initial?: Parameters<typeof AgentDialog>[0]['initial'], team: TeamAgent[] = []) =>
  render(
    <AgentDialog
      projectId={7}
      agent={null}
      initial={initial}
      team={team}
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
  vi.spyOn(teamApi, 'projectDefaults').mockResolvedValue(defaults(usual));
  const create = vi.spyOn(teamApi, 'createAgent').mockResolvedValue({} as TeamAgent);
  open();
  await waitFor(() =>
    expect(screen.getByRole('button', { name: /^Model$/ }).textContent).toContain('Codex'),
  );
  expect(await save(create)).toEqual([usual]);
  expect(create.mock.calls[0]![1].avatar).toBe(0);
});

it('keeps the first available portrait in the chosen project when saving', async () => {
  const create = vi.spyOn(teamApi, 'createAgent').mockResolvedValue({} as TeamAgent);
  open({ targets: [usual] }, [
    { projectId: 7, id: 12 },
    { projectId: 7, id: 3, avatar: 1 },
    { projectId: 7, id: 2, avatarImage: 'data:image/webp;base64,AAAA' },
    { projectId: 8, id: 14 },
  ] as TeamAgent[]);
  expect(screen.getByRole('button', { name: 'Customize avatar and color' }).textContent).toContain(
    'Radio',
  );
  await save(create);
  expect(create.mock.calls[0]![1].avatar).toBe(2);
});

it('previews and saves a named crew portrait and colour in place of an uploaded picture', async () => {
  const create = vi.spyOn(teamApi, 'createAgent').mockResolvedValue({} as TeamAgent);
  open({ targets: [usual], avatarImage: 'data:image/png;base64,AAAA' });
  const preview = screen.getByRole('button', { name: 'Customize avatar and color' });
  expect(preview.querySelector('img')).not.toBeNull();
  fireEvent.click(preview);
  const choices = within(screen.getByRole('group', { name: 'Crew portraits' }));
  expect(choices.getAllByRole('button')).toHaveLength(CREW_AVATAR_COUNT);
  expect(choices.queryByRole('button', { pressed: true })).toBeNull();
  fireEvent.click(choices.getByRole('button', { name: 'Sewing machine' }));
  const picked = choices.getByRole('button', { pressed: true });
  expect(picked.title).toBe('Sewing machine');
  expect(preview.querySelector('img')).toBeNull();
  expect(preview.querySelector<HTMLElement>('.agent-avatar')!.style.backgroundPosition).toBe(
    '100% 100%',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Indigo' }));
  expect(preview.textContent).toContain('Sewing machine · Indigo');
  fireEvent.click(preview);
  expect(screen.queryByRole('group', { name: 'Crew portraits' })).toBeNull();
  await save(create);
  expect(create.mock.calls[0]![1]).toMatchObject({
    avatar: CREW_AVATAR_COUNT - 1,
    avatarImage: null,
    color: BOT_COLORS[7],
  });
});

it('always changes the portrait on Random and can select the first portrait again', () => {
  open({ targets: [usual] });
  fireEvent.click(screen.getByRole('button', { name: 'Customize avatar and color' }));
  const choices = within(screen.getByRole('group', { name: 'Crew portraits' }));
  const kettle = choices.getByRole('button', { name: 'Kettle', pressed: true });
  fireEvent.click(screen.getByRole('button', { name: 'Random' }));
  expect(choices.getByRole('button', { pressed: true })).not.toBe(kettle);
  fireEvent.click(kettle);
  expect(choices.getByRole('button', { pressed: true })).toBe(kettle);
});

it('selects the portrait that matches the accent colour, and the colour that matches the portrait', () => {
  open({ targets: [usual] });
  fireEvent.click(screen.getByRole('button', { name: 'Customize avatar and color' }));
  const choices = within(screen.getByRole('group', { name: 'Crew portraits' }));
  fireEvent.click(screen.getByRole('button', { name: 'Red' }));
  expect(choices.getByRole('button', { name: 'Radio', pressed: true })).toBeTruthy();
  fireEvent.click(choices.getByRole('button', { name: 'Microscope' }));
  expect(screen.getByRole('button', { name: 'Teal' }).getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(choices.getByRole('button', { name: 'Kettle' }));
  expect(screen.getByRole('button', { name: 'Blue' }).getAttribute('aria-pressed')).toBe('true');
});

it('leaves the original picture selected if the browser cannot read a GIF', async () => {
  const create = vi.spyOn(teamApi, 'createAgent').mockResolvedValue({} as TeamAgent);
  const decode = vi.spyOn(HTMLImageElement.prototype, 'src', 'set').mockImplementation(function (
    this: HTMLImageElement,
  ) {
    this.dispatchEvent(new Event('error'));
  });
  open({ targets: [usual], avatar: 1 });
  fireEvent.click(screen.getByRole('button', { name: 'Customize avatar and color' }));
  fireEvent.change(document.querySelector('input[type=file]')!, {
    target: { files: [new File(['broken'], 'lamp.gif', { type: 'image/gif' })] },
  });
  expect((await screen.findByRole('alert')).textContent).toBe('Could not decode that image.');
  expect(decode).toHaveBeenCalledOnce();
  expect(screen.getByRole('button', { name: 'Desk lamp', pressed: true })).toBeTruthy();
  await save(create);
  expect(create.mock.calls[0]![1].avatarImage).toBeUndefined();
});

it('uses the project override over the global default', async () => {
  const spy = vi
    .spyOn(teamApi, 'projectDefaults')
    .mockResolvedValue(defaults(projOverride, projOverride));
  const create = vi.spyOn(teamApi, 'createAgent').mockResolvedValue({} as TeamAgent);
  open();
  await waitFor(() =>
    expect(screen.getByRole('button', { name: /^Model$/ }).textContent).toContain('Grok'),
  );
  expect(spy).toHaveBeenCalledWith(7);
  expect(await save(create)).toEqual([projOverride]);
});

it('keeps the models that come with a bot', async () => {
  const asked = vi.spyOn(teamApi, 'projectDefaults').mockResolvedValue(defaults(usual));
  const create = vi.spyOn(teamApi, 'createAgent').mockResolvedValue({} as TeamAgent);
  const targets = [{ ...blank.targets[0]!, model: 'haiku' }];
  open({ targets });
  expect(await save(create)).toEqual(targets);
  expect(asked).not.toHaveBeenCalled();
});

it('shows icons for installed providers and Add provider in the bot form', async () => {
  vi.spyOn(teamApi, 'projectDefaults').mockResolvedValue(defaults(usual));
  vi.spyOn(api, 'models').mockResolvedValue({ models: [], asOf: null, error: null });
  vi.spyOn(api, 'listProviders').mockResolvedValue(
    ['codex', 'muse', 'devin'].map((id) => ({
      id,
      name: id,
      binary: id,
      argsTemplate: [],
      description: '',
      available: id !== 'devin',
      resolvedPath: null,
      install: null,
    })),
  );
  open();
  const trigger = await screen.findByRole('button', { name: /^Model$/ });
  expect(trigger.querySelector('svg')).not.toBeNull();
  fireEvent.click(trigger);
  const rail = within(await screen.findByRole('group', { name: 'AI providers' }));
  await rail.findByRole('button', { name: 'Muse' });
  expect(rail.queryByRole('button', { name: 'Devin' })).toBeNull();
  for (const name of ['Codex', 'Muse', 'Add provider'])
    expect(rail.getByRole('button', { name }).querySelector('svg')).not.toBeNull();
});
