import { Hono } from 'hono';
import { expect, it, onTestFinished } from 'vitest';
import type { MessagePins } from '../../shared/team.js';
import { openDb } from '../db.js';
import { insertProject } from '../store.js';
import { registerTeamRoutes } from './routes.js';
import { migrateTeam, TEAM_MIGRATIONS } from './schema.js';
import { type SessionPort, TeamService } from './service.js';
import type { NewMessage } from './store.js';

function setup() {
  const db = openDb(':memory:', TEAM_MIGRATIONS.slice());
  onTestFinished(() => db.close());
  const project = insertProject(db, 'Shop', 'C:/shop');
  const team = new TeamService(db, {
    get: () => null,
    usage: () => null,
  } as unknown as SessionPort);
  const add = (name: string) =>
    team.createAgent(project, {
      name,
      title: '',
      instructions: '',
      rules: null,
      switchAtPercent: null,
      targets: [{ providerId: 'codex', model: null, reasoningEffort: null, accountId: null }],
    }).id;
  const bot = add('Atlas');
  const other = add('Forge');
  const thread = team.store.mainThread(bot).id;
  const send = (over: Partial<NewMessage> = {}, answer: string | null = 'Friday') => {
    const m = team.store.insertMessage(
      {
        kind: 'request',
        from_thread: null,
        from_name: null,
        to_thread: thread,
        body: 'When do we ship?',
        context: 'Hidden context',
        ...over,
      },
      '2026-10-01T12:00:00Z',
    );
    if (answer !== null)
      team.store.patchMessage(m.id, {
        answer,
        status: 'completed',
        ended_at: '2026-10-01T12:01:00Z',
      });
    return m.id;
  };
  const first = send();
  migrateTeam(db);
  const app = new Hono();
  registerTeamRoutes(app, db, team);
  const put = (body: unknown, id = bot) =>
    app.request(`/team/agents/${id}/pins`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const list = async (before = '') =>
    (await (await app.request(`/team/agents/${bot}/pins${before}`)).json()) as MessagePins;
  return { db, project, app, team, bot, other, thread, first, send, put, list };
}

it('keeps independent references across threads through rename, archive, restart and retries', async () => {
  const { db, team, bot, thread, first, put, list, send } = setup();
  const pin = { messageId: first, part: 'body', pinned: true };
  expect((await put(pin)).status).toBe(200);
  const side = team.createThread(bot, 'Next');
  const second = send({ to_thread: side.id });
  team.setPin(bot, second, 'answer', true);
  team.renameThread(side.id, 'Release');
  team.archiveThread(side.id, true);
  expect((await put({ ...pin, part: 'answer' })).status).toBe(200);
  expect((await put(pin)).status).toBe(200);
  migrateTeam(db);
  const page = await list();
  expect(page.items.map(({ part, threadTitle, preview }) => [part, threadTitle, preview])).toEqual([
    ['answer', 'Main', 'Friday'],
    ['answer', 'Release', 'Friday'],
    ['body', 'Main', 'When do we ship?'],
  ]);
  expect(JSON.stringify(page)).not.toContain('Hidden context');
  expect(team.history(thread)[0]!.pinned?.sort()).toEqual(['answer', 'body']);
  expect(team.history(side.id)[0]!.pinned).toEqual(['answer']);
  expect((await put({ ...pin, pinned: false })).status).toBe(200);
  expect((await put({ ...pin, pinned: false })).status).toBe(200);
  expect(team.history(thread)[0]!.pinned).toEqual(['answer']);
  expect(team.history(thread)[0]!.body).toBe('When do we ship?');
});

it('does not duplicate pins into branches and clears references with the messages or bot', async () => {
  const { db, team, bot, first, put, list, send } = setup();
  team.setPin(bot, first, 'body', true);
  const side = team.branch(first);
  const copy = team.history(side.id)[0]!;
  expect(copy.pinned).toBeUndefined();
  team.setPin(bot, copy.id, 'answer', true);
  await team.removeMessage(first);
  expect((await list()).items).toEqual([]);
  expect((await put({ messageId: first, part: 'body', pinned: true })).status).toBe(404);
  team.setPin(bot, send(), 'answer', true);
  team.deleteAgent(bot);
  expect(db.prepare('SELECT * FROM team_message_pins').all()).toEqual([]);
});

it('refuses another bot, channels, relays, empty or unfinished answers and hidden messages', async () => {
  const { app, project, team, bot, other, first, send, put, list } = setup();
  const pin = { messageId: first, part: 'body', pinned: true };
  expect((await put(pin, other)).status).toBe(404);
  for (const invalid of [
    { part: 'context' },
    { pinned: 'true' },
    { messageId: -1 },
    { text: 'other' },
  ])
    expect((await put({ ...pin, ...invalid })).status).toBe(400);
  expect((await app.request(`/team/agents/${bot}/pins?before=no`)).status).toBe(400);
  expect((await app.request('/team/agents/999/pins')).status).toBe(404);
  const room = team.rooms.create(project, {
    name: 'News',
    purpose: '',
    members: [bot, other],
    leadId: bot,
  });
  const member = team.store.roomThreads(room.id).find((t) => t.agent_id === bot)!;
  expect((await put({ ...pin, messageId: send({ to_thread: member.id }) })).status).toBe(404);
  expect((await put({ ...pin, messageId: send({ from_name: 'Forge' }) })).status).toBe(409);
  expect((await put({ ...pin, messageId: send({ body: ' ' }) })).status).toBe(409);
  for (const answer of [null, '', ' '])
    expect((await put({ ...pin, messageId: send({}, answer), part: 'answer' })).status).toBe(409);
  team.store.patchMessage(first, { quiet: 1 });
  expect((await put(pin)).status).toBe(404);
  expect((await list()).items).toEqual([]);
});

it('keeps a file-only pin with its queued message when moved to a new thread', async () => {
  const { team, bot, thread, send, list } = setup();
  const id = send(
    {
      body: '',
      pictures_json: JSON.stringify([{ file: 'private', name: 'Brief.pdf', bytes: 12 }]),
    },
    null,
  );
  team.setPin(bot, id, 'body', true);
  const side = team.moveToNewThread(id, 'Review');
  expect(team.store.pinsIn(thread).size).toBe(0);
  expect(team.history(side.id)[0]!.pinned).toEqual(['body']);
  const page = await list();
  expect(page.items[0]).toMatchObject({ threadId: side.id, preview: 'Brief.pdf' });
  expect(JSON.stringify(page)).not.toContain('private');
});

it('adds, replaces and removes one owner reaction per part, excluding branches and saved transcripts', async () => {
  const { db, app, team, thread, first } = setup();
  const react = (reaction: string | null, part = 'body') =>
    app.request(`/team/threads/${thread}/reaction`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messageId: first, part, reaction }),
    });
  expect((await react('love')).status).toBe(200);
  expect((await react('like')).status).toBe(200);
  expect((await react('thanks', 'answer')).status).toBe(200);
  migrateTeam(db);
  expect(team.history(thread)).toMatchObject([{ reactions: { body: 'like', answer: 'thanks' } }]);
  expect(team.save('threads', thread).text).not.toMatch(/thanks|like/);
  expect((await react(null)).status).toBe(200);
  expect((await react(null)).status).toBe(200);
  expect(team.history(thread)[0]!.reactions).toEqual({ answer: 'thanks' });
  const copy = team.branch(first);
  expect(team.history(copy.id)[0]!.reactions).toBeUndefined();
  await team.removeMessage(first);
  expect(db.prepare('SELECT * FROM team_message_reactions').all()).toEqual([]);
});

