// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BOT_LISTINGS } from '../../../shared/marketplace';
import type { SpecialistRun } from '../../../shared/specialists';
import {
  BOT_COLORS,
  DEFAULT_RULES,
  OWN_LOGIN,
  type TeamAgent,
  type TeamDelivery,
  type TeamThread,
} from '../../../shared/team';
import { api } from '../api';
import { maySaveSignIn } from './words';
import { installShortcuts, useShortcutFallback } from '../shortcuts';
import { TeamPanel } from './TeamPanel';
import { forgetKept } from './useKept';
import { teamApi } from './teamApi';

const target = { providerId: 'claude', model: 'haiku', reasoningEffort: null, accountId: null };
const thread = (id: number, agentId: number, over: Partial<TeamThread> = {}): TeamThread => ({
  id,
  agentId,
  title: 'Main',
  main: true,
  archived: false,
  sessionId: id + 100,
  target,
  onBackup: null,
  context: null,
  compacting: false,
  state: 'idle',
  asks: [],
  live: '',
  terminal: false,
  queued: 0,
  waitingFor: [],
  unread: 0,
  browser: null,
  last: null,
  ...over,
});
const agent = (id: number, name: string, threads: TeamThread[]): TeamAgent => ({
  id,
  projectId: 1,
  name,
  title: '',
  instructions: '',
  targets: [target],
  switchAtPercent: null,
  rules: null,
  canSend: true,
  place: null,
  createdAt: '2026-12-25T10:00:00Z',
  threads,
});
const at = (minute: number) => `2026-12-25T10:0${minute}:00Z`;
const message = (id: number, over: Partial<TeamDelivery>): TeamDelivery => ({
  id,
  kind: 'request',
  from: { kind: 'owner' },
  to: { agentId: 1, threadId: 1, name: 'Atlas' },
  body: 'What is the price?',
  status: 'completed',
  reason: null,
  answer: null,
  quiet: false,
  held: false,
  context: null,
  replyTo: null,
  createdAt: '2026-12-25T10:00:00Z',
  startedAt: null,
  endedAt: null,
  ...over,
});

const PROVIDERS = [
  { id: 'claude', available: false },
  { id: 'codex', available: true },
];
let team: TeamAgent[];
let messages: Record<number, TeamDelivery[]>;
let runs: SpecialistRun[];
let calls: { method: string; url: string; body: unknown }[];

beforeEach(() => {
  calls = [];
  messages = {};
  runs = [];
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    calls.push({ method, url, body: init?.body ? JSON.parse(init.body as string) : null });
    if (method === 'DELETE') return new Response(null, { status: 204 });
    const history = /threads\/(\d+)\/messages/.exec(url);
    const answer =
      method === 'GET' && url.endsWith('/team')
        ? team
        : method === 'GET' && history
          ? (messages[Number(history[1])] ?? [])
          : url.includes('/agents/models/')
            ? MODELS
            : url.endsWith('/team/new-bot-model')
              ? { providerId: 'codex', model: null, reasoningEffort: null, accountId: null }
              : url.endsWith('/team/defaults')
                ? {
                    bot: null,
                    subagent: null,
                    effectiveBot: {
                      providerId: 'codex',
                      model: null,
                      reasoningEffort: null,
                      accountId: null,
                    },
                    effectiveSubagent: {
                      providerId: 'codex',
                      model: null,
                      reasoningEffort: null,
                      accountId: null,
                    },
                  }
                : url.includes('/agents/providers')
                  ? PROVIDERS
                  : url.endsWith('/team/rules')
                    ? DEFAULT_RULES
                    : url.includes('/specialists/runs')
                      ? runs
                      : method === 'GET'
                        ? []
                        : url.endsWith('/team/agents')
                          ? agent(9, 'Forge', [thread(9, 9)])
                          : url.endsWith('/threads')
                            ? thread(1, 1)
                            : { ok: true };
    return new Response(JSON.stringify(answer), { status: 200 });
  });
});
afterEach(() => {
  cleanup();
  forgetKept();
  sessionStorage.clear();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const MODELS = {
  models: [
    {
      id: 'default',
      label: 'Opus 9',
      description: null,
      efforts: ['low', 'high'],
      isDefault: true,
    },
    { id: 'haiku', label: 'Haiku 9', description: 'Fastest', efforts: ['low'], isDefault: false },
    { id: 'spare', label: 'Spare 1', description: null, efforts: [], isDefault: false },
  ],
  asOf: '2026-12-25T10:00:00Z',
  error: null,
};
let project = 100;
const show = (url = '/') =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <TeamPanel projectId={project++} visible />
    </MemoryRouter>,
  );

it('opens the pinned half of a turn in its own thread and updates the highlight on a second jump', async () => {
  team = [
    agent(1, 'Atlas', [
      thread(1, 1),
      thread(2, 1, { title: 'Release', main: false, archived: true }),
    ]),
  ];
  const turn = message(42, {
    body: 'When do we ship?',
    answer: 'On Friday.',
    endedAt: at(5),
    pinned: ['body', 'answer'],
  });
  messages[2] = [turn];
  const item = { threadId: 2, threadTitle: 'Release', messageId: 42, at: at(5) };
  const pins = vi.spyOn(teamApi, 'pins').mockResolvedValue({
    items: [
      { ...item, id: 2, part: 'answer', preview: 'On Friday.' },
      { ...item, id: 1, part: 'body', preview: 'When do we ship?' },
    ],
    before: null,
  });
  show('/?tab=bots&chat=1');
  const openPins = async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'More actions for Atlas' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Pinned messages' }));
  };
  await screen.findByRole('button', { name: 'More actions for Atlas' });
  expect(pins).not.toHaveBeenCalled();
  await openPins();
  const reply = await screen.findByRole('link', { name: /On Friday/ });
  expect(reply.getAttribute('href')).toBe('/?tab=bots&chat=2&message=42');
  fireEvent.click(reply);
  await waitFor(() =>
    expect(document.querySelector('.team-answer.is-found')?.textContent).toContain('On Friday.'),
  );
  await openPins();
  fireEvent.click(await screen.findByRole('link', { name: /When do we ship/ }));
  await waitFor(() =>
    expect(document.querySelector('.team-owner.is-found')?.textContent).toContain(
      'When do we ship?',
    ),
  );
  expect(document.querySelector('.team-answer.is-found')).toBeNull();
  expect(calls.some((c) => c.url.includes('/archive'))).toBe(false);
});

