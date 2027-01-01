// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Room, RoomMember, RoomPost } from '../../../shared/rooms';
import type { SpecialistRun } from '../../../shared/specialists';
import type { FollowUp } from '../../../shared/followUps';
import { RoomRow, RoomView } from './RoomView';
import { forgetKept } from './useKept';

const member = (agentId: number, name: string, over: Partial<RoomMember> = {}): RoomMember => ({
  agentId,
  name,
  threadId: agentId * 10,
  state: 'idle',
  waitingFor: [],
  asks: [],
  live: '',
  browser: null,
  sessionId: null,
  terminal: false,
  ...over,
});
const room = (over: Partial<Room> = {}): Room => ({
  id: 4,
  projectId: 1,
  name: 'Launch',
  purpose: '',
  leadId: 1,
  members: [member(1, 'Atlas'), member(2, 'Forge'), member(3, 'Iris')],
  busy: false,
  needsYou: false,
  unread: 0,
  last: null,
  ...over,
});
let posts: RoomPost[];
let calls: Partial<SpecialistRun>[];
let waits: FollowUp[];
let sent: { url: string; body: unknown }[];
beforeEach(() => {
  sent = [];
  posts = [];
  calls = [];
  waits = [];
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') sent.push({ url, body: JSON.parse(init.body as string) });
    if (init?.method === 'DELETE') sent.push({ url, body: null });
    const answer =
      /\/posts(\?|$)/.test(url) && !init?.body
        ? posts
        : url.includes('/specialists/runs')
          ? calls
          : url.endsWith('/follow-ups')
            ? { items: waits, more: false }
            : {};
    return new Response(JSON.stringify(answer));
  });
});
afterEach(() => {
  cleanup();
  forgetKept();
  vi.unstubAllGlobals();
});
const show = (r: Room, find?: number) =>
  render(
    <MemoryRouter>
      <RoomView
        room={r}
        visible
        find={find}
        onEdit={() => undefined}
        onVault={() => undefined}
        onSaveSignIn={() => undefined}
        onBack={() => undefined}
        onChanged={async () => undefined}
      />
    </MemoryRouter>,
  );

it('shows who said what to whom, and each thing once', async () => {
  const at = '2026-12-25T10:00:00Z';
  const post = (key: string, over: Partial<RoomPost>): RoomPost => ({
    key,
    author: null,
    kind: 'said',
    to: [],
    text: '',
    at,
    parts: [],
    ...over,
  });
  posts = [
    post('m1', { text: 'Launch it', to: [{ agentId: 1, name: 'Atlas' }] }),
    post('m2', {
      author: { agentId: 1, name: 'Atlas' },
      kind: 'asked',
      text: 'What is missing?',
      to: [
        { agentId: 2, name: 'Forge' },
        { agentId: 3, name: 'Iris' },
      ],
    }),
    post('r3', { author: { agentId: 2, name: 'Forge' }, text: 'A price' }),
    post('m4', { text: 'Which?', to: [{ agentId: 2, name: 'Forge' }] }),
  ];
  show(room());
  expect(await screen.findByText('Launch it')).toBeTruthy();
  expect(screen.getByText('Atlas asked Forge and Iris')).toBeTruthy();
  expect(screen.getByText('A price')).toBeTruthy();
  // Said only when it did not go to the lead.
  expect(screen.getAllByText(/^To Forge$/)).toHaveLength(1);
  expect(screen.getByText('Atlas leads, Forge, Iris')).toBeTruthy();
});