it('reads only the selected words, preserves the send receipt, and remaps nested branches', async () => {
  const { app, team, thread, first } = setup();
  const post = (part: string) =>
    app.request(`/team/threads/${thread}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        text: 'What time?',
        requestId: 'c8ae778d-00c4-4e96-82b4-cb7ed79e9705',
        quote: { messageId: first, part },
      }),
    });
  expect((await post('answer')).status).toBe(201);
  expect((await post('answer')).status).toBe(201);
  expect((await post('body')).status).toBe(409);
  const history = team.history(thread);
  expect(history).toHaveLength(2);
  const reply = history[1]!;
  expect(reply).toMatchObject({
    body: 'What time?',
    replyTo: null,
    quote: { messageId: first, part: 'answer', text: 'Friday' },
  });
  team.store.patchMessage(reply.id, {
    status: 'completed',
    ended_at: '2026-12-28T20:00:00Z',
    answer: 'At noon.',
  });
  const branch = team.branch(reply.id);
  const copy = team.history(branch.id);
  expect(copy[1]?.quote?.messageId).toBe(copy[0]?.id);
  const next = team.branch(copy[1]!.id);
  const twice = team.history(next.id);
  expect(twice[1]?.quote?.messageId).toBe(twice[0]?.id);
  expect(team.save('threads', thread).text).toContain('> Friday');
  await team.removeMessage(first);
  for (const id of [thread, branch.id, next.id]) {
    expect(team.history(id)).toMatchObject([{ quote: null, body: 'What time?' }]);
    expect(team.store.thread(id)?.handoff ?? '').not.toContain('Friday');
    if (id !== thread)
      expect(team.store.thread(id)?.handoff).toContain('The quoted message is no longer available');
    expect(team.save('threads', id).text).not.toContain('Friday');
  }
  expect((await post('answer')).status).toBe(201);
  expect(team.history(thread)).toHaveLength(1);
});

it('refuses made-up parts, reaction values, quoted text, other threads, channels and unfinished answers', async () => {
  const { app, team, project, bot, other, thread, first, send } = setup();
  const call = (ref: object, id = thread, reaction: unknown = 'like') =>
    app.request(`/team/threads/${id}/reaction`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...ref, reaction }),
    });
  const ref = { messageId: first, part: 'body' };
  expect((await call(ref, thread, 'other')).status).toBe(400);
  expect((await call({ ...ref, part: 'context' })).status).toBe(400);
  expect((await call({ ...ref, part: 'c8ae778d-00c4-4e96-82b4-cb7ed79e9705' })).status).toBe(409);
  expect((await call(ref, team.store.mainThread(other).id)).status).toBe(404);
  const room = team.rooms.create(project, {
    name: 'Feedback',
    purpose: '',
    members: [bot, other],
    leadId: bot,
  });
  const member = team.store.roomThreads(room.id)[0]!;
  expect(
    (await call({ ...ref, messageId: send({ to_thread: member.id }) }, member.id)).status,
  ).toBe(404);
  expect((await call({ ...ref, messageId: send({ from_name: 'Forge' }) })).status).toBe(409);
  expect((await call({ messageId: send({}, null), part: 'answer' })).status).toBe(409);
  const quote = (ref: object) =>
    app.request(`/team/threads/${thread}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'Check', quote: ref }),
    });
  expect((await quote({ ...ref, text: 'Injected' })).status).toBe(400);
  expect(
    (await quote({ ...ref, messageId: send({ to_thread: team.store.mainThread(other).id }) }))
      .status,
  ).toBe(404);
  team.store.patchMessage(first, { quiet: 1 });
  expect((await quote(ref)).status).toBe(409);
  expect(team.store.queue(thread)).toHaveLength(1);
});