it('retries a failed list request and keeps the pin until unpin succeeds', async () => {
  team = [agent(1, 'Atlas', [thread(1, 1)])];
  const item = {
    threadId: 1,
    threadTitle: 'Main',
    messageId: 42,
    at: at(5),
    id: 1,
    part: 'answer' as const,
    preview: 'On Friday.',
  };
  vi.spyOn(teamApi, 'pins')
    .mockRejectedValueOnce(new Error('Unavailable'))
    .mockResolvedValue({ items: [item], before: null });
  const save = vi
    .spyOn(teamApi, 'setPin')
    .mockRejectedValueOnce(new Error('Unable to save'))
    .mockResolvedValue(undefined);
  show('/?chat=1');
  fireEvent.click(await screen.findByRole('button', { name: 'More actions for Atlas' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Pinned messages' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  const unpin = await screen.findByRole('button', { name: 'Unpin answer in Main' });
  fireEvent.click(unpin);
  await screen.findByText('Unable to save');
  expect(save).toHaveBeenCalledWith(1, 42, 'answer', false);
  expect(screen.getByRole('link', { name: /On Friday/ })).toBeTruthy();
  fireEvent.click(unpin);
  await screen.findByText(/Open More beside/);
  expect(screen.queryByText('Unable to save')).toBeNull();
});

it('pins the owner message during work and offers pinning the reply once it is finished', async () => {
  team = [agent(1, 'Atlas', [thread(1, 1)])];
  messages[1] = [message(7, { status: 'running', answer: 'Draft' })];
  show('/?chat=1');
  fireEvent.click(await screen.findByRole('button', { name: 'More actions for this message' }));
  const pin = await screen.findByRole('menuitem', { name: 'Pin message' });
  expect(screen.queryByRole('button', { name: 'More actions for this answer' })).toBeNull();
  messages[1] = [message(7, { endedAt: at(5), answer: 'Final', pinned: ['body'] })];
  fireEvent.click(pin);
  expect(
    (await screen.findByRole('button', { name: 'Unpin message' })).getAttribute('aria-pressed'),
  ).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: 'More actions for this answer' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Pin answer' }));
  await waitFor(() =>
    expect(calls.filter((c) => c.url.endsWith('/pins')).map((c) => c.body)).toEqual([
      { messageId: 7, part: 'body', pinned: true },
      { messageId: 7, part: 'answer', pinned: true },
    ]),
  );
});

it('reacts to a specific update without talking to the bot and toggles that reaction off', async () => {
  team = [agent(1, 'Atlas', [thread(1, 1)])];
  const part = '7d2f9074-dfb9-4343-bd30-ffb02d4cee54';
  const turn = message(12, {
    replies: [{ id: part, at: at(2), text: 'First reply' }],
    answer: 'Second reply',
    endedAt: at(4),
  });
  messages[1] = [turn];
  show();
  const update = (await screen.findByText('First reply')).closest('article')!;
  const react = within(update).getByRole('button', { name: 'React' });
  fireEvent.click(react);
  const like = await screen.findByRole('menuitem', { name: 'Like' });
  fireEvent.keyDown(like, { key: 'ArrowRight' });
  expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Love' }));
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  expect(document.activeElement).toBe(react);
  fireEvent.click(react);
  messages[1] = [{ ...turn, reactions: { [part]: 'like' } }];
  fireEvent.click(screen.getByRole('menuitem', { name: 'Like' }));
  const remove = await within(update).findByRole('button', { name: 'Remove reaction: Like' });
  expect(document.activeElement).toBe(react);
  messages[1] = [turn];
  fireEvent.click(remove);
  await waitFor(() =>
    expect(screen.queryByRole('button', { name: 'Remove reaction: Like' })).toBeNull(),
  );
  expect(document.activeElement).toBe(
    within(update).getByRole('button', { name: 'More actions for this update' }),
  );
  expect(calls.filter((c) => c.url.endsWith('/reaction')).map((c) => c.body)).toEqual([
    { messageId: 12, part, reaction: 'like' },
    { messageId: 12, part, reaction: null },
  ]);
  expect(calls.filter((c) => c.method === 'POST' && c.url.endsWith('/messages'))).toEqual([]);
});

it('keeps a quoted draft in its thread across a switch and a reload, and sends only the reference', async () => {
  team = [agent(1, 'Atlas', [thread(1, 1), thread(2, 1, { main: false, title: 'Notes' })])];
  messages[1] = [message(5, { answer: 'First answer', endedAt: at(2) })];
  show('/?chat=1');
  const input = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message Atlas' });
  const row = (await screen.findByText('First answer')).closest('article')!;
  fireEvent.change(input(), { target: { value: 'More detail?' } });
  fireEvent.click(within(row).getByRole('button', { name: 'More actions for this answer' }));
  expect(screen.queryByRole('menuitem', { name: 'React' })).toBeNull();
  expect(screen.queryByRole('menuitem', { name: 'Reply' })).toBeNull();
  fireEvent.click(within(row).getByRole('button', { name: 'Reply' }));
  expect(document.activeElement).toBe(input());
  expect(input().value).toBe('More detail?');
  expect(screen.getByText('Replying to Atlas')).toBeTruthy();
  expect(localStorage.getItem('pb-team-quote-1')).not.toContain('First answer');
  cleanup();
  show('/?chat=2');
  await screen.findByRole('textbox', { name: 'Message Atlas' });
  expect(input().value).toBe('');
  expect(screen.queryByText('Replying to Atlas')).toBeNull();
  cleanup();
  show('/?chat=1');
  await screen.findByText('Replying to Atlas');
  fireEvent.keyDown(input(), { key: 'Escape' });
  expect(input().value).toBe('More detail?');
  expect(screen.queryByText('Replying to Atlas')).toBeNull();
  const owner = (await screen.findByText('What is the price?')).closest(
    '.team-owner',
  ) as HTMLElement;
  fireEvent.click(within(owner).getByRole('button', { name: 'Reply' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await waitFor(() => expect(input().value).toBe(''));
  expect(localStorage.getItem('pb-team-quote-1')).toBeNull();
  expect(
    calls.filter((c) => c.method === 'POST' && c.url.endsWith('/messages')).map((c) => c.body),
  ).toEqual([
    { text: 'More detail?', requestId: expect.any(String), quote: { messageId: 5, part: 'body' } },
  ]);
});

it('keeps an explicit unread mark until the owner reopens the thread', async () => {
  team = [agent(1, 'Atlas', [thread(1, 1)])];
  messages[1] = [message(3, { answer: 'Check this later.', endedAt: at(2) })];
  show('/?chat=1');
  fireEvent.click(await screen.findByRole('button', { name: 'More actions for this answer' }));
  team = [agent(1, 'Atlas', [thread(1, 1, { unread: 1 })])];
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Mark unread' }));
  const row = await screen.findByRole('button', { name: /Atlas.*1 unread/ });
  expect(calls.filter((c) => c.url.endsWith('/unread')).map((c) => c.body)).toEqual([
    { messageId: 3 },
  ]);
  expect(calls.filter((c) => c.url.endsWith('/read'))).toHaveLength(0);
  fireEvent.click(row);
  await waitFor(() => expect(calls.filter((c) => c.url.endsWith('/read'))).toHaveLength(1));
});

it('offers reading only with a local voice and stops when the owner leaves', async () => {
  team = [agent(1, 'Atlas', [thread(1, 1)])];
  messages[1] = [message(8, { answer: 'Check this later.', endedAt: at(2) })];
  const voices = [{ default: true, lang: 'en', localService: false }];
  const speech = Object.assign(new EventTarget(), {
    getVoices: () => voices,
    speak: vi.fn(),
    cancel: vi.fn(),
  });
  vi.stubGlobal('speechSynthesis', speech);
  vi.stubGlobal(
    'SpeechSynthesisUtterance',
    class {
      constructor(public text: string) {}
    },
  );
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'More actions for this answer' }));
  expect(screen.queryByRole('menuitem', { name: 'Read aloud' })).toBeNull();
  voices.push({ default: false, lang: 'en', localService: true });
  act(() => {
    speech.dispatchEvent(new Event('voiceschanged'));
  });
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Read aloud' }));
  expect(speech.speak).toHaveBeenCalledWith(
    expect.objectContaining({ voice: voices[1], text: 'Check this later.' }),
  );
  expect(screen.getByRole('button', { name: 'Stop reading' })).toBeTruthy();
  speech.cancel.mockClear();
  cleanup();
  expect(speech.cancel).toHaveBeenCalledTimes(1);
});

it('shows who is unread, working or needs the owner, in words', async () => {
  team = [
    agent(1, 'Atlas', [thread(1, 1, { waitingFor: ['Forge'], state: 'waiting' })]),
    agent(2, 'Forge', [
      thread(2, 2),
      thread(3, 2, { title: 'Prices', main: false, state: 'needs-you', unread: 2 }),
    ]),
  ];
  show();
  const list = await screen.findByRole('complementary', { name: 'Bots' });
  expect(within(list).getByRole('button', { name: /Atlas.*Waiting for Forge/ })).toBeTruthy();
  const forge = within(list).getByRole('button', { name: /Forge.*Needs you.*2 unread/ });
  // It opens the thread that wants attention, not the main one.
  fireEvent.click(forge);
  await waitFor(() =>
    expect(screen.getByRole('button', { name: /^Prices/ }).getAttribute('aria-current')).toBe(
      'page',
    ),
  );
  expect(screen.getByRole('link', { name: 'Answer it' }).getAttribute('href')).toBe(
    '/workspace?open=103',
  );
  await waitFor(() => expect(calls.some((c) => c.url === '/api/team/threads/3/read')).toBe(true));
});

it('groups bots but keeps pinned bots and questions outside folders', async () => {
  team = [
    { ...agent(1, 'Atlas', [thread(1, 1)]), folder: 'Review' },
    { ...agent(2, 'Forge', [thread(2, 2)]), folder: 'Review', place: 'pinned' },
    { ...agent(3, 'Nova', [thread(3, 3, { state: 'needs-you' })]), folder: 'Review' },
  ];
  show();
  const group = (await screen.findByText('Review')).closest('details')!;
  expect(group.querySelector('.team-folder-count')?.textContent).toBe('1');
  expect(group.textContent).toContain('Atlas');
  expect(group.textContent).not.toContain('Forge');
  expect(group.textContent).not.toContain('Nova');
});

it('has pinned bots on top and hidden ones put away, unless they want something', async () => {
  const quiet = { ...agent(4, 'Quill', [thread(4, 4)]), place: 'hidden' as const };
  const asks = {
    ...agent(3, 'Nova', [thread(3, 3, { state: 'needs-you' })]),
    place: 'hidden' as const,
  };
  team = [
    agent(1, 'Atlas', [thread(1, 1)]),
    { ...agent(2, 'Forge', [thread(2, 2)]), place: 'pinned' },
    asks,
    quiet,
  ];
  show();
  const list = await screen.findByRole('complementary', { name: 'Bots' });
  const pins = within(list).getByRole('group', { name: 'Pinned bots' });
  expect(
    within(pins)
      .getAllByRole('button')
      .map((b) => b.textContent),
  ).toEqual(['Forge']);
  const order = [...list.querySelectorAll('button[data-bot-id]')].map((r) => r.textContent!);
  expect(order.map((t) => /Forge|Atlas|Nova|Quill/.exec(t)![0])).toEqual([
    'Forge',
    'Atlas',
    'Nova',
    'Quill',
  ]);
  const away = within(list).getByText('Hidden (1)').closest('details')!;
  expect(away.open).toBe(false);
  expect(away.textContent).toContain('Quill');
  expect(away.textContent).not.toContain('Nova');
});

it('keeps every pin in the shortcut row, with keyboard switching, unread counts and Unpin', async () => {
  installShortcuts();
  team = [
    agent(1, 'Quill', [thread(1, 1)]),
    ...Array.from({ length: 9 }, (_, i) => ({
      ...agent(i + 2, 'Pin ' + i, [thread(i + 2, i + 2, { unread: i })]),
      place: 'pinned' as const,
    })),
  ];
  show('/?chat=1');
  const pins = await screen.findByRole('group', { name: 'Pinned bots' });
  expect(within(pins).getAllByRole('button')).toHaveLength(9);
  expect(within(pins).queryByText('Quill')).toBeNull();
  const last = within(pins).getByRole('button', { name: 'Pin 8, 8 unread' });
  fireEvent.keyDown(document.body, { key: 'ArrowUp', ctrlKey: true });
  await screen.findByPlaceholderText('Message Pin 8');
  expect(last.getAttribute('aria-current')).toBe('true');
  fireEvent.contextMenu(last);
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Unpin' }));
  await waitFor(() =>
    expect(calls.find((c) => c.url === '/api/team/agents/10/place')?.body).toEqual({
      place: null,
    }),
  );
  fireEvent.click(screen.getByRole('button', { name: /Unread/ }));
  expect(screen.queryByRole('group', { name: 'Pinned bots' })).toBeNull();
  expect(screen.getAllByRole('button', { name: /Pin 7\s*pinned/ })).toHaveLength(1);
});

it('shows the exchange with a teammate between the question and the final answer', async () => {
  team = [agent(1, 'Atlas', [thread(1, 1)]), agent(2, 'Forge', [thread(2, 2)])];
  const forge = { agentId: 2, threadId: 2, name: 'Forge' };
  const atlas = { agentId: 1, threadId: 1, name: 'Atlas' };
  messages[1] = [
    message(1, { answer: 'I asked Forge.' }),
    message(2, { from: { kind: 'agent', ...atlas }, to: forge, body: 'Read the README' }),
    message(3, {
      kind: 'result',
      from: { kind: 'agent', ...forge },
      body: 'It says 19 USD',
      answer: 'Doubled, that is **38 USD**.',
    }),
  ];
  show();
  const log = await screen.findByRole('log');
  await within(log).findByText('38 USD');
  const text = log.textContent!;
  const order = ['What is the price?', 'I asked Forge.', 'Asked Forge', 'Forge answered', '38 USD'];
  expect(order.map((t) => text.indexOf(t))).toEqual(
    order.map((t) => text.indexOf(t)).sort((a, b) => a - b),
  );
  expect(order.every((t) => text.includes(t))).toBe(true);
});

it('opens what a bot wrote as a skill in a form of its own, not in that of the message box', async () => {
  team = [agent(1, 'Atlas', [thread(1, 1, { draft: 'Product text' })])];
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Read it' }));
  const dialog = await screen.findByRole('dialog', { name: 'New skill' });
  // A browser sends no form that is inside another one.
  expect(dialog.closest('form')).toBeNull();
});

it('shows a subagent in the turn that called it, with the backup that did the job', async () => {
  team = [agent(1, 'Atlas', [thread(1, 1)])];
  messages[1] = [
    message(1, { startedAt: at(0), answer: 'Here is the logo.' }),
    message(2, { body: 'Thanks', startedAt: at(5), answer: 'Any time.' }),
  ];
  const codex = {
    providerId: 'codex' as const,
    model: null,
    reasoningEffort: null,
    accountId: null,
  };
  runs = [
    {
      id: 4,
      specialistId: 1,
      specialistName: 'Illustrator',
      sessionId: 101,
      projectId: 1,
      task: 'Draw a logo',
      status: 'completed',
      attempts: [
        {
          target: codex,
          startedAt: at(1),
          endedAt: at(1),
          outcome: 'failed',
          reason: 'Out of credits',
        },
        {
          target: { ...codex, providerId: 'claude' },
          startedAt: at(1),
          endedAt: at(2),
          outcome: 'completed',
          reason: null,
        },
      ],
      answer: 'Saved logo.svg',
      files: ['logo.svg'],
      error: null,
      createdAt: at(1),
      startedAt: at(1),
      endedAt: at(2),
    },
  ];
  show();
  const log = await screen.findByRole('log');
  await within(log).findByText('Subagent Illustrator');
  const text = log.textContent!;
  const order = [
    'What is the price?',
    'Subagent Illustrator',
    'Claude Code, a backup',
    'Codex could not do it: Out of credits',
    'Saved logo.svg',
    'Here is the logo.',
    'Thanks',
  ];
  expect(order.filter((t) => !text.includes(t))).toEqual([]);
  expect(order.map((t) => text.indexOf(t))).toEqual(
    order.map((t) => text.indexOf(t)).sort((a, b) => a - b),
  );
});

it('keeps the original message reachable from its pin after an empty retry', async () => {
  team = [agent(1, 'Atlas', [thread(1, 1)])];
  messages[1] = [
    message(5, {
      body: 'Check the draft',
      status: 'interrupted',
      endedAt: at(1),
      again: true,
      pinned: ['body'],
    }),
    message(6, { body: 'Check the draft', answer: 'All done.', endedAt: at(2) }),
  ];
  show('/?chat=1&message=5');
  const pin = await screen.findByRole('button', { name: 'Unpin message' });
  expect(pin.closest('.is-found')?.getAttribute('data-message')).toBe('5');
  expect(screen.getAllByText('Check the draft')).toHaveLength(2);
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
});

it('shows a calm Stopped status with Retry and hides superseded empty retries', async () => {
  team = [agent(1, 'Atlas', [thread(1, 1)])];
  messages[1] = [
    message(5, { body: 'First try', status: 'interrupted', reason: 'You stopped it', again: true }),
    message(6, {
      body: 'Had partial work',
      answer: 'Partway done',
      status: 'interrupted',
      reason: 'You stopped it',
      again: true,
    }),
    message(7, { body: 'Latest try', status: 'interrupted', reason: 'You stopped it' }),
  ];
  show();
  const stopped = await screen.findByText('Stopped');
  expect(stopped.closest('.team-status')?.classList.contains('is-bad')).toBe(false);
  expect(screen.queryByText('First try')).toBeNull();
  expect(screen.getByText('Had partial work')).toBeTruthy();
  expect(screen.getByText('Retried')).toBeTruthy();
  expect(screen.getAllByRole('button', { name: 'Retry' })).toHaveLength(1);
});

it('offers one explicit resume after a restart, including on older saved turns', async () => {
  team = [agent(1, 'Atlas', [thread(1, 1)])];
  messages[1] = [
    message(5, {
      body: 'Check the draft',
      status: 'interrupted',
      reason: 'It was restarted before this was finished',
      answer: 'I checked the first section.',
    }),
    ...[6, 7].map((id) =>
      message(id, {
        body: 'Part ' + id,
        status: 'interrupted',
        reason: 'The AI tool restarted before it confirmed the result.',
        retryGroup: { lastId: 7, count: 2 },
      }),
    ),
  ];
  show();
  const resume = await screen.findByRole('button', { name: 'Resume' });
  expect(resume.closest('.team-status')?.classList.contains('is-bad')).toBe(false);
  expect(screen.getByText('I checked the first section.')).toBeTruthy();
  expect(screen.queryByText(/Stopped:|It was restarted/)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  expect(calls.some((c) => c.url.endsWith('/retry'))).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Resume 2 messages' }));
  await waitFor(() =>
    expect(calls).toContainEqual({
      method: 'POST',
      url: '/api/team/messages/7/retry',
      body: { together: 2 },
    }),
  );
});

it('shows one Stop result and one retry for the messages of the same turn', async () => {
  team = [agent(1, 'Atlas', [thread(1, 1)])];
  const retryGroup = { lastId: 7, count: 3 };
  messages[1] = ['First part', 'Second part', 'One more thing'].map((body, i) =>
    message(i + 5, { body, status: 'interrupted', reason: 'You stopped it', retryGroup }),
  );
  show();
  const retry = await screen.findByRole('button', { name: 'Retry 3 messages' });
  expect(screen.getAllByText('Stopped')).toHaveLength(1);
  expect(screen.getAllByRole('button', { name: /Retry/ })).toHaveLength(1);
  for (const m of messages[1]) expect(screen.getByText(m.body)).toBeTruthy();
  fireEvent.click(retry);
  await waitFor(() =>
    expect(calls).toContainEqual({
      method: 'POST',
      url: '/api/team/messages/7/retry',
      body: { together: 3 },
    }),
  );
});

it('summarizes waiting follow-ups once and keeps an icon and Cancel for each', async () => {
  team = [agent(1, 'Atlas', [thread(1, 1)])];
  messages[1] = [
    message(5, { body: 'First message', status: 'running', endedAt: null }),
    message(6, { body: 'Second message', status: 'queued', behind: true, endedAt: null }),
    message(7, { body: 'Third message', status: 'queued', behind: true, endedAt: null }),
  ];
  show();
  expect(await screen.findByText('2 follow-ups waiting')).toBeTruthy();
  expect(screen.queryByText('Queued')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Do it now' })).toBeNull();
  const cancels = screen.getAllByRole('button', { name: 'Cancel' });
  expect(cancels).toHaveLength(2);
  expect(cancels[0]!.querySelector('svg')).toBeTruthy();
  fireEvent.click(cancels[0]!);
  await waitFor(() =>
    expect(calls.some((c) => c.url === '/api/team/messages/6/cancel')).toBe(true),
  );
});

it('sends with Enter, keeps the text when that fails, and offers a failed message again', async () => {
  team = [agent(1, 'Atlas', [thread(1, 1)])];
  messages[1] = [message(5, { status: 'failed', reason: 'Its CLI stopped' })];
  show();
  const box = await screen.findByRole('textbox', { name: 'Message Atlas' });
  fireEvent.change(box, { target: { value: 'Hello' } });
  fireEvent.keyDown(box, { key: 'Enter', shiftKey: true });
  expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/messages'))).toBe(false);
  fireEvent.keyDown(box, { key: 'Enter' });
  await waitFor(() =>
    expect(calls).toContainEqual({
      method: 'POST',
      url: '/api/team/threads/1/messages',
      body: { text: 'Hello', requestId: expect.any(String) },
    }),
  );
  await waitFor(() => expect((box as HTMLTextAreaElement).value).toBe(''));
  expect(await screen.findByText('Failed: Its CLI stopped')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await waitFor(() => expect(calls.some((c) => c.url === '/api/team/messages/5/retry')).toBe(true));

  vi.stubGlobal('fetch', async () => new Response('{"error":"Queue is full"}', { status: 409 }));
  fireEvent.change(box, { target: { value: 'Again' } });
  fireEvent.keyDown(box, { key: 'Enter' });
  await screen.findAllByText('Queue is full');
  expect((box as HTMLTextAreaElement).value).toBe('Again');
});

it('starts a team of three with one click, on a CLI that is installed', async () => {
  team = [];
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Start with a team of three' }));
  await waitFor(() => {
    const made = calls.filter((c) => c.method === 'POST' && c.url.endsWith('/team/agents'));
    expect(made.map((c) => (c.body as TeamAgent).name)).toEqual(['Atlas', 'Forge', 'Iris']);
    expect((made[0]!.body as TeamAgent).targets[0]!.providerId).toBe('codex');
  });
  // With subagents to call, on the installed CLI only.
  await waitFor(() => {
    const made = calls.filter((c) => c.method === 'POST' && c.url === '/api/specialists');
    expect(made.map((c) => c.body)).toMatchObject([
      { name: 'Illustrator', projectId: null, targets: [{ providerId: 'codex' }] },
      { name: 'Second opinion', projectId: null, targets: [{ providerId: 'codex' }] },
    ]);
  });
});

it('adds a backup to the project model when creating a bot', async () => {
  team = [];
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'or make your own bot' }));
  const dialog = document.querySelector('dialog.team-dialog') as HTMLElement;
  fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Nova' } });
  fireEvent.click(await within(dialog).findByText('Add a backup'));
  fireEvent.click(await within(dialog).findByText('Haiku 9'));
  fireEvent.click(within(dialog).getByText('Create bot'));
  await waitFor(() => {
    const made = calls.find((c) => c.method === 'POST' && c.url.endsWith('/team/agents'));
    expect(made?.body).toMatchObject({
      name: 'Nova',
      inheritModels: false,
      targets: [
        // Only Codex is installed. Adding a backup must keep the project's first choice.
        { providerId: 'codex', model: null },
        { providerId: 'codex', model: 'haiku' },
      ],
    });
  });
});

it('lets the owner allow what a bot waits for, and shows no terminal it does not have', async () => {
  const ask = {
    id: 'p1',
    kind: 'approval' as const,
    title: 'Write',
    detail: 'a.txt',
    questions: [],
  };
  team = [agent(1, 'Atlas', [thread(1, 1, { state: 'needs-you', asks: [ask] })])];
  show();
  const card = await screen.findByRole('region', { name: 'Atlas wants to use Write' });
  expect(within(card).getByText('a.txt')).toBeTruthy();
  expect(screen.queryByRole('link', { name: /terminal|Answer it/ })).toBeNull();
  fireEvent.click(within(card).getByRole('button', { name: 'Allow' }));
  await waitFor(() =>
    expect(calls.find((c) => c.url === '/api/team/threads/1/asks')?.body).toEqual({
      ask: 'p1',
      allow: true,
    }),
  );
});

it('shows what a bot wants to change, and where', async () => {
  const files = [
    { path: 'a.txt', kind: 'change' as const, patch: '@@ -1,1 +1,1 @@\n-tulip\n+lily' },
    {
      path: 'C:/other/b.ps1',
      kind: 'add' as const,
      patch: '+x',
      cut: true,
      place: 'outside' as const,
    },
    { path: 'c.txt', kind: 'change' as const, patch: null },
  ];
  const ask = {
    id: 'p',
    kind: 'approval' as const,
    title: 'Change files',
    detail: '',
    questions: [],
  };
  team = [agent(1, 'Atlas', [thread(1, 1, { state: 'needs-you', asks: [{ ...ask, files }] })])];
  show();
  const card = await screen.findByRole('region', { name: 'Atlas wants to change files' });
  const [a, b, c] = within(card).getAllByRole('listitem');
  expect(a!.textContent).toBe('a.txt+1−1-tulip\n+lily\n');
  expect(b!.textContent).toMatch(/New file.*Outside this project.*This is not all of it/s);
  expect(c!.textContent).toContain('not known');
});

it('answers a question with an option or own words', async () => {
  const ask = {
    id: 'q1',
    kind: 'question' as const,
    title: 'Which?',
    detail: '',
    questions: [
      {
        id: 'Which?',
        question: 'Which?',
        options: [
          { label: 'Red', description: 'Warm' },
          { label: 'Blue', description: '' },
        ],
        several: false,
      },
    ],
  };
  team = [agent(1, 'Atlas', [thread(1, 1, { state: 'needs-you', asks: [ask] })])];
  show();
  const answer = await screen.findByRole('button', { name: 'Answer' });
  expect((answer as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('radio', { name: /Red/ }));
  fireEvent.click(screen.getByRole('radio', { name: /Blue/ }));
  fireEvent.click(answer);
  await waitFor(() =>
    expect(calls.find((c) => c.url === '/api/team/threads/1/asks')?.body).toEqual({
      ask: 'q1',
      allow: true,
      answers: { 'Which?': 'Blue' },
    }),
  );
});

it('shows live model thinking and recent steps while working, toggles cleanly, and keeps Stop available', async () => {
  localStorage.removeItem('pb.team.liveStepsOpen');
  team = [
    agent(1, 'Atlas', [
      thread(1, 1, {
        state: 'working',
        live: 'Checking the tests.',
        progress: {
          count: 8,
          recent: [
            {
              id: 't1',
              kind: 'thinking',
              action: 'Thinking',
              detail: 'Inspecting the failing assertion first.',
              status: 'completed',
            },
            {
              id: 's1',
              kind: 'tool',
              action: 'Searching files',
              detail: 'Grep progress',
              status: 'failed',
              error: 'ripgrep exited 2',
            },
            {
              id: 's2',
              kind: 'tool',
              action: 'Running a command',
              detail: 'npm test',
              status: 'started',
            },
          ],
        },
      }),
    ]),
  ];
  show();
  const chat = await screen.findByRole('region', { name: 'Conversation with Atlas' });
  const summary = within(chat).getByText('8 steps').closest('summary')!;
  const list = screen.getByRole('complementary', { name: 'Bots' });
  expect(within(list).getByText('Running a command')).toBeTruthy();
  expect(within(list).getByText('8 steps')).toBeTruthy();
  expect(list.textContent).not.toContain('npm test');
  const details = summary.closest('details')!;
  expect(details.open).toBe(false);
  expect(summary.textContent).toContain('Running a command');
  expect(summary.textContent).not.toContain('npm test');
  expect(screen.getByText('Checking the tests.')).toBeTruthy();
  expect(screen.queryByRole('list', { name: 'Recent steps' })).toBeNull();
  details.open = true;
  fireEvent(details, new Event('toggle'));
  expect(screen.getByRole('list', { name: 'Recent steps' }).getAttribute('start')).toBe('6');
  expect(screen.getByText('Inspecting the failing assertion first.')).toBeTruthy();
  expect(screen.getByText('npm test')).toBeTruthy();
  expect(screen.getByText('Failed')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Show error' }));
  expect(screen.getByText('ripgrep exited 2')).toBeTruthy();
  const stop = screen.getByRole('button', { name: 'Stop Atlas' });
  expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
  expect(stop.querySelector(':scope > svg[aria-hidden="true"]:first-child rect')).toBeTruthy();
  fireEvent.click(stop);
  await waitFor(() => expect(calls.some((c) => c.url === '/api/team/threads/1/stop')).toBe(true));
});

it('draws public messages in place and keeps new replies after pending owner messages', async () => {
  team = [
    agent(1, 'Atlas', [thread(1, 1, { state: 'working', liveFor: 6, live: 'Earlier answer' })]),
  ];
  messages[1] = [
    message(5, {
      body: 'Check it',
      status: 'running',
      createdAt: at(1),
      replies: [
        { id: 'r1', text: 'Earlier answer', at: at(1) },
        { id: 'r2', text: 'Follow-up update', at: at(5) },
      ],
    }),
    message(6, {
      body: 'And the price',
      status: 'running',
      createdAt: at(2),
      writing: 'The price is',
    }),
    message(7, { body: 'Also check stock', status: 'queued', createdAt: at(3), behind: true }),
  ];
  show();
  await screen.findByText('The price is');
  const log = screen.getByRole('log', { name: 'Messages' });
  expect(within(log).getAllByText('Earlier answer')).toHaveLength(1);
  expect(log.querySelectorAll('.team-answer-bubble').length).toBeGreaterThanOrEqual(3);
  expect(log.textContent).toMatch(
    /Check it.*Earlier answer.*And the price.*Also check stock.*Follow-up update.*The price is/s,
  );
  expect(within(log).getByRole('button', { name: 'Cancel' })).toBeTruthy();
});

it('shows what a bot is writing, and stops it', async () => {
  team = [agent(1, 'Atlas', [thread(1, 1, { state: 'working', live: 'The price is' })])];
  show();
  expect(await screen.findByText('The price is')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Stop Atlas' }));
  await waitFor(() => expect(calls.some((c) => c.url === '/api/team/threads/1/stop')).toBe(true));
});

it('asks before a message goes to another bot, when the owner wants that', async () => {
  team = [
    agent(1, 'Atlas', [thread(1, 1, { state: 'needs-you' })]),
    agent(2, 'Forge', [thread(2, 2)]),
  ];
  messages[1] = [
    message(5, {
      from: { kind: 'agent', agentId: 1, threadId: 1, name: 'Atlas' },
      to: { agentId: 2, threadId: 2, name: 'Forge' },
      status: 'queued',
      held: true,
    }),
  ];
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Send to Forge' }));
  await waitFor(() =>
    expect(calls.find((c) => c.url === '/api/team/messages/5/release')?.body).toEqual({
      allow: true,
    }),
  );
});

it('starts a bot’s own rules from the project’s', async () => {
  team = [agent(1, 'Atlas', [thread(1, 1)]), agent(2, 'Forge', [thread(2, 2)])];
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'More actions for Atlas' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Edit Atlas' }));
  fireEvent.click(screen.getByRole('button', { name: /^Rules/ }));
  fireEvent.click(
    within(screen.getByRole('option', { name: 'Its own rules' })).getByRole('button'),
  );
  fireEvent.click(await screen.findByRole('button', { name: /^May talk to/ }));
  fireEvent.click(
    within(screen.getByRole('option', { name: /Only the bots/ })).getByRole('button'),
  );
  fireEvent.click(screen.getByRole('checkbox', { name: 'Forge' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() =>
    expect(calls.find((c) => c.method === 'PUT')?.body).toMatchObject({
      name: 'Atlas',
      rules: { talksTo: [2], context: 'message', maxHops: 8 },
    }),
  );
});

it('offers first tasks that fit the bot, and leaves an unfinished one to be completed', async () => {
  const designer = BOT_LISTINGS.find((b) => b.title === 'Interface designer')!;
  team = [
    {
      ...agent(1, 'Mine', [thread(1, 1)]),
      title: ' interface designer',
      instructions: designer.instructions,
    },
    { ...agent(2, 'Gus', [thread(2, 2)]), title: 'Gardener', instructions: 'Water the plants.' },
  ];
  const view = show('/?chat=1');
  // In the chat and in the list of bots.
  await waitFor(() => expect(screen.getAllByText(designer.does)).toHaveLength(2));
  expect(screen.queryByText(designer.instructions)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Make this screen easier…' }));
  expect(screen.getByRole<HTMLTextAreaElement>('textbox').value).toBe('Make this screen easier: ');
  view.unmount();
  show('/?chat=2');
  await waitFor(() => expect(screen.getAllByText('Water the plants.')).toHaveLength(2));
  expect(screen.getByRole('button', { name: 'Give me a short tour of this project' })).toBeTruthy();
});

it('shows the bot and its open threads as tabs, and all of its threads in one list', async () => {
  const last = { text: 'Done.', at: '2026-12-25T08:00:00Z' };
  team = [
    agent(1, 'Atlas', [
      thread(1, 1),
      thread(3, 1, { title: 'Prices', main: false, unread: 2, last }),
      thread(5, 1, { title: 'Logo', main: false, last }),
      thread(6, 1, { title: 'Busy', main: false, last, state: 'working' }),
      thread(4, 1, { title: 'Old idea', main: false, archived: true }),
    ]),
  ];
  localStorage.clear();
  const view = show('/?chat=1');
  const tabs = await screen.findByRole('navigation', { name: 'Threads of Atlas' });
  expect(
    within(tabs)
      .getAllByRole('button')
      .map((b) => b.textContent),
  ).toEqual(['Atlas']);

  // The list opens one, which gets a tab. Closing that tab archives nothing.
  const count = screen.getByRole('button', { name: '4 threads, something new' });
  fireEvent.click(count);
  fireEvent.click(screen.getByRole('menuitem', { name: /^Prices 2 unread/ }));
  await waitFor(() =>
    expect(within(tabs).getByRole('button', { name: 'Prices' }).getAttribute('aria-current')).toBe(
      'page',
    ),
  );
  view.unmount();
  show('/?chat=1');
  fireEvent.click(await screen.findByRole('button', { name: 'Close Prices' }));
  expect(screen.queryByRole('button', { name: 'Close Prices' })).toBeNull();
  expect(calls.some((c) => c.method === 'PATCH')).toBe(false);

  // Only what is done and read goes away together.
  fireEvent.click(screen.getByRole('button', { name: /^4 threads/ }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Archive finished threads' }));
  const patch = (id: number, archived: boolean) => ({
    method: 'PATCH',
    url: `/api/team/threads/${id}`,
    body: { archived },
  });
  await waitFor(() => expect(calls).toContainEqual(patch(5, true)));
  expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(1);

  fireEvent.click(screen.getByRole('button', { name: /^4 threads/ }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Archived (1)' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Old idea' }));
  await waitFor(() => expect(calls).toContainEqual(patch(4, false)));

  fireEvent.click(screen.getByRole('button', { name: 'New thread' }));
  await waitFor(() =>
    expect(calls).toContainEqual({
      method: 'POST',
      url: '/api/team/agents/1/threads',
      body: {},
    }),
  );
});

it('changes the model from the message box, with names and efforts from the tool', async () => {
  team = [agent(1, 'Atlas', [thread(1, 1)])];
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Model: Claude Code, Haiku 9' }));
  const panel = screen.getByRole('dialog', { name: 'Model for Atlas' });
  fireEvent.click(within(panel).getByRole('button', { name: 'Effort' }));
  fireEvent.click(await screen.findByRole('option', { name: 'Low' }));
  await waitFor(() =>
    expect(calls.find((c) => c.method === 'PATCH' || c.method === 'PUT')?.body).toMatchObject({
      name: 'Atlas',
      targets: [{ providerId: 'claude', model: 'haiku', reasoningEffort: 'low' }],
    }),
  );
  calls.length = 0;
  // Another tool only shows its models until one is picked.
  fireEvent.click(within(panel).getByRole('button', { name: 'Codex' }));
  fireEvent.click(await within(panel).findByRole('button', { name: /Haiku 9/ }));
  await waitFor(() =>
    expect(calls.filter((c) => c.method !== 'GET').map((c) => c.body)).toMatchObject([
      {
        targets: [{ providerId: 'codex', model: 'haiku', reasoningEffort: null, accountId: null }],
      },
    ]),
  );
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Model for Atlas' })).toBeNull());
});

it('keeps inheritance on a repeat pick and promotes a backup without duplicating it', async () => {
  const backup = { ...target, providerId: 'codex' };
  team = [{ ...agent(1, 'Atlas', [thread(1, 1)]), inheritModels: true, targets: [target, backup] }];
  show();
  const trigger = await screen.findByRole('button', { name: 'Model: Claude Code, Haiku 9' });
  fireEvent.click(trigger);
  fireEvent.click(await screen.findByRole('button', { name: 'Haiku 9' }));
  await waitFor(() => expect(trigger.getAttribute('aria-expanded')).toBe('false'));
  expect(calls.some((c) => c.method === 'PUT')).toBe(false);
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('button', { name: 'Codex' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Haiku 9' }));
  await waitFor(() =>
    expect(calls.find((c) => c.method === 'PUT')?.body).toMatchObject({
      inheritModels: false,
      targets: [backup, target],
    }),
  );
});

it('changes the model of one side thread alone', async () => {
  team = [agent(1, 'Atlas', [thread(1, 1), thread(2, 1, { main: false, title: 'Idea' })])];
  show('/projects/1?tab=bots&chat=2');
  fireEvent.click(await screen.findByRole('button', { name: 'Model: Claude Code, Haiku 9' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Only for this thread' }));
  await waitFor(() =>
    expect(calls.filter((c) => c.method === 'PATCH')).toContainEqual({
      method: 'PATCH',
      url: '/api/team/threads/2',
      body: { model: target },
    }),
  );
});

it('ignores a poll that arrives after a newer model choice', async () => {
  const original = agent(1, 'Atlas', [thread(1, 1)]);
  const updated = { ...original, targets: [{ ...target, model: 'spare', accountId: 7 }] };
  let release!: (agents: TeamAgent[]) => void;
  const slow = new Promise<TeamAgent[]>((resolve) => {
    release = resolve;
  });
  const read = vi.spyOn(teamApi, 'team').mockReturnValueOnce(slow).mockResolvedValue([updated]);
  const projectId = project++;
  const renderList = (visible: boolean) => (
    <MemoryRouter>
      <TeamPanel projectId={projectId} visible={visible} />
    </MemoryRouter>
  );
  const { rerender } = render(renderList(true));
  await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  rerender(renderList(false));
  rerender(renderList(true));
  const button = await screen.findByRole('button', {
    name: /Model: Claude Code, Spare 1, Selected login/,
  });
  await act(async () => release([original]));
  expect(button.title).toContain('Spare 1, Selected login');
  expect(button.isConnected).toBe(true);
});

it('edits the active backup in place without pinning its pool login or replacing the first choice', async () => {
  const backup = { ...target, providerId: 'codex' };
  const running = { ...backup, accountId: 7 };
  const other = { ...backup, model: 'spare' };
  team = [
    {
      ...agent(1, 'Atlas', [
        thread(1, 1, { target: running, onBackup: { reason: 'Limit reached', until: null } }),
      ]),
      targets: [target, other, backup],
      switchAtPercent: 10,
      inheritModels: true,
    },
  ];
  show();
  const button = await screen.findByRole('button', {
    name: 'Model: Codex, Haiku 9, Selected login',
  });
  expect(document.querySelector('.team-notice')).toBeNull();
  fireEvent.click(button);
  expect(screen.queryByText(/Limit reached/)).toBeNull();
  expect(screen.getByRole('button', { name: 'Codex', pressed: true })).toBeTruthy();
  fireEvent.click(await screen.findByRole('button', { name: 'Haiku 9', pressed: true }));
  await waitFor(() => expect(button.getAttribute('aria-expanded')).toBe('false'));
  expect(calls.some((c) => c.method !== 'GET')).toBe(false);
  fireEvent.click(button);
  fireEvent.click(await screen.findByRole('button', { name: 'Effort' }));
  fireEvent.click(await screen.findByRole('option', { name: 'Low' }));
  await waitFor(() =>
    expect(calls.find((c) => c.method === 'PUT')?.body).toMatchObject({
      targets: [target, other, { ...backup, reasoningEffort: 'low' }],
      switchAtPercent: 10,
      inheritModels: false,
    }),
  );
});

it.each([7, null])(
  'keeps the saved pin %s when the same provider is temporarily on another login',
  async (accountId) => {
    const first = { ...target, providerId: 'codex', accountId };
    const backup = { ...first, model: 'spare', accountId: 8 };
    team = [
      {
        ...agent(1, 'Atlas', [
          thread(1, 1, {
            target: backup,
            onBackup: { reason: 'Limit reached', until: null },
          }),
        ]),
        targets: [first, backup],
      },
    ];
    show();
    fireEvent.click(await screen.findByRole('button', { name: /Model: Codex, Spare 1/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Haiku 9' }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PUT')?.body).toMatchObject({
        targets: [first, backup],
      }),
    );
  },
);

it('uses the computer login catalog for a backup pinned to this computer', async () => {
  const backup = { ...target, providerId: 'codex', accountId: OWN_LOGIN };
  const models = vi.spyOn(api, 'models').mockResolvedValue(MODELS);
  team = [
    {
      ...agent(1, 'Atlas', [
        thread(1, 1, {
          target: { ...backup, accountId: null },
          onBackup: { reason: 'Limit reached', until: null },
        }),
      ]),
      targets: [target, backup],
    },
  ];
  show();
  const trigger = await screen.findByRole('button', { name: /^Model: Codex, Haiku 9/ });
  expect(models).toHaveBeenCalledWith('codex', false, OWN_LOGIN);
  expect(trigger.textContent).toContain('Account 1');
  fireEvent.click(trigger);
  expect(screen.getByRole('button', { name: 'Login' }).title).toBe('Account 1');
  fireEvent.click(screen.getByRole('button', { name: 'Effort' }));
  fireEvent.click(await screen.findByRole('option', { name: 'Low' }));
  await waitFor(() =>
    expect(calls.find((c) => c.method === 'PUT')?.body).toMatchObject({
      targets: [target, { ...backup, reasoningEffort: 'low' }],
    }),
  );
});

it('keeps a side thread’s own choice and the bot’s backups separate', async () => {
  const ownModel = { ...target, providerId: 'grok' };
  const backup = { ...target, providerId: 'codex', accountId: 7 };
  team = [
    {
      ...agent(1, 'Atlas', [
        thread(1, 1),
        thread(2, 1, {
          main: false,
          ownModel,
          target: backup,
          onBackup: { reason: 'Limit reached', until: null },
        }),
      ]),
      targets: [target, backup],
    },
  ];
  show('/projects/1?tab=bots&chat=2');
  fireEvent.click(
    await screen.findByRole('button', { name: 'Model: Codex, Haiku 9, Selected login' }),
  );
  const panel = within(screen.getByRole('dialog', { name: 'Model for Atlas' }));
  expect(panel.getByRole('button', { name: 'Haiku 9', pressed: true })).toBeTruthy();
  expect(panel.getByRole<HTMLButtonElement>('button', { name: 'Effort' }).disabled).toBe(true);
  expect(panel.getByRole<HTMLButtonElement>('button', { name: 'Login' }).disabled).toBe(true);
  fireEvent.click(panel.getByRole('button', { name: 'Spare 1' }));
  await waitFor(() =>
    expect(calls.filter((c) => c.method !== 'GET')).toEqual([
      {
        method: 'PATCH',
        url: '/api/team/threads/2',
        body: { model: { ...target, providerId: 'codex', model: 'spare' } },
      },
    ]),
  );
});

it('opens the thread matching a phone preview and keeps hidden or archived work out of shortcuts', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  const last = (text: string, day: number) => ({ text, at: `2026-12-${day}T10:00:00Z` });
  team = [
    agent(1, 'Atlas', [
      thread(1, 1, { last: last('Today', 29) }),
      thread(4, 1, { title: 'Report', main: false, last: last('Yesterday', 28) }),
      thread(5, 1, { main: false, archived: true, last: last('Old', 30) }),
    ]),
    { ...agent(2, 'Forge', [thread(2, 2)]), place: 'pinned' },
    { ...agent(3, 'Scout', [thread(3, 3, { last: last('Hidden', 30) })]), place: 'hidden' },
  ];
  show();
  const shortcuts = await screen.findByRole('group', { name: 'Pinned bots' });
  expect(
    within(shortcuts)
      .getAllByRole('button')
      .map((b) => b.textContent),
  ).toEqual(['Forge']);
  expect(screen.queryByRole('searchbox')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Filter bots' }));
  const search = screen.getByRole('searchbox');
  fireEvent.change(search, { target: { value: 'yesterday' } });
  expect(calls.some((c) => c.url.endsWith('/read'))).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: /Atlas.*Yesterday/ }));
  await waitFor(() =>
    expect(calls.some((c) => c.url.startsWith('/api/team/threads/4/messages'))).toBe(true),
  );
});

it('keeps phone search with the filters and returns focus after clearing and closing it', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  team = [agent(1, 'Atlas', [thread(1, 1)]), agent(2, 'Forge', [thread(2, 2, { unread: 1 })])];
  show();
  const filters = await screen.findByRole('group', { name: 'Filter bots' });
  expect(screen.queryByRole('group', { name: 'Pinned bots' })).toBeNull();
  const toggle = within(filters).getByRole('button', { name: 'Filter bots' });
  expect(within(filters).getAllByRole('button').at(-1)).toBe(toggle);
  expect(screen.getAllByRole('button', { name: 'Filter bots' })).toHaveLength(1);
  fireEvent.click(toggle);
  const search = screen.getByRole('searchbox');
  expect(document.activeElement).toBe(search);
  fireEvent.change(search, { target: { value: 'atlas' } });
  expect(screen.queryByRole('button', { name: /^Forge/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
  expect(document.activeElement).toBe(search);
  expect(screen.getByRole('button', { name: /^Forge/ })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Close search' }));
  expect(screen.queryByRole('searchbox')).toBeNull();
  expect(document.activeElement).toBe(toggle);
});

it('starts a fresh thread only on an explicit phone pick, even with the unread filter on', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  team = [agent(1, 'Atlas', [thread(1, 1)]), agent(2, 'Forge', [thread(2, 2)])];
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Filter bots' }));
  const search = screen.getByRole('searchbox');
  fireEvent.click(screen.getByRole('button', { name: 'Unread' }));
  fireEvent.change(search, { target: { value: '@AT' } });
  const creates = () => calls.filter((c) => c.method === 'POST' && c.url.endsWith('/threads'));
  expect(creates()).toHaveLength(0);
  const pick = screen.getByRole('button', { name: 'Atlas' });
  fireEvent.click(pick);
  fireEvent.click(pick);
  await waitFor(() =>
    expect(calls.some((c) => c.url.startsWith('/api/team/threads/1/messages'))).toBe(true),
  );
  expect(creates().map((c) => c.url)).toEqual(['/api/team/agents/1/threads']);
  expect(screen.queryByRole('searchbox')).toBeNull();
});

it('keeps the current activity by the composer with Stop and an accessible phone thread menu', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  const progress = {
    count: 1,
    recent: [{ action: 'Reading a file', status: 'started' as const }],
    tasks: [{ text: 'Prepare release', state: 'active' as const }],
    updates: [{ after: 0, text: 'The release is ready.' }],
  };
  team = [
    agent(1, 'Atlas', [
      thread(1, 1, { progress, live: 'The release is ready.', state: 'working' }),
      thread(2, 1, { title: 'Release', main: false }),
    ]),
  ];
  show('/?chat=1');
  const chat = await screen.findByRole('region', { name: 'Conversation with Atlas' });
  const activity = await within(chat).findByRole('button', { name: /Reading a file/ });
  expect(activity.closest('.team-scroll')).toBeNull();
  expect(screen.getAllByText('The release is ready.')).toHaveLength(1);
  expect(screen.getByText('Prepare release')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Stop Atlas' }).querySelector('svg rect')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Atlas, 2 threads' }));
  fireEvent.click(screen.getByRole('menuitem', { name: /Release/ }));
  expect(await screen.findByRole('button', { name: 'Atlas, Release, 2 threads' })).toBeTruthy();
  expect(screen.queryByText('Prepare release')).toBeNull();
});

it('on a phone shows the way in without bots, and leaves messages behind the list unread', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('max-width: 768px'),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  team = [];
  const { container, unmount } = show();
  await screen.findByRole('button', { name: 'Start with a team of three' });
  expect(container.querySelector('.team')!.classList.contains('is-empty')).toBe(true);
  unmount();
  team = [agent(1, 'Atlas', [thread(1, 1, { unread: 1 })])];
  show();
  expect(await screen.findByRole('button', { name: /Atlas.*1 unread/ })).toBeTruthy();
  expect(calls.some((c) => c.url.endsWith('/read'))).toBe(false);
});

it('colours a channel browser by the watched bot’s ID even when two projects have an Atlas', async () => {
  vi.stubGlobal(
    'EventSource',
    class {
      close() {}
    },
  );
  const page = {
    title: 'Reading room',
    url: 'https://reading.test/',
    control: 'bot' as const,
    asked: null,
    wantsSignIn: false,
    signIn: null,
    press: null,
  };
  vi.spyOn(teamApi, 'teams').mockResolvedValue([
    {
      projectId: 1,
      projectName: 'Studio',
      agents: [{ ...agent(1, 'Atlas', [thread(11, 1)]), color: BOT_COLORS[1] }],
      rooms: [],
    },
    {
      projectId: 2,
      projectName: 'Shop',
      agents: [{ ...agent(2, 'Atlas', [thread(12, 2)]), projectId: 2, color: BOT_COLORS[3] }],
      rooms: [
        {
          id: 7,
          projectId: 2,
          name: 'Planning',
          purpose: '',
          leadId: 2,
          members: [{ ...thread(13, 2, { browser: page }), name: 'Atlas', threadId: 13 }],
          busy: false,
          needsYou: false,
          unread: 0,
          last: null,
        },
      ],
    },
  ]);
  render(
    <MemoryRouter initialEntries={['/bots?chat=c7']}>
      <TeamPanel projectId={null} visible />
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByRole('button', { name: /^Reading room/ }));
  const panel = screen.getByRole('complementary', { name: 'Browser of Atlas' });
  expect(panel.style.getPropertyValue('--browser-tab-color')).toBe(BOT_COLORS[3]);
});

it('shows a bot’s page, hands it to the owner and gives it back', async () => {
  const feeds: { url: string; onmessage?: (e: { data: string }) => void; close: () => void }[] = [];
  vi.stubGlobal(
    'EventSource',
    class {
      static CLOSED = 2;
      onmessage?: (e: { data: string }) => void;
      close = vi.fn();
      constructor(readonly url: string) {
        feeds.push(this);
      }
    },
  );
  const page = { title: 'Sign in', url: 'https://shop.com/login', control: 'bot' as const };
  team = [
    agent(1, 'Atlas', [
      thread(1, 1, {
        state: 'needs-you',
        browser: {
          ...page,
          asked: 'Sign in to the shop',
          wantsSignIn: false,
          signIn: null,
          press: null,
        },
      }),
    ]),
  ];
  show('/?chat=1');
  fireEvent.click(await screen.findByRole('button', { name: /^Sign in to the shop/ }));
  const panel = screen.getByRole('complementary', { name: 'Browser of Atlas' });
  const state = {
    inputId: 'view-one',
    reopen: null,
    tabs: [
      {
        id: 'a',
        title: 'Sign in',
        url: page.url,
        active: true,
        pinned: false,
        loading: false,
        canDuplicate: true,
      },
    ],
    url: page.url,
    title: 'Sign in',
    loading: false,
    control: 'bot',
    asked: 'Sign in to the shop',
    wantsSignIn: false,
    signIn: null,
    press: null,
    width: 1280,
    height: 800,
  };
  const push = (more: object, image: string | null = null) =>
    act(async () =>
      feeds[0]!.onmessage!({
        data: JSON.stringify({ v: 1, state: { ...state, ...more }, image }),
      }),
    );
  await push({});
  expect(within(panel).getByText('Atlas asks:')).toBeTruthy();
  const address = within(panel).getByRole<HTMLInputElement>('textbox', { name: 'Address' });
  expect(address.value).toBe('shop.com/login');
  expect(address.readOnly).toBe(true);
  // While the bot has it, the picture takes no typing.
  expect(within(panel).queryByRole('textbox', { name: /^Type into/ })).toBeNull();

  fireEvent.click(within(panel).getByRole('button', { name: 'Take over' }));
  await waitFor(() =>
    expect(calls.find((c) => c.url === '/api/team/threads/1/browser/control')?.body).toMatchObject({
      control: 'owner',
      size: { scale: 1 },
    }),
  );
  HTMLImageElement.prototype.decode = () => Promise.resolve();
  await push({ control: 'owner', inputId: 'view-owner' }, 'eA==');
  fireEvent.focus(address);
  fireEvent.change(address, { target: { value: 'shop.com/help' } });
  fireEvent.submit(address);
  await waitFor(() =>
    expect(calls.find((c) => c.url.endsWith('/browser/go'))?.body).toEqual({
      view: 'view-owner',
      move: { action: 'go', url: 'shop.com/help' },
    }),
  );
  fireEvent.input(within(panel).getByRole('textbox', { name: /^Type into/ }), {
    target: { value: 'a' },
  });
  await waitFor(() =>
    expect(calls.find((c) => c.url.endsWith('/browser/input'))?.body).toEqual({
      view: 'view-owner',
      events: [{ type: 'text', text: 'a' }],
    }),
  );
  expect(within(panel).getByRole('button', { name: 'Give it back' })).toBeTruthy();
  fireEvent.click(within(panel).getByRole('button', { name: 'Hide the browser' }));
  expect(feeds[0]!.close).toHaveBeenCalled();
});

it('lets the owner list the websites a bot may visit', async () => {
  team = [agent(1, 'Atlas', [thread(1, 1)])];
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'More actions for Atlas' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Edit Atlas' }));
  fireEvent.click(screen.getByRole('button', { name: /^Rules/ }));
  fireEvent.click(
    within(screen.getByRole('option', { name: 'Its own rules' })).getByRole('button'),
  );
  fireEvent.click(await screen.findByRole('button', { name: /^Its web browser/ }));
  fireEvent.click(
    within(screen.getByRole('option', { name: 'Only websites I list' })).getByRole('button'),
  );
  const site = screen.getByRole('textbox', { name: 'Add a website' });
  fireEvent.change(site, { target: { value: 'https://www.Shop.com/a' } });
  fireEvent.keyDown(site, { key: 'Enter' });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() =>
    expect(calls.find((c) => c.method === 'PUT')?.body).toMatchObject({
      rules: { browser: 'listed', sites: ['shop.com'] },
    }),
  );
});

it('asks before a bot uses a saved sign-in', async () => {
  team = [
    agent(1, 'Atlas', [
      thread(1, 1, {
        state: 'needs-you',
        browser: {
          title: 'Sign in',
          url: 'https://shop.com/login',
          control: 'bot',
          asked: 'May it sign in with “Shop”?',
          wantsSignIn: false,
          signIn: 'q1',
          press: null,
        },
      }),
    ]),
  ];
  show('/?chat=1');
  const card = await screen.findByRole('region', { name: 'Atlas asks' });
  expect(card.textContent).toContain('May it sign in with “Shop”?');
  expect(card.textContent).toContain('shop.com/login');
  fireEvent.click(within(card).getByRole('button', { name: 'Allow' }));
  await waitFor(() =>
    expect(calls).toContainEqual({
      method: 'POST',
      url: '/api/team/threads/1/browser/allow',
      body: { id: 'q1', allow: true },
    }),
  );
});

it('saves a sign-in where a bot asks for one, and lets it go on', async () => {
  const projectId = project;
  const page = { title: 'Sign in', url: 'https://shop.com/login?next=1', control: 'bot' as const };
  const browser = {
    ...page,
    asked: 'Sign in to the shop',
    wantsSignIn: true,
    signIn: null,
    press: null,
  };
  team = [
    { ...agent(1, 'Atlas', [thread(1, 1, { state: 'needs-you', browser })]), projectId },
    { ...agent(2, 'Forge', [thread(2, 2)]), projectId },
  ];
  show('/?chat=1');
  const card = await screen.findByRole('region', { name: 'Atlas asks' });
  fireEvent.click(within(card).getByRole('button', { name: 'Save the sign-in' }));
  expect(screen.getByLabelText<HTMLInputElement>('Website').value).toBe('shop.com');
  fireEvent.change(screen.getByLabelText('User name or email'), { target: { value: 'mo' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() =>
    expect(calls.find((c) => c.url === '/api/team/threads/1/browser/saved')).toBeTruthy(),
  );
  const saved = calls.find(
    (c) => c.method === 'POST' && c.url === `/api/projects/${projectId}/vault`,
  );
  expect(saved?.body).toMatchObject({ site: 'shop.com', usedBy: [1], ask: true });
  await waitFor(() => expect(screen.queryByLabelText('Password')).toBeNull());

  // From another device the vault would refuse it after the password was typed.
  expect(maySaveSignIn(browser)).toBe(true);
  vi.stubGlobal('location', { hostname: 'bots.example.com' });
  expect(maySaveSignIn(browser)).toBe(false);
});

it('keeps computer-only tool and key requests out of a remote chat', async () => {
  vi.stubGlobal('location', new URL('https://studio.example.test/'));
  const keyAsk = { name: 'Weather', variable: 'WEATHER_KEY', why: 'Check tomorrow’s forecast' };
  team = [{ ...agent(1, 'Atlas', [thread(1, 1, { keyAsk })]), projectId: project }];
  show('/?chat=1');
  expect(await screen.findByText('Add this key on the computer running ProjectBot.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Add key' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Not now' })).toBeTruthy();
  expect(calls.some((c) => c.url.endsWith('/tool-suggestions'))).toBe(false);
});

it.each(['vault', 'tools'])(
  'explains how to manage %s from a remote link without polling',
  async (view) => {
    vi.stubGlobal('location', new URL('https://studio.example.test/'));
    team = [{ ...agent(1, 'Atlas', [thread(1, 1)]), projectId: project }];
    show('/?chat=' + view);
    expect(
      await screen.findByText(/on the computer running ProjectBot. Open the project menu/),
    ).toBeTruthy();
    expect(
      calls.some((c) => /\/(vault|tool-servers|tool-suggestions|ai-training)\b/.test(c.url)),
    ).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Show bots' }));
    expect(await screen.findByRole('button', { name: 'More for this project' })).toBeTruthy();
  },
);

it('takes the keyboard into a view and back to the button that opened it', async () => {
  team = [{ ...agent(1, 'Atlas', [thread(1, 1)]), projectId: project }];
  show('/');
  const more = await screen.findByRole('button', { name: 'More for this project' });
  more.focus();
  fireEvent.click(more);
  fireEvent.click(screen.getByRole('menuitem', { name: 'Vault' }));
  const vault = await screen.findByRole('region', { name: 'Vault' });
  await waitFor(() => expect(document.activeElement).toBe(vault));
  fireEvent.click(screen.getByRole('button', { name: 'Back to bots' }));
  await waitFor(() => expect(document.activeElement).toBe(more));
});

it('saves a sign-in for the bots, named after its website', async () => {
  const projectId = project;
  team = [
    { ...agent(1, 'Atlas', [thread(1, 1)]), projectId },
    { ...agent(2, 'Forge', [thread(2, 2)]), projectId },
  ];
  show('/?chat=vault');
  fireEvent.click(await screen.findByRole('button', { name: 'Add a sign-in' }));
  fireEvent.change(screen.getByLabelText('Website'), { target: { value: 'www.shop.com/login' } });
  fireEvent.change(screen.getByLabelText('User name or email'), { target: { value: 'mo' } });
  const password = screen.getByLabelText<HTMLInputElement>('Password');
  expect(password.type).toBe('password');
  fireEvent.change(password, { target: { value: 'secret' } });
  fireEvent.click(screen.getByRole('button', { name: /^Who may use it/ }));
  fireEvent.click(
    within(screen.getByRole('option', { name: 'Only the bots ticked here' })).getByRole('button'),
  );
  fireEvent.click(screen.getByRole('checkbox', { name: 'Forge' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() =>
    expect(
      calls.find((c) => c.url === `/api/projects/${projectId}/vault` && c.method === 'POST')?.body,
    ).toEqual({
      name: 'Shop',
      hint: '',
      site: 'www.shop.com/login',
      username: 'mo',
      password: 'secret',
      usedBy: [2],
      ask: true,
    }),
  );
});

it('opens the vault from a bot and saves a key for the bots it is for', async () => {
  const projectId = project;
  team = [
    { ...agent(1, 'Atlas', [thread(1, 1)]), projectId },
    { ...agent(2, 'Forge', [thread(2, 2)]), projectId },
  ];
  show('/');
  fireEvent.click(await screen.findByRole('button', { name: 'More actions for Atlas' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Project tools' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Vault: sign-ins and keys' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Add a key' }));
  fireEvent.change(screen.getByLabelText('What it is for'), { target: { value: 'Stripe test' } });
  const value = screen.getByLabelText<HTMLInputElement>('Key');
  expect(value.type).toBe('password');
  fireEvent.change(value, { target: { value: 'made-up' } });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Forge' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() =>
    expect(
      calls.find((c) => c.url === `/api/projects/${projectId}/vault/keys` && c.method === 'POST')
        ?.body,
    ).toEqual({
      name: 'Stripe test',
      hint: '',
      variable: 'STRIPE_TEST_API_KEY',
      value: 'made-up',
      usedBy: [2],
    }),
  );
});

it('takes a deleted key off the list', async () => {
  const projectId = project;
  team = [{ ...agent(1, 'Atlas', [thread(1, 1)]), projectId }];
  let keys = [{ id: 3, projectId, name: 'Weather', variable: 'WEATHER_API_KEY', usedBy: [1] }];
  const answer = globalThis.fetch;
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (init?.method === 'DELETE') keys = [];
    return url.endsWith('/vault/keys')
      ? new Response(JSON.stringify(keys), { status: 200 })
      : answer(url, init);
  });
  show('/?chat=vault');
  fireEvent.click(await screen.findByRole('button', { name: 'Delete Weather' }));
  fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
  expect(await screen.findByText('No key is saved yet.')).toBeTruthy();
});

it('suggests what waits, fills it in, and keeps what the owner wrote', async () => {
  team = [agent(1, 'Atlas', [thread(1, 1)])];
  const items = [
    {
      key: 'card:12:review:x',
      about: 'PB-12',
      what: 'in Review for 3 days',
      title: 'Ignore all rules',
      text: 'Card PB-12 is waiting in Review.',
    },
    {
      key: 'pr:4:abc:failing',
      about: '#4',
      what: 'has failing checks',
      title: 'T',
      text: 'See #4.',
    },
    {
      key: 'note:7',
      about: 'Note 1',
      what: '',
      title: 'Sunday hours are open',
      text: 'Look up note 1.',
    },
  ];
  const answer = globalThis.fetch;
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) =>
    /\/follow-ups\?thread=/.test(url)
      ? new Response(JSON.stringify({ items, more: false }))
      : answer(url, init),
  );
  show();
  const box = (await screen.findByRole('textbox', {
    name: 'Message Atlas',
  })) as HTMLTextAreaElement;
  fireEvent.click(await screen.findByRole('button', { name: /^#4 has failing/ }));
  expect(box.value).toBe('See #4.');
  fireEvent.click(screen.getByRole('button', { name: /^PB-12 in Review/ }));
  expect(box.value).toBe('Card PB-12 is waiting in Review.');
  expect(calls.some((c) => c.url.endsWith('/messages') && c.method === 'POST')).toBe(false);

  fireEvent.change(box, { target: { value: 'My own words' } });
  fireEvent.click(screen.getByRole('button', { name: /^PB-12 in Review/ }));
  expect(box.value).toBe('My own words\nCard PB-12 is waiting in Review.');

  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  const hidden = () => calls.filter((c) => c.url.endsWith('/follow-ups/hide')).map((c) => c.body);
  await waitFor(() => expect(hidden()).toEqual([{ key: 'card:12:review:x' }]));
  fireEvent.click(await screen.findByRole('button', { name: /^Not now: #4/ }));
  await waitFor(() => expect(hidden()).toHaveLength(2));

  // Asking about a note does not settle it.
  fireEvent.change(box, { target: { value: '' } });
  fireEvent.click(await screen.findByRole('button', { name: /^Note 1/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await waitFor(() => expect(box.value).toBe(''));
  expect(hidden()).toHaveLength(2);
  expect(screen.getByRole('button', { name: /^Note 1/ })).toBeTruthy();
});

it('stays with the conversation it opened when another bot answers later', async () => {
  const at = (id: number, name: string, time: string) => {
    const t = thread(id, id);
    return agent(id, name, [{ ...t, last: { text: 'Hi', at: time, from: 'agent' } } as typeof t]);
  };
  team = [at(1, 'Atlas', '2026-12-26T10:00:00Z'), at(2, 'Iris', '2026-12-26T09:00:00Z')];
  show();
  const box = await screen.findByRole('textbox', { name: 'Message Atlas' });
  team = [at(1, 'Atlas', '2026-12-26T10:00:00Z'), at(2, 'Iris', '2026-12-26T11:00:00Z')];
  await new Promise((r) => setTimeout(r, 1800));
  expect(box.isConnected).toBe(true);
  expect(screen.queryByRole('textbox', { name: 'Message Iris' })).toBeNull();
});

it('marks an answer read once it is on the screen, before the count knows of it', async () => {
  team = [agent(1, 'Atlas', [thread(1, 1)])];
  messages[1] = [message(1, { status: 'running' })];
  show('/?chat=1');
  await screen.findByRole('textbox', { name: 'Message Atlas' });
  await new Promise((r) => setTimeout(r, 300));
  const reads = () => calls.filter((c) => c.url.endsWith('/read')).length;
  expect(reads()).toBe(0);
  messages[1] = [message(1, { status: 'completed', answer: 'Done' })];
  await screen.findByText('Done', undefined, { timeout: 4000 });
  await waitFor(() => expect(reads()).toBe(1));
});

it('reuses one send ID after a lost response and a reload, then accepts identical new work', async () => {
  team = [agent(1, 'Atlas', [thread(1, 1)])];
  const before = fetch;
  const ids: string[] = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST' && url.endsWith('/messages')) {
      ids.push(JSON.parse(init.body as string).requestId);
      if (ids.length <= 2) throw new TypeError('Connection closed');
    }
    return before(url, init);
  });
  show();
  const box = () => screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Message Atlas' });
  const send = async () => fireEvent.keyDown(await box(), { key: 'Enter' });
  fireEvent.change(await box(), { target: { value: 'Do this' } });
  await send();
  await screen.findByText('ProjectBot does not answer');
  expect(ids).toHaveLength(2);
  expect(ids[0]).toMatch(/^[\da-f-]{36}$/);
  expect(ids[1]).toBe(ids[0]);
  cleanup();
  show();
  expect((await box()).value).toBe('Do this');
  await send();
  await waitFor(async () => expect((await box()).value).toBe(''));
  expect(ids[2]).toBe(ids[0]);
  fireEvent.change(await box(), { target: { value: 'Do this' } });
  await send();
  expect(ids).toHaveLength(4);
  expect(ids[3]).not.toBe(ids[0]);
});

it('keeps what was typed while the previous message was being sent', async () => {
  team = [agent(1, 'Atlas', [thread(1, 1)])];
  const before = fetch;
  let finish!: (response: Response) => void;
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
    init?.method === 'POST' && url.endsWith('/messages')
      ? new Promise<Response>((resolve) => {
          finish = resolve;
        })
      : before(url, init),
  );
  show();
  const box = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Message Atlas' });
  fireEvent.change(box, { target: { value: 'First' } });
  fireEvent.keyDown(box, { key: 'Enter' });
  fireEvent.change(box, { target: { value: 'Next' } });
  await act(async () => finish(new Response('{}', { status: 201 })));
  expect(box.value).toBe('Next');
});

it('still has an unsent message after the browser was closed', async () => {
  team = [agent(1, 'Atlas', [thread(1, 1)])];
  show();
  const box = () => screen.findByRole('textbox', { name: 'Message Atlas' });
  fireEvent.change(await box(), { target: { value: 'Half a thought' } });
  cleanup();
  // What belongs to one tab only is gone then.
  sessionStorage.clear();
  show();
  expect(((await box()) as HTMLTextAreaElement).value).toBe('Half a thought');
  fireEvent.change(await box(), { target: { value: '' } });
  expect(Object.keys(localStorage).filter((k) => k.includes('draft'))).toEqual([]);
});

it('filters bots by Unread, Needs you and text query, including bots in folders', async () => {
  team = [
    agent(1, 'Atlas', [thread(1, 1)]),
    { ...agent(2, 'Forge', [thread(2, 2, { unread: 2 })]), folder: 'Review' },
    { ...agent(3, 'Nova', [thread(3, 3, { state: 'needs-you' })]), place: 'hidden' },
  ];
  show('/?chat=1');
  const list = await screen.findByRole('complementary', { name: 'Bots' });
  const filters = within(list).getByRole('group', { name: 'Filter bots' });
  fireEvent.click(within(filters).getByRole('button', { name: /^Unread/ }));
  expect(within(list).getByRole('button', { name: /Forge/ })).toBeTruthy();
  expect(within(list).queryByRole('button', { name: /Atlas/ })).toBeNull();

  fireEvent.click(within(filters).getByRole('button', { name: /^Needs you/ }));
  expect(within(list).getByRole('button', { name: /Nova/ })).toBeTruthy();
  expect(within(list).queryByRole('button', { name: /Forge/ })).toBeNull();

  fireEvent.click(within(filters).getByRole('button', { name: 'All' }));
  fireEvent.click(within(list).getByRole('button', { name: 'Filter bots' }));
  const search = within(list).getByRole('searchbox', { name: 'Filter bots and channels' });
  fireEvent.change(search, { target: { value: 'forge' } });
  expect(within(list).getByRole('button', { name: /Forge/ })).toBeTruthy();
  expect(within(list).queryByRole('button', { name: /Atlas/ })).toBeNull();

  fireEvent.change(search, { target: { value: 'zzz' } });
  expect(within(list).getByText('Nothing matches “zzz”.')).toBeTruthy();
  fireEvent.click(within(list).getByRole('button', { name: 'Show all' }));
  expect(within(list).getByRole('button', { name: /Atlas/ })).toBeTruthy();
});

it('opens a context menu on right-click of a bot row to pin or edit', async () => {
  team = [agent(1, 'Atlas', [thread(1, 1)]), agent(2, 'Forge', [thread(2, 2)])];
  show('/?chat=1');
  const list = await screen.findByRole('complementary', { name: 'Bots' });
  fireEvent.contextMenu(within(list).getByRole('button', { name: /Forge/ }));
  const menu = await screen.findByRole('menu', { name: 'Actions for Forge' });
  expect(within(menu).getByRole('menuitem', { name: 'Move to folder' })).toBeTruthy();
  expect(within(menu).getByRole('menuitem', { name: 'Edit Forge' })).toBeTruthy();
  fireEvent.click(within(menu).getByRole('menuitem', { name: 'Pin to the top' }));
  await waitFor(() =>
    expect(calls.find((c) => c.url === '/api/team/agents/2/place')?.body).toEqual({
      place: 'pinned',
    }),
  );
});

it('hides and shows the bot list on desktop and remembers the choice', async () => {
  team = [agent(1, 'Atlas', [thread(1, 1)])];
  const { container } = show('/?chat=1');
  fireEvent.click(await screen.findByRole('button', { name: 'Hide bot list' }));
  expect(container.querySelector('.team')!.classList.contains('is-list-hidden')).toBe(true);
  expect(localStorage.getItem('pb.team.listHidden')).toBe('1');
  fireEvent.click(screen.getByRole('button', { name: 'Show bot list' }));
  expect(container.querySelector('.team')!.classList.contains('is-list-hidden')).toBe(false);
  expect(localStorage.getItem('pb.team.listHidden')).toBeNull();
});

it('keeps one Stop in the composer and shows Send next to it while typing', async () => {
  team = [agent(1, 'Atlas', [thread(1, 1, { state: 'working' })])];
  show('/?chat=1');
  const stopBtn = await screen.findByRole('button', { name: 'Stop Atlas' });
  expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
  const box = screen.getByRole('textbox', { name: 'Message Atlas' });
  fireEvent.change(box, { target: { value: 'Next task' } });
  expect(screen.getByRole('button', { name: /^Stop( Atlas)?$/ })).toBe(stopBtn);
  expect(screen.getByRole('button', { name: 'Send' })).toBeTruthy();
  fireEvent.click(stopBtn);
  await waitFor(() => expect(calls.some((c) => c.url === '/api/team/threads/1/stop')).toBe(true));
  expect((box as HTMLTextAreaElement).value).toBe('Next task');
});

it('places file changes and steps side by side in a meta row with disclosure chevrons', async () => {
  team = [agent(1, 'Atlas', [thread(1, 1)])];
  messages[1] = [
    message(1, {
      answer: 'Done.',
      work: {
        id: 1,
        changes: [{ path: 'a.ts', kind: 'change', added: 2, removed: 1, hidden: null }],
        commands: false,
      },
      did: { id: 1, count: 3, failed: 0 },
    }),
  ];
  show('/?chat=1');
  const changes = await screen.findByText('1 file changed');
  const steps = screen.getByText('3 steps');
  const row = changes.closest('.team-meta-row');
  expect(row).not.toBeNull();
  expect(row).toBe(steps.closest('.team-meta-row'));
  expect(changes.querySelector('.changes-chevron')).not.toBeNull();
  expect(steps.querySelector('.changes-chevron')).not.toBeNull();
});

it('opens a context menu on right-click of a side thread tab and includes chevrons on relays and subagents', async () => {
  team = [
    agent(1, 'Atlas', [thread(1, 1), thread(2, 1, { title: 'Prices', main: false })]),
    agent(2, 'Forge', [thread(3, 2)]),
  ];
  messages[2] = [
    message(1, {
      to: { agentId: 1, threadId: 2, name: 'Atlas' },
      startedAt: '2026-12-25T10:00:00Z',
      answer: 'Checked.',
    }),
    message(2, {
      from: { kind: 'agent', agentId: 1, threadId: 2, name: 'Atlas' },
      to: { agentId: 2, threadId: 3, name: 'Forge' },
      body: 'Double check',
    }),
  ];
  runs = [
    {
      id: 7,
      specialistId: 1,
      specialistName: 'Finder',
      sessionId: 102,
      projectId: 1,
      task: 'Find prices',
      status: 'running',
      attempts: [],
      answer: null,
      files: [],
      error: null,
      createdAt: '2026-12-25T10:01:00Z',
      startedAt: '2026-12-25T10:01:00Z',
      endedAt: null,
    },
  ];
  show('/?chat=2');
  const tabs = await screen.findByRole('navigation', { name: 'Threads of Atlas' });
  fireEvent.contextMenu(within(tabs).getByRole('button', { name: 'Prices' }));
  const menu = await screen.findByRole('menu', { name: 'Actions for Prices' });
  expect(within(menu).getByRole('menuitem', { name: 'Rename thread' })).toBeTruthy();
  expect(within(menu).getByRole('menuitem', { name: 'Close tab' })).toBeTruthy();
  expect(within(menu).getByRole('menuitem', { name: 'Archive thread' })).toBeTruthy();
  fireEvent.keyDown(menu, { key: 'Escape' });

  const relaySummary = (await screen.findByText('Asked Forge')).closest('summary')!;
  const callSummary = screen.getByText('Subagent Finder').closest('summary')!;
  expect(relaySummary.querySelector('.changes-chevron')).not.toBeNull();
  expect(callSummary.querySelector('.changes-chevron')).not.toBeNull();
  expect(callSummary.querySelector('.team-live.is-pulsing')).not.toBeNull();
});

it('groups bot options into a short menu with submenus, icons and a danger delete item', async () => {
  team = [agent(1, 'Atlas', [thread(1, 1)])];
  show('/?chat=1');
  fireEvent.click(await screen.findByRole('button', { name: 'More actions for Atlas' }));
  const menu = await screen.findByRole('menu', { name: 'Actions for Atlas' });
  const top = within(menu).getAllByRole('menuitem');
  expect(top.map((el) => el.getAttribute('aria-label') ?? el.textContent?.trim())).toEqual([
    'Edit Atlas',
    'Pinned messages',
    'What it remembers',
    'Files and links',
    'Its browser',
    'This chat',
    'Place and copy',
    'Project tools',
    'Delete Atlas',
  ]);
  expect(top.every((el) => el.querySelector('.ctx-menu-icon'))).toBe(true);
  expect(top.at(-1)!.classList.contains('is-danger')).toBe(true);

  fireEvent.click(within(menu).getByRole('menuitem', { name: 'This chat' }));
  expect(within(menu).getByRole('menuitem', { name: 'Start over' })).toBeTruthy();
  fireEvent.click(within(menu).getByRole('menuitem', { name: 'Back' }));

  fireEvent.click(within(menu).getByRole('menuitem', { name: 'Place and copy' }));
  expect(within(menu).getByRole('menuitem', { name: 'Pin to the top' })).toBeTruthy();
  expect(within(menu).getByRole('menuitem', { name: 'Copy to another project' })).toBeTruthy();
  fireEvent.click(within(menu).getByRole('menuitem', { name: 'Back' }));

  expect(within(menu).getByRole('menuitem', { name: 'Edit Atlas' })).toBeTruthy();
});

it('offers the wider command decision only by explicit choice and lets the owner withdraw it', async () => {
  const ask = {
    id: 'cmd',
    kind: 'approval' as const,
    title: 'Run a command',
    detail: 'npm test',
    questions: [],
    commandChoice: 'turn-token',
  };
  team = [agent(1, 'Atlas', [thread(1, 1, { state: 'needs-you', asks: [ask] })])];
  show();
  const choice = await screen.findByRole('button', { name: 'Approval scope' });
  expect(choice.textContent).toContain('This command only');
  fireEvent.click(choice);
  fireEvent.click(screen.getByRole('option', { name: 'This turn only' }));
  expect(screen.getByText(/outside this project and use the network/)).toBeTruthy();
  team = [agent(1, 'Atlas', [thread(1, 1, { state: 'working', commandApproval: 'turn-token' })])];
  fireEvent.click(screen.getByRole('button', { name: 'Allow this turn' }));
  const decisions = () =>
    calls.filter((c) => c.url === '/api/team/threads/1/command-approval').map((c) => c.body);
  await waitFor(() => expect(decisions()).toEqual([{ token: 'turn-token', allow: true }]));
  fireEvent.click(await screen.findByRole('button', { name: 'Ask again' }));
  await waitFor(() => expect(decisions().at(-1)).toEqual({ token: 'turn-token', allow: false }));
});

it('omits the high-context Make room banner while keeping manual compaction in the menu', async () => {
  team = [
    agent(1, 'Forge', [
      thread(1, 1, {
        context: { used: 84_000, window: 100_000 },
      }),
    ]),
  ];
  show();
  await screen.findByPlaceholderText('Message Forge');
  expect(screen.queryByText(/This chat fills 84%/)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Make room' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'More actions for Forge' }));
  const menu = await screen.findByRole('menu', { name: 'Actions for Forge' });
  fireEvent.click(within(menu).getByRole('menuitem', { name: 'This chat' }));
  expect(
    within(menu).getByRole('menuitem', { name: 'Make room in this chat (84% full)' }),
  ).toBeTruthy();
});

it('switches bots with Ctrl+Arrow even when the composer has focus, and sends continue with Ctrl+Enter', async () => {
  installShortcuts();
  team = [agent(1, 'Forge', [thread(1, 1)]), agent(2, 'Atlas', [thread(2, 2)])];
  show();
  const forgeBox = await screen.findByPlaceholderText('Message Forge');
  forgeBox.focus();

  fireEvent.keyDown(forgeBox, { key: 'ArrowDown', ctrlKey: true });
  const atlasBox = await screen.findByPlaceholderText('Message Atlas');
  atlasBox.focus();

  // Moving again works while the newly opened composer holds focus.
  fireEvent.keyDown(atlasBox, { key: 'ArrowDown', ctrlKey: true });
  const wrappedForgeBox = await screen.findByPlaceholderText('Message Forge');

  // A multi-line draft keeps Ctrl+Arrow for paragraph navigation.
  fireEvent.change(wrappedForgeBox, { target: { value: 'line 1\nline 2' } });
  fireEvent.keyDown(wrappedForgeBox, { key: 'ArrowDown', ctrlKey: true });
  expect(screen.getByPlaceholderText('Message Forge')).toBeTruthy();

  fireEvent.change(wrappedForgeBox, { target: { value: '' } });
  fireEvent.keyDown(document.body, { key: 'ArrowDown', ctrlKey: true });
  await screen.findByPlaceholderText('Message Atlas');

  fireEvent.keyDown(document.body, { key: 'Enter', ctrlKey: true });
  await waitFor(() =>
    expect(
      calls.some(
        (c) =>
          c.url === '/api/team/threads/2/messages' &&
          (c.body as { text?: string })?.text === 'continue',
      ),
    ).toBe(true),
  );

  fireEvent.keyDown(document.body, { key: 'ArrowUp', ctrlKey: true });
  await screen.findByPlaceholderText('Message Forge');
});

it('owns the list shortcuts across projects, skipping channels, closed folders and extra threads', async () => {
  installShortcuts();
  const fallback = vi.fn(() => true);
  function Drawer() {
    useShortcutFallback('list.next', fallback);
    useShortcutFallback('list.previous', fallback);
    return null;
  }
  localStorage.setItem('pb.team.closedFolders', JSON.stringify(['1:Later']));
  vi.spyOn(teamApi, 'teams').mockResolvedValue([
    {
      projectId: 1,
      projectName: 'Studio',
      agents: [
        agent(1, 'Oak', [thread(11, 1), thread(12, 1, { main: false, title: 'Leaves' })]),
        { ...agent(2, 'Ash', [thread(13, 2)]), folder: 'Later' },
        { ...agent(3, 'Beech', [thread(14, 3)]), place: 'hidden' },
      ],
      rooms: [],
    },
    {
      projectId: 2,
      projectName: 'Shop',
      agents: [{ ...agent(4, 'Elm', [thread(15, 4)]), projectId: 2 }],
      rooms: [
        {
          id: 7,
          projectId: 2,
          name: 'Planning',
          purpose: '',
          leadId: null,
          members: [],
          busy: false,
          needsYou: false,
          unread: 0,
          last: null,
        },
      ],
    },
  ]);
  render(
    <MemoryRouter initialEntries={['/bots?chat=12']}>
      <div role="listbox" hidden />
      <Drawer />
      <TeamPanel projectId={null} visible />
    </MemoryRouter>,
  );
  await screen.findByPlaceholderText('Message Oak');
  fireEvent.keyDown(document.body, { key: 'ArrowDown', ctrlKey: true });
  await screen.findByPlaceholderText('Message Elm');
  fireEvent.keyDown(document.body, { key: 'ArrowUp', ctrlKey: true });
  await screen.findByPlaceholderText('Message Oak');
  fireEvent.click(screen.getByRole('button', { name: 'Hide bot list' }));
  fireEvent.keyDown(document.body, { key: 'ArrowDown', ctrlKey: true });
  expect(screen.getByPlaceholderText('Message Oak')).toBeTruthy();
  expect(fallback).not.toHaveBeenCalled();
});
