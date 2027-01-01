// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import type { Room } from '../../../shared/rooms';
import type { AgentSession, Card, ProjectSummary } from '../../../shared/types';
import type { TeamAgent, TeamDelivery } from '../../../shared/team';
import { api } from '../api';
import { teamApi } from '../team/teamApi';
import { NewCardDialog } from './NewCardDialog';

vi.mock('../api', () => ({
  api: {
    getPermissions: vi.fn(async () => ({ global: 'cli', providers: {} })),
    listProviders: vi.fn(async () => [
      { id: 'claude', name: 'Claude Code', binary: 'claude', available: true },
    ]),
    listSessions: vi.fn(async () => [
      { id: 12, name: 'Existing context', providerId: 'claude', status: 'running' },
    ]),
    listRuns: vi.fn(async () => []),
    listAttachments: vi.fn(async () => []),
    addCard: vi.fn(
      async (projectId, input) => ({ id: 9, projectId, key: 'PM-9', ...input }) as Card,
    ),
    attachCardToSession: vi.fn(async () => ({
      session: {} as AgentSession,
      queued: false,
      sent: true,
    })),
  },
}));
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  localStorage.clear();
});

it('offers the edit dialog session controls before saving, then creates and sends once', async () => {
  const onCreated = vi.fn();
  render(
    <MemoryRouter>
      <NewCardDialog open status="todo" projectId={1} onClose={vi.fn()} onCreated={onCreated} />
    </MemoryRouter>,
  );
  expect(screen.getByText('Get it done')).toBeTruthy();
  expect(await screen.findByRole('button', { name: /Add images/ })).toBeTruthy();
  fireEvent.click(await screen.findByRole('radio', { name: /Send to a running session/ }));
  expect(screen.getByRole('button', { name: 'Send to session' }).hasAttribute('disabled')).toBe(
    true,
  );
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Implement this' } });
  fireEvent.change(screen.getByLabelText('Description'), {
    target: { value: 'Acceptance criteria' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send to session' }));
  await waitFor(() => expect(api.attachCardToSession).toHaveBeenCalledWith(12, 9, true, undefined));
  expect(api.addCard).toHaveBeenCalledOnce();
  expect(api.addCard).toHaveBeenCalledWith(1, {
    title: 'Implement this',
    description: 'Acceptance criteria',
    status: 'todo',
  });
  expect(onCreated).toHaveBeenCalledOnce();
});

it('creates a card with no project on the global board as an All projects card (PM-138)', async () => {
  const onCreated = vi.fn();
  render(
    <MemoryRouter>
      <NewCardDialog
        open
        status="backlog"
        projects={[{ id: 1, name: 'Project' } as ProjectSummary]}
        onClose={vi.fn()}
        onCreated={onCreated}
      />
    </MemoryRouter>,
  );
  // The global board offers "All projects", so a title is all a card needs, and the picker
  // says the card can be assigned later.
  expect(screen.getByText(/belongs to no project yet/)).toBeTruthy();
  const create = screen.getByRole('button', { name: 'Create card' });
  expect(create.hasAttribute('disabled')).toBe(true);
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Draft' } });
  expect(create.hasAttribute('disabled')).toBe(false);
  fireEvent.click(create);
  await waitFor(() => expect(api.addCard).toHaveBeenCalledOnce());
  expect(api.addCard).toHaveBeenCalledWith(0, {
    title: 'Draft',
    description: '',
    status: 'backlog',
  });
  expect(onCreated).toHaveBeenCalledOnce();
});

it('does not create a card on cancel', () => {
  const close = vi.fn();
  render(
    <MemoryRouter>
      <NewCardDialog
        open
        status="backlog"
        projects={[{ id: 1, name: 'Project' } as ProjectSummary]}
        onClose={close}
        onCreated={vi.fn()}
      />
    </MemoryRouter>,
  );
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Draft' } });
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(close).toHaveBeenCalledOnce();
  expect(api.addCard).not.toHaveBeenCalled();
});

it('gives a new card to a bot and opens the conversation', async () => {
  const atlas = {
    id: 4,
    projectId: 1,
    name: 'Atlas',
    title: 'Lead',
    targets: [],
    threads: [{ id: 9, main: true }],
  } as unknown as TeamAgent;
  vi.spyOn(teamApi, 'team').mockResolvedValue([atlas]);
  const send = vi.spyOn(teamApi, 'send').mockResolvedValue({} as TeamDelivery);
  const Where = () => <output>{useLocation().pathname + useLocation().search}</output>;
  render(
    <MemoryRouter>
      <NewCardDialog open status="backlog" projectId={1} onClose={vi.fn()} onCreated={vi.fn()} />
      <Where />
    </MemoryRouter>,
  );
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Fix the price' } });
  fireEvent.click(await screen.findByRole('radio', { name: /Give it to a bot or a channel/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith(9, expect.stringContaining('work on card')),
  );
  expect(api.addCard).toHaveBeenCalled();
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe('/projects/1?chat=9'));
});

it('gives a new card to a channel, but not to one without a lead', async () => {
  const bot = {
    id: 4,
    projectId: 1,
    name: 'Atlas',
    title: '',
    targets: [],
    threads: [{ id: 9, main: true }],
  };
  vi.spyOn(teamApi, 'team').mockResolvedValue([bot as unknown as TeamAgent]);
  vi.spyOn(teamApi, 'rooms').mockResolvedValue([
    { id: 4, projectId: 1, name: 'Launch', leadId: 4 },
    { id: 5, projectId: 1, name: 'Lost', leadId: null },
  ] as unknown as Room[]);
  const send = vi.spyOn(teamApi, 'send');
  const before = send.mock.calls.length;
  const post = vi.spyOn(teamApi, 'post').mockResolvedValue(undefined);
  const Where = () => <output>{useLocation().pathname + useLocation().search}</output>;
  render(
    <MemoryRouter>
      <NewCardDialog open status="backlog" projectId={1} onClose={vi.fn()} onCreated={vi.fn()} />
      <Where />
    </MemoryRouter>,
  );
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Fix the price' } });
  fireEvent.click(await screen.findByRole('radio', { name: /Give it to a bot or a channel/ }));
  fireEvent.click(screen.getByRole('button', { name: /^Bot/ }));
  expect(screen.queryByRole('option', { name: /Lost/ })).toBeNull();
  fireEvent.click(within(screen.getByRole('option', { name: /Launch/ })).getByRole('button'));
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(4, expect.stringContaining('work on card')),
  );
  expect(send.mock.calls.length).toBe(before);
  // The title may be a stranger's, and the message is the owner's word.
  expect(post.mock.calls[0]![1]).not.toContain('Fix the price');
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe('/projects/1?chat=c4'));
});

it('starts from a prefilled title and notes, such as an SOP gap (PM-322)', async () => {
  render(
    <MemoryRouter>
      <NewCardDialog
        open
        status="todo"
        projectId={1}
        initial={{ title: 'SOP: Roadmap', description: 'Found: No ROADMAP.md' }}
        onClose={vi.fn()}
        onCreated={vi.fn()}
      />
    </MemoryRouter>,
  );
  expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('SOP: Roadmap');
  expect((screen.getByLabelText('Description') as HTMLTextAreaElement).value).toBe(
    'Found: No ROADMAP.md',
  );
});

it('begins with the title, so that typing goes there', () => {
  render(
    <MemoryRouter>
      <NewCardDialog open status="todo" projectId={1} onClose={vi.fn()} onCreated={vi.fn()} />
    </MemoryRouter>,
  );
  expect(document.activeElement).toBe(screen.getByLabelText('Title'));
});
