// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_RULES, type TeamAgent, type TeamThread } from '../../../shared/team';
import { accountsApi } from '../components/accountsApi';
import { BotDraftCard } from './AgentDialog';
import { teamApi } from './teamApi';

const target = { providerId: 'claude', model: 'haiku', reasoningEffort: null, accountId: null };
const agent: TeamAgent = {
  id: 1,
  projectId: 7,
  name: 'Atlas',
  title: 'Planner',
  instructions: 'Old instructions',
  targets: [target],
  switchAtPercent: 20,
  rules: { ...DEFAULT_RULES, work: 'edit', browser: 'listed', sites: ['example.com'] },
  canSend: true,
  place: null,
  createdAt: '2026-12-27T00:00:00Z',
  threads: [],
};

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
  vi.spyOn(accountsApi, 'list').mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('opens a new bot suggestion in AgentDialog, creates only on click, and drops the draft', async () => {
  const create = vi.spyOn(teamApi, 'createAgent').mockResolvedValue({} as TeamAgent);
  const drop = vi.spyOn(teamApi, 'dropBotDraft').mockResolvedValue(undefined);
  vi.spyOn(teamApi, 'botDraft').mockResolvedValue({
    kind: 'new',
    name: 'Iris',
    title: 'Reviewer',
    instructions: 'Check diffs carefully.',
    readsOnly: false,
  });
  const act = (fn: () => Promise<unknown>) => fn().then(() => undefined);

  render(
    <BotDraftCard
      thread={{ id: 5, botDraft: { kind: 'new', name: 'Iris' } } as TeamThread}
      agent={agent}
      agents={[agent]}
      act={act}
    />,
  );
  expect(screen.getByText(/suggested a new bot:/)).toBeTruthy();
  expect(create).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'Review' }));
  expect(await screen.findByText(/Atlas suggested this bot\./)).toBeTruthy();
  expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Iris');
  expect((screen.getByLabelText('What should it do?') as HTMLTextAreaElement).value).toBe(
    'Check diffs carefully.',
  );

  fireEvent.click(await screen.findByRole('button', { name: 'Create bot' }));
  await waitFor(() =>
    expect(create).toHaveBeenCalledWith(
      7,
      expect.objectContaining({
        name: 'Iris',
        title: 'Reviewer',
        instructions: 'Check diffs carefully.',
        rules: null,
      }),
    ),
  );
  await waitFor(() => expect(drop).toHaveBeenCalledWith(5));
});

it('starts a read-only suggested bot with project rules set to read', async () => {
  const projectRules = { ...DEFAULT_RULES, browser: 'off' as const };
  vi.spyOn(teamApi, 'rules').mockResolvedValue(projectRules);
  const create = vi.spyOn(teamApi, 'createAgent').mockResolvedValue({} as TeamAgent);
  const drop = vi.spyOn(teamApi, 'dropBotDraft').mockResolvedValue(undefined);
  vi.spyOn(teamApi, 'botDraft').mockResolvedValue({
    kind: 'new',
    name: 'Scout',
    title: 'Reader',
    instructions: 'Read docs only.',
    readsOnly: true,
  });
  const act = (fn: () => Promise<unknown>) => fn().then(() => undefined);

  render(
    <BotDraftCard
      thread={{ id: 6, botDraft: { kind: 'new', name: 'Scout' } } as TeamThread}
      agent={agent}
      agents={[agent]}
      act={act}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Review' }));
  await screen.findByText(/Atlas suggested this bot\./);
  const submit = await screen.findByRole<HTMLButtonElement>('button', { name: 'Create bot' });
  await waitFor(() => expect(submit.disabled).toBe(false));
  fireEvent.click(submit);

  await waitFor(() =>
    expect(create).toHaveBeenCalledWith(
      7,
      expect.objectContaining({
        name: 'Scout',
        rules: { ...projectRules, work: 'read' },
      }),
    ),
  );
  await waitFor(() => expect(drop).toHaveBeenCalledWith(6));
});

it('keeps the picture, accent, rules and targets when accepting a self-edit', async () => {
  const appearance = { avatar: 0, avatarImage: 'data:image/webp;base64,AAAA', color: '#2563eb' };
  const current = { ...agent, ...appearance };
  const update = vi.spyOn(teamApi, 'updateAgent').mockResolvedValue({} as TeamAgent);
  const drop = vi.spyOn(teamApi, 'dropBotDraft').mockResolvedValue(undefined);
  vi.spyOn(teamApi, 'botDraft').mockResolvedValue({
    kind: 'edit',
    name: 'Atlas',
    title: 'Lead planner',
    instructions: 'New instructions',
    readsOnly: false,
  });
  const act = (fn: () => Promise<unknown>) => fn().then(() => undefined);

  render(
    <BotDraftCard
      thread={{ id: 7, botDraft: { kind: 'edit', name: 'Atlas' } } as TeamThread}
      agent={current}
      agents={[current]}
      act={act}
    />,
  );
  expect(screen.getByText('Atlas suggested changes to itself')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Review' }));
  expect(await screen.findByText(/Atlas suggested these changes to itself\./)).toBeTruthy();

  // The dialog opens a moment after its text is there.
  fireEvent.click(await screen.findByRole('button', { name: 'Save' }));
  await waitFor(() =>
    expect(update).toHaveBeenCalledWith(1, {
      name: 'Atlas',
      title: 'Lead planner',
      instructions: 'New instructions',
      ...appearance,
      targets: agent.targets,
      inheritModels: false,
      switchAtPercent: 20,
      rules: agent.rules,
    }),
  );
  await waitFor(() => expect(drop).toHaveBeenCalledWith(7));
});

it('dismisses a suggestion without creating or updating any bot', async () => {
  const create = vi.spyOn(teamApi, 'createAgent').mockResolvedValue({} as TeamAgent);
  const update = vi.spyOn(teamApi, 'updateAgent').mockResolvedValue({} as TeamAgent);
  const drop = vi.spyOn(teamApi, 'dropBotDraft').mockResolvedValue(undefined);
  const act = (fn: () => Promise<unknown>) => fn().then(() => undefined);

  render(
    <BotDraftCard
      thread={{ id: 8, botDraft: { kind: 'new', name: 'Iris' } } as TeamThread}
      agent={agent}
      agents={[agent]}
      act={act}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
  await waitFor(() => expect(drop).toHaveBeenCalledWith(8));
  expect(create).not.toHaveBeenCalled();
  expect(update).not.toHaveBeenCalled();
});