it('keeps only short file-safe references and drops moved content', async () => {
  const { team, thread, send } = setup();
  const source = send(
    { body: '', pictures_json: JSON.stringify([{ file: 'private', name: 'Plan.pdf', bytes: 33 }]) },
    null,
  );
  const request = await team.sendInChat(thread, 'Summarize', [], false, undefined, {
    messageId: source,
    part: 'body',
  });
  expect(request.quote?.text).toBe('Plan.pdf');
  team.moveToNewThread(source);
  expect(team.history(thread).at(-1)?.quote).toBeNull();
  const long = send({}, 'One\n\n' + 'z'.repeat(400));
  const other = await team.sendInChat(thread, 'Thanks', [], false, undefined, {
    messageId: long,
    part: 'answer',
  });
  expect(other.quote?.text).toBe('One ' + 'z'.repeat(315) + '…');
  team.store.patchMessage(other.id, { status: 'failed' });
  expect(team.retry(other.id).quote).toEqual(other.quote);
});

it('marks a finished reply and all later answers unread without hiding an earlier unread reply', async () => {
  const { app, team, thread, first, send, other } = setup();
  const newer = send();
  team.store.patchMessage(newer, { ended_at: '2026-10-01T13:00:00Z' });
  const mark = (messageId: number) =>
    app.request(`/team/threads/${thread}/unread`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messageId }),
    });
  const unread = () => team.store.unread(team.store.thread(thread)!);
  team.markRead(thread);
  expect((await mark(newer)).status).toBe(200);
  expect(unread()).toBe(1);
  await mark(first);
  await mark(newer);
  expect(unread()).toBe(2);
  team.markRead(thread);
  expect(unread()).toBe(0);
  expect((await mark(send({}, null))).status).toBe(409);
  expect((await mark(send({ to_thread: team.store.mainThread(other).id }))).status).toBe(409);
});

it('uses a stable cursor when another device pins and unpins while paging', async () => {
  const { team, bot, send, list } = setup();
  for (let i = 0; i < 53; i++) team.setPin(bot, send({ body: String(i) }), 'body', true);
  const page = await list();
  expect(page.items).toHaveLength(50);
  team.setPin(bot, page.items[20]!.messageId, 'body', false);
  team.setPin(bot, send(), 'body', true);
  const rest = await list(`?before=${page.before}`);
  expect(rest.items.map((item) => item.preview)).toEqual(['2', '1', '0']);
  expect(rest.before).toBeNull();
});

it('shows a very old pin separately with the newest messages, only in its thread', () => {
  const { db, team, bot, other, thread, first } = setup();
  team.setPin(bot, first, 'answer', true);
  db.prepare(
    `WITH RECURSIVE nums(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM nums WHERE n<5000)
    INSERT INTO team_messages (kind,to_thread,body,created_at,status)
    SELECT 'request', ?, 'Recent', '2026-11-01T00:00:00Z','completed' FROM nums`,
  ).run(thread);
  const past = { from: first, more: 20 };
  const shown = team.history(thread, past);
  expect(shown).toHaveLength(201);
  expect(shown[0]).toMatchObject({ id: first, answer: 'Friday', separate: true });
  expect(team.history(team.store.mainThread(other).id, past)).toEqual([]);
});