it('deletes what the owner wrote after a question, and only when nobody works', async () => {
  const at = '2026-12-25T10:00:00Z';
  const part = { id: 31, endedAt: at } as unknown as RoomPost['parts'][number];
  posts = [{ key: 'm31', author: null, kind: 'said', to: [], text: 'KESTREL', at, parts: [part] }];
  show(room({ busy: true }));
  expect(await screen.findByText('KESTREL')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Delete this message' })).toBeNull();
  cleanup();
  show(room());
  fireEvent.click(await screen.findByRole('button', { name: 'Delete this message' }));
  const dialog = await screen.findByRole('dialog');
  expect(sent).toEqual([]);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
  await waitFor(() => expect(sent.at(-1)?.url).toBe('/api/team/messages/31'));
});

it('sends to the lead, or to the one that was chosen, and then to the lead again', async () => {
  show(room());
  const write = (text: string) => {
    fireEvent.change(screen.getByLabelText('Message Launch'), { target: { value: text } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  };
  write('One');
  await waitFor(() => expect(sent).toHaveLength(1));
  expect(sent[0]).toEqual({ url: '/api/team/rooms/4/posts', body: { text: 'One' } });
  await waitFor(() => expect(screen.getByLabelText('Message Launch')).toHaveProperty('value', ''));
  fireEvent.click(screen.getByRole('button', { name: /Who gets the message/ }));
  fireEvent.click(
    within(await screen.findByRole('option', { name: /To Iris/ })).getByRole('button'),
  );
  write('Two');
  await waitFor(() => expect(sent).toHaveLength(2));
  expect(sent[1]!.body).toEqual({ text: 'Two', to: [3] });
  await waitFor(() => expect(screen.getByText('To Atlas, who leads')).toBeTruthy());
});

it('puts the question of any member in front of the owner, and stops them all', async () => {
  const ask = {
    id: 'x',
    kind: 'approval' as const,
    title: 'Bash',
    detail: 'npm test',
    questions: [],
  };
  show(
    room({
      busy: true,
      needsYou: true,
      members: [
        member(1, 'Atlas', { state: 'waiting' }),
        member(2, 'Forge', { state: 'needs-you', asks: [ask] }),
      ],
    }),
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Allow' }));
  await waitFor(() => expect(sent[0]!.url).toBe('/api/team/threads/20/asks'));
  const stop = screen.getByRole('button', { name: 'Stop all' });
  expect(stop.querySelector('svg[aria-hidden="true"] rect')).toBeTruthy();
  fireEvent.click(stop);
  await waitFor(() => expect(sent.at(-1)!.url).toBe('/api/team/rooms/4/stop'));
});

it('goes to a message that was found, also where only the words of a deleted bot are left', async () => {
  const kept = (n: number, text: string): RoomPost => ({
    key: `a${n}`,
    author: { agentId: null, name: 'Forge' },
    kind: 'said',
    to: [],
    text,
    at: `2026-12-0${n}T10:00:00.000Z`,
    parts: [],
  });
  posts = [kept(2, 'The bird sings'), kept(3, 'The shed is blue')];
  show(room(), 2);
  const words = await screen.findByText('The bird sings');
  await waitFor(() => expect(words.closest('.team-said')!.className).toContain('is-found'));
  expect(document.querySelectorAll('.is-found')).toHaveLength(1);
});

it('is one row in the list', () => {
  render(<RoomRow room={room({ unread: 2 })} current={false} onOpen={() => undefined} />);
  expect(screen.getByRole('button').textContent).toContain('Atlas, Forge, and Iris');
  expect(screen.getByText('2 unread')).toBeTruthy();
});

it('shows a subagent after what was said before it, and what waits when nobody works', async () => {
  const post = (key: string, text: string, at: string, over: Partial<RoomPost> = {}): RoomPost => ({
    key,
    author: { agentId: 1, name: 'Atlas' },
    kind: 'said',
    to: [],
    text,
    at,
    parts: [],
    ...over,
  });
  const run = (id: number, createdAt: string): Partial<SpecialistRun> => ({
    id,
    by: 'Forge',
    specialistName: 'Scout',
    task: `Task ${id}`,
    status: 'completed',
    attempts: [],
    files: [],
    createdAt,
  });
  posts = [
    post('a', 'First', '2026-12-25T10:00:00Z'),
    post('b', 'Second', '2026-12-25T11:00:00Z'),
    post('q', '', '2026-12-25T12:00:00Z', { quiet: true, kind: 'routine' }),
  ];
  calls = [run(9, '2026-12-25T12:01:00Z'), run(7, '2026-12-25T10:30:00Z')];
  waits = [
    { key: 'k', about: 'PB-3', what: 'in Review for a day', title: 'T', text: 'Look at PB-3.' },
  ];
  show(room());
  const call = await screen.findByText('Forge called Scout');
  expect(
    screen.getByText('First').compareDocumentPosition(call) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(
    screen.getByText('Second').compareDocumentPosition(call) & Node.DOCUMENT_POSITION_PRECEDING,
  ).toBeTruthy();
  fireEvent.click(await screen.findByRole('button', { name: /^PB-3 in Review/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await waitFor(() =>
    expect(sent.map((s) => s.body)).toEqual([{ text: 'Look at PB-3.' }, { key: 'k' }]),
  );
});

it('shows compact member faces and channel purpose in the header, and Stop in the composer while busy', async () => {
  show(room({ busy: true, purpose: 'Prepare the Friday release' }));
  expect(await screen.findByText('Prepare the Friday release')).toBeTruthy();
  const header = screen.getByRole('banner');
  expect(header.querySelector('.room-faces.is-compact')).not.toBeNull();
  const stopBtn = screen.getByRole('button', { name: 'Stop all' });
  expect(stopBtn.closest('.team-composer')).toBeTruthy();
  expect(screen.getAllByRole('button', { name: /^Stop/ })).toHaveLength(1);
  fireEvent.click(stopBtn);
  await waitFor(() => expect(sent.at(-1)?.url).toBe('/api/team/rooms/4/stop'));
});

it('selects a channel recipient with an inline @ mention picker', async () => {
  show(room());
  const box = await screen.findByLabelText<HTMLTextAreaElement>('Message Launch');
  fireEvent.change(box, { target: { value: '@ir' } });
  const list = await screen.findByRole('listbox', { name: 'Address a bot' });
  const iris = within(list).getByRole('option', { name: '@Iris' });
  expect(iris.querySelector('.agent-avatar')).not.toBeNull();
  fireEvent.keyDown(box, { key: 'Enter' });
  expect(box.value).toBe('');
  expect(screen.getByText('To Iris')).toBeTruthy();
  fireEvent.change(box, { target: { value: 'Check prices' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await waitFor(() =>
    expect(sent.at(-1)).toEqual({
      url: '/api/team/rooms/4/posts',
      body: { text: 'Check prices', to: [3] },
    }),
  );
});
