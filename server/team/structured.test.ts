import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ModelTarget } from '../../shared/team.js';
import type { AgentSession } from '../../shared/types.js';
import { Channel, type PictureFile } from '../agents/structured/channel.js';
import { openDb } from '../db.js';
import { insertProject } from '../store.js';
import { MessageFiles } from './messageFiles.js';
import { littleLeft } from './port.js';
import { migrateTeam } from './schema.js';
import {
  type SessionPort,
  TeamService,
  BUSY_SLEEP_MS,
  LOW_SLEEP_MS,
  LOW_SLEEPERS,
  SLEEP_MS,
} from './service.js';

const databases: ReturnType<typeof openDb>[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});

const on = (providerId: string, model: string | null = null): ModelTarget => ({
  providerId,
  model,
  reasoningEffort: null,
  accountId: null,
});

/** Bots behind structured connections that do what the test says. */
function world(targets: ModelTarget[] = [on('claude')]) {
  const db = openDb(':memory:');
  databases.push(db);
  migrateTeam(db);
  const projectId = insertProject(db, 'Shop', 'C:/shop');
  const clock = { now: Date.parse('2026-12-25T10:00:00Z') };
  const sessions = new Map<number, AgentSession>();
  const channels = new Map<number, Channel>();
  const sent: { session: number; text: string; files?: PictureFile[] }[] = [];
  const connect = (id: number) => {
    const channel = new Channel();
    channel.attach({
      start: () => undefined,
      receive: () => undefined,
      send: (_wire, text, files) => void sent.push({ session: id, text, files }),
      interrupt: () => undefined,
      compact: () => void sent.push({ session: id, text: '/compact' }),
      answer: () => undefined,
    });
    channels.set(id, channel);
    return channel;
  };
  const port: SessionPort = {
    get: (id) => {
      const s = sessions.get(id);
      return s ? { ...s, tailState: channels.get(id)?.activity ?? null } : null;
    },
    create: async (input) => {
      const id = Number(
        db
          .prepare(
            `INSERT INTO agent_sessions (project_id, name, command_json, cwd, created_at, started_at, log_path)
             VALUES (?, ?, '{}', '', '', '', '')`,
          )
          .run(input.projectId, input.name).lastInsertRowid,
      );
      sessions.set(id, {
        id,
        projectId,
        providerId: input.target.providerId,
        status: 'running',
        desiredState: 'running',
        queuedInputBytes: 0,
      } as AgentSession);
      connect(id);
      return { session: sessions.get(id)!, delivered: false };
    },
    type: () => {
      throw new Error('Nothing is typed into a structured connection');
    },
    transcript: async () => null,
    resumeOn: async () => undefined,
    stop: async (id) => {
      Object.assign(sessions.get(id)!, { status: 'killed', desiredState: 'stopped' });
      channels.get(id)!.close();
    },
    context: async (id) => channels.get(id)?.context ?? null,
    logins: () => [null],
    usage: () => null,
    recentInput: () => false,
    structured: () => true,
    channel: (id) => channels.get(id) ?? null,
  };
  const team = new TeamService(db, port, () => clock.now);
  const pass = async (n = 1) => {
    for (let i = 0; i < n; i++) {
      clock.now += 100;
      await team.tick();
      await new Promise((r) => setTimeout(r, 0));
    }
  };
  const add = (name: string) =>
    team.createAgent(projectId, {
      name,
      title: '',
      instructions: '',
      targets,
      switchAtPercent: null,
      rules: null,
    }).threads[0]!.id;
  const sessionOf = (thread: number) => team.threadView(team.store.thread(thread)!).sessionId!;
  const channelOf = (thread: number) => channels.get(sessionOf(thread))!;
  return { team, port, pass, add, sent, sessions, sessionOf, channelOf, connect, clock };
}

/** Starts the bot and gives it the message. */
async function begin(w: ReturnType<typeof world>, thread: number, text = 'Hello') {
  const m = w.team.sendAsOwner(thread, text);
  await w.pass(3);
  const channel = w.channelOf(thread);
  channel.accepted();
  await w.pass();
  const status = () => w.team.history(thread).find((d) => d.id === m.id)!;
  return { m, channel, status };
}

it('gives a message to the bot and takes the answer the moment the turn ends', async () => {
  const w = world();
  const atlas = w.add('Atlas');
  const { channel, status } = await begin(w, atlas);
  expect(w.sent).toHaveLength(1);
  expect(w.sent[0]!.text).toContain('About you');
  expect(status().status).toBe('running');
  channel.wrote('Let me look');
  await w.pass();
  // Words in the middle of a turn are not its answer yet.
  expect(status().status).toBe('running');
  channel.wrote('All done');
  channel.finished();
  await w.pass();
  expect(status()).toMatchObject({ status: 'completed', answer: 'All done' });
});

it('sends a message again with its files, and says that work on it had begun', async () => {
  const w = world();
  const dir = mkdtempSync(path.join(os.tmpdir(), 'pb-again-'));
  w.team.files = new MessageFiles(w.team.store.db, dir);
  const atlas = w.add('Atlas');
  const upload = [{ name: 'a.csv', type: 'text/csv', data: 'YQ==' }];
  const m = w.team.sendAsOwner(atlas, 'Import this', upload, 'Written on the page of the shop.');
  await w.pass(3);
  const channel = w.channelOf(atlas);
  channel.accepted();
  channel.used('import', true);
  await w.pass();
  await w.team.stopTurn(atlas);
  channel.finished();
  await w.pass(2);
  expect(w.team.history(atlas).find((d) => d.id === m.id)!.status).toBe('interrupted');
  expect(w.sent.at(-1)!.text).not.toContain('had begun before');
  const again = w.team.retry(m.id);
  await w.pass(3);
  expect(again.files).toEqual(m.files);
  // Once: a second press would have the work done twice.
  expect(w.team.history(atlas).find((d) => d.id === m.id)!.again).toBe(true);
  expect(() => w.team.retry(m.id)).toThrow('sent again already');
  const { text } = w.sent.at(-1)!;
  expect(text).toContain(path.join(dir, m.files![0]!.file));
  expect(text).toContain('Written on the page of the shop.');
  expect(text).toContain('Work on this had begun before and was cut off');
  rmSync(dir, { recursive: true, force: true });
});

it('lets a bot open a file of an earlier message, but not one of another chat', async () => {
  const w = world();
  const dir = mkdtempSync(path.join(os.tmpdir(), 'pb-given-'));
  w.team.files = new MessageFiles(w.team.store.db, dir);
  const upload = [{ name: 'a.csv', type: 'text/csv', data: 'YQ==' }];
  const [atlas, iris] = [w.add('Atlas'), w.add('Iris')];
  const mine = path.join(dir, w.team.sendAsOwner(atlas, 'Look', upload).files![0]!.file);
  const hers = path.join(dir, w.team.sendAsOwner(iris, 'Look', upload).files![0]!.file);
  await w.pass(3);
  const channel = w.channelOf(atlas);
  channel.accepted();
  channel.wrote('Seen');
  channel.finished();
  await w.pass(2);
  w.team.sendAsOwner(atlas, 'Once more');
  await w.pass(2);
  expect(w.sent.at(-1)!.text).toContain('Once more');
  expect([mine, hers].map((f) => channel.wasGiven(f))).toEqual([true, false]);
  rmSync(dir, { recursive: true, force: true });
});

it('lists for the bell what bots ask and have answered, until it is dealt with', async () => {
  const w = world();
  const [atlas, forge] = [w.add('Atlas'), w.add('Forge')];
  const ask = {
    id: 'p',
    kind: 'approval' as const,
    title: 'Bash',
    detail: 'npm test',
    questions: [],
  };
  const list = () => w.team.waiting().items.map((i) => [i.name, i.kind, i.text]);
  const first = await begin(w, atlas);
  const second = await begin(w, forge);
  expect(list()).toEqual([]);
  first.channel.wrote('All done.');
  first.channel.finished();
  second.channel.ask(ask);
  await w.pass(2);
  expect(list()).toEqual([
    ['Forge', 'asks', 'Bash'],
    ['Atlas', 'news', 'All done.'],
  ]);
  expect(w.team.waiting().sessions).toHaveLength(2);
  w.team.answerAsk(forge, 'p', { allow: true });
  w.team.store.patchThread(atlas, { read_at: new Date(w.clock.now).toISOString() });
  expect(list()).toEqual([]);
});

it('goes on in a new session when the tool no longer has the conversation', async () => {
  const w = world([on('codex')]);
  const atlas = w.add('Atlas');
  const first = await begin(w, atlas, 'The door code is 4711');
  first.channel.wrote('I will remember it');
  first.channel.finished();
  await w.pass(2);
  const old = w.sessionOf(atlas);
  // Woken again, and its record is gone.
  const gone = w.connect(old);
  gone.lost = true;
  const m = w.team.sendAsOwner(atlas, 'What was the code?');
  await w.pass(2);
  gone.failed('', 'no rollout found for thread id 0199');
  gone.finished();
  await w.pass(4);
  expect(w.sessionOf(atlas)).not.toBe(old);
  const text = w.sent.at(-1)!.text;
  expect(text).toContain('What was the code?');
  // What was said before goes along.
  expect(text).toContain('The door code is 4711');
  const next = w.channelOf(atlas);
  next.accepted();
  next.wrote('4711');
  next.finished();
  await w.pass(2);
  expect(w.team.history(atlas).find((d) => d.id === m.id)).toMatchObject({
    status: 'completed',
    answer: '4711',
    reason: null,
  });
});

it('does not try a lost conversation again when its tool is down', async () => {
  const w = world([on('claude')]);
  const atlas = w.add('Atlas');
  const first = await begin(w, atlas, 'The door code is 4711');
  first.channel.wrote('I will remember it');
  first.channel.finished();
  await w.pass(2);
  const old = w.sessionOf(atlas);
  first.channel.lost = true;
  first.channel.close();
  Object.assign(w.sessions.get(old)!, { status: 'dead', desiredState: 'stopped' });
  w.team.sendAsOwner(atlas, 'What was the code?');
  await w.pass(4);
  expect(w.sessionOf(atlas)).not.toBe(old);
  expect(w.sent.at(-1)!.text).toContain('The door code is 4711');
});

it('goes on in a new session when a terminal does not come back to the chat', async () => {
  const w = world([on('grok')]);
  const atlas = w.add('Atlas');
  const first = await begin(w, atlas, 'The door code is 4711');
  first.channel.wrote('I will remember it');
  first.channel.finished();
  await w.pass(2);
  const old = w.sessionOf(atlas);
  w.port.setStructured = async () => {
    throw new Error('no saved conversation');
  };
  await expect(w.team.setTerminal(atlas, true)).rejects.toThrow('no saved');
  await w.team.setTerminal(atlas, false);
  w.team.sendAsOwner(atlas, 'What was the code?');
  await w.pass(4);
  expect(w.sessionOf(atlas)).not.toBe(old);
  expect(w.sent.at(-1)!.text).toContain('The door code is 4711');
});

it('knows little memory on a large computer and on a small server', () => {
  const gb = 1024 ** 3;
  expect(littleLeft(1.9 * gb, 32 * gb, 'win32')).toBe(true);
  expect(littleLeft(2.1 * gb, 32 * gb, 'win32')).toBe(false);
  expect(littleLeft(1.5 * gb, 4 * gb, 'linux')).toBe(false);
  expect(littleLeft(0.5 * gb, 4 * gb, 'linux')).toBe(true);
  expect(littleLeft(0.1 * gb, 16 * gb, 'darwin')).toBe(false);
});

it('puts a few idle bots to sleep sooner when the computer is low on memory', async () => {
  const w = world();
  const names = ['Atlas', 'Iris', 'Forge', 'Mira', 'Otto', 'Vera'];
  const threads = names.map((n) => w.add(n));
  for (const t of threads) {
    const { channel } = await begin(w, t);
    channel.wrote('Done');
    channel.finished();
    await w.pass(2);
  }
  // Something of Atlas's still runs, and Vera works.
  w.channelOf(threads[0]!).background = 1;
  const running = () =>
    names.filter((_, i) => w.sessions.get(w.sessionOf(threads[i]!))!.status === 'running');
  let low = false;
  w.port.lowMemory = () => low;
  w.clock.now += LOW_SLEEP_MS + 60_001;
  await w.pass(2);
  expect(running()).toEqual(names);
  await begin(w, threads[5]!, 'One more');
  low = true;
  w.clock.now += 60_001;
  await w.pass(2);
  expect(LOW_SLEEPERS).toBe(3);
  expect(running()).toEqual(['Atlas', 'Otto', 'Vera']);
  w.clock.now += 60_001;
  await w.pass(2);
  expect(running()).toEqual(['Atlas', 'Vera']);
});

it('restarts a tool for the bots that are idle, and stops no work', async () => {
  const w = world();
  const [atlas, iris, forge] = ['Atlas', 'Iris', 'Forge'].map((n) => w.add(n));
  for (const t of [atlas!, iris!, forge!]) {
    const { channel } = await begin(w, t);
    channel.wrote('Done');
    channel.finished();
    await w.pass(2);
  }
  w.channelOf(iris!).background = 1;
  await begin(w, forge!, 'One more');
  expect(w.team.botsOn('claude')).toBe(3);
  expect(await w.team.restartTool('codex')).toEqual({ restarted: 0, working: 0 });
  expect(await w.team.restartTool('claude')).toEqual({ restarted: 1, working: 2 });
  const running = (t: number) => w.sessions.get(w.sessionOf(t))!.status === 'running';
  expect([atlas!, iris!, forge!].map(running)).toEqual([false, true, true]);
  // The same conversation goes on.
  const before = w.sessionOf(atlas!);
  const woken: number[] = [];
  w.port.resumeOn = async (id) => void woken.push(id);
  w.team.sendAsOwner(atlas!, 'Go on');
  await w.pass(1);
  expect(woken).toEqual([before]);
});

it('leaves a conversation alone that a limit keeps from opening', async () => {
  const w = world([on('codex')]);
  const atlas = w.add('Atlas');
  const { channel, status } = await begin(w, atlas);
  channel.lost = true;
  channel.failed('', 'You have hit your usage limit');
  channel.finished();
  const old = w.sessionOf(atlas);
  await w.pass(3);
  expect(w.sessionOf(atlas)).toBe(old);
  expect(status().status).toBe('queued');
});

it('keeps what a turn changed in files, also when another model has to go on', async () => {
  const w = world([on('claude'), on('codex')]);
  const atlas = w.add('Atlas');
  const root = w.team.store.folderOf(atlas);
  const edit = (path: string, kind: 'add' | 'change' | 'delete', patch: string) => ({
    path,
    kind,
    patch,
  });
  w.team.secretsOf = async () => ['given-key'];
  const { m, channel } = await begin(w, atlas);
  channel.used('echo private-command-argument', true, '', { id: 'a' });
  channel.toolOutcome('failed', 'a', 'given-key was refused');
  channel.edited([
    edit(`${root}/src/a.ts`, 'change', '@@ -1,1 +1,1 @@\n-one\n+two'),
    edit(`${root}/.env`, 'add', '@@ -0,0 +1,1 @@\n+KEY=hunter2'),
    edit(`${root}/tmp.txt`, 'add', '@@ -0,0 +1,1 @@\n+x'),
  ]);
  channel.limited = { resetsAt: '2026-12-25T15:00:00Z' };
  channel.failed('rate_limit', 'Limit reached');
  channel.finished();
  await w.pass(4);
  const next = w.channelOf(atlas);
  next.accepted();
  next.used('private-tool-argument', false, 'webSearch');
  next.used('private-tool-argument', false, 'unrecognized-private-name');
  next.edited([
    edit(`${root}/src/a.ts`, 'change', '@@ -9,0 +9,1 @@\n+three'),
    edit(`${root}/tmp.txt`, 'delete', '@@ -1,1 +0,0 @@\n-x'),
  ]);
  next.wrote('Done.');
  next.finished();
  await w.pass(3);
  expect(await w.team.search('command web search')).toMatchObject([{ message: m.id }]);
  expect(await w.team.search('tool failed')).toMatchObject([{ message: m.id }]);
  expect(await w.team.search('private-command-argument')).toEqual([]);
  expect(await w.team.search('private-tool-argument')).toEqual([]);
  expect(await w.team.search('unrecognized-private-name')).toEqual([]);
  // Of both models, and without the key. The owner's search has none of it.
  expect(w.team.store.steps.of(m.id)).toEqual([
    { label: 'echo private-command-argument', failed: 1, error: '[masked] was refused' },
    { label: 'private-tool-argument', failed: 0, error: null },
    { label: 'private-tool-argument', failed: 0, error: null },
  ]);
  expect(w.team.history(atlas)[0]!.did).toEqual({ id: m.id, count: 3, failed: 1 });
  expect(w.team.stepsOf(m.id)[0]).toEqual({
    label: 'echo private-command-argument',
    failed: true,
    error: '[masked] was refused',
  });
  expect(w.team.history(atlas)[0]!.work).toEqual({
    id: m.id,
    commands: true,
    changes: [
      { path: '.env', kind: 'add', added: 1, removed: 0, hidden: 'secret' },
      { path: 'src/a.ts', kind: 'change', added: 2, removed: 1, hidden: null },
    ],
  });
  // What may be a password is not kept anywhere.
  expect(w.team.changesOf(m.id)).toEqual([
    { path: '.env', patch: null },
    { path: 'src/a.ts', patch: '@@ -1,1 +1,1 @@\n-one\n+two\n@@ -9,0 +9,1 @@\n+three' },
  ]);
  await w.team.removeMessage(m.id);
  expect(w.team.store.changes.of(m.id)).toEqual([]);
});

describe('what goes on after a turn', () => {
  /** A turn that the CLI begins by itself. */
  const alone = async (w: ReturnType<typeof world>, thread: number, text: string) => {
    const channel = w.channelOf(thread);
    channel.began();
    channel.wrote(text);
    channel.finished();
    await w.pass(2);
  };
  const answered = async (w: ReturnType<typeof world>, thread: number, text: string) => {
    const channel = w.channelOf(thread);
    channel.accepted();
    channel.wrote(text);
    channel.finished();
    await w.pass(3);
  };

  it('is heard, once, and leaves the answer before it alone', async () => {
    const w = world();
    const atlas = w.add('Atlas');
    await begin(w, atlas, 'Run the long test and tell me');
    await answered(w, atlas, 'Started.');
    w.team.store.patchThread(atlas, { read_at: new Date(w.clock.now).toISOString() });
    await alone(w, atlas, 'All 40 passed.');
    await w.pass(2);
    expect(w.team.history(atlas).map((m) => m.answer)).toEqual(['Started.', 'All 40 passed.']);
    expect(w.team.threadView(w.team.store.thread(atlas)!).unread).toBe(1);
    expect(w.sent).toHaveLength(1);
  });

  it('keeps a new message waiting until it has ended', async () => {
    const w = world();
    const atlas = w.add('Atlas');
    await begin(w, atlas);
    await answered(w, atlas, 'Started.');
    const channel = w.channelOf(atlas);
    channel.began();
    w.team.sendAsOwner(atlas, 'And now?');
    await w.pass(3);
    expect(w.sent).toHaveLength(1);
    channel.wrote('Done.');
    channel.finished();
    await w.pass(3);
    expect(w.sent).toHaveLength(2);
    await answered(w, atlas, 'Nothing.');
    const said = w.team.history(atlas).map((m) => m.answer);
    expect([...said].sort()).toEqual(['Done.', 'Nothing.', 'Started.']);
  });

  it('wakes a bot whose CLI does not, and stays quiet when there is nothing to say', async () => {
    const w = world([on('codex')]);
    const atlas = w.add('Atlas');
    await begin(w, atlas);
    await answered(w, atlas, 'Started.');
    w.channelOf(atlas).happened({ ended: 'Command: npm test\nExit code: 0' });
    await w.pass(3);
    expect(w.sent.at(-1)!.text).toContain('Exit code: 0');
    expect(w.sent.at(-1)!.text).toContain('wait for its result');
    await answered(w, atlas, '[nothing new]');
    expect(w.team.history(atlas).at(-1)).toMatchObject({ quiet: true, status: 'completed' });
  });

  it('reaches the bot that had asked for it', async () => {
    const w = world();
    const [atlas, forge] = [w.add('Atlas'), w.add('Forge')];
    const { channel } = await begin(w, atlas, 'Have it tested');
    w.team.sendAsAgent(w.sessionOf(atlas), { to: ['Forge'], text: 'Test it', expectsReply: true });
    channel.wrote('I asked Forge.');
    channel.finished();
    await w.pass(4);
    await answered(w, forge, 'Started.');
    await answered(w, atlas, 'Forge has started.');
    await alone(w, forge, 'Two tests fail.');
    expect(w.sent.at(-1)!.text).toContain('Two tests fail.');
    await answered(w, atlas, 'Forge found two failures.');
    expect(w.team.history(atlas).at(-1)).toMatchObject({ answer: 'Forge found two failures.' });
  });

  it('is said once in a channel, also when it goes to the bot that asked', async () => {
    const w = world();
    const agentOf = (thread: number) => w.team.store.thread(thread)!.agent_id;
    const [lead, helper] = [agentOf(w.add('Atlas')), agentOf(w.add('Forge'))];
    const room = w.team.rooms.create(w.team.store.agent(lead)!.project_id, {
      name: 'Launch',
      purpose: '',
      members: [lead, helper],
      leadId: lead,
    });
    const threadOf = (agent: number) =>
      w.team.store.roomThreads(room.id).find((t) => t.agent_id === agent)!.id;
    const said = () => w.team.rooms.posts(room.id).filter((p) => p.kind === 'said');
    w.team.rooms.send(room.id, 'Have it tested');
    await w.pass(3);
    w.team.sendAsAgent(w.sessionOf(threadOf(lead)), {
      to: ['Forge'],
      text: 'Test it',
      expectsReply: true,
    });
    await answered(w, threadOf(lead), 'I asked Forge.');
    await answered(w, threadOf(helper), 'Started.');
    await answered(w, threadOf(lead), 'Forge has started.');
    await alone(w, threadOf(helper), 'Two tests fail.');
    await answered(w, threadOf(lead), 'Forge found two failures.');
    await alone(w, threadOf(lead), 'My own check is done.');
    const texts = said().map((p) => p.text);
    expect(texts.filter((t) => t === 'Two tests fail.')).toHaveLength(1);
    expect(texts.slice(-2)).toEqual(['Forge found two failures.', 'My own check is done.']);
  });

  it('lets a bot with something running sleep later', async () => {
    const w = world();
    const atlas = w.add('Atlas');
    await begin(w, atlas);
    await answered(w, atlas, 'Started.');
    const channel = w.channelOf(atlas);
    channel.background = 1;
    w.clock.now += 2 * SLEEP_MS;
    await w.pass(2);
    expect(channel.ended).toBe(false);
    w.clock.now += BUSY_SLEEP_MS;
    await w.pass(2);
    expect(channel.ended).toBe(true);
  });
});

it('shows a picture to the backup model too', async () => {
  const w = world([on('claude'), on('codex')]);
  const dir = mkdtempSync(path.join(os.tmpdir(), 'pb-shown-'));
  w.team.files = new MessageFiles(w.team.store.db, dir);
  const atlas = w.add('Atlas');
  const data = Buffer.alloc(33);
  Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(data);
  data.writeUInt32BE(9, 16);
  data.writeUInt32BE(9, 20);
  const m = w.team.sendAsOwner(atlas, 'What is wrong here?', [
    { name: 'shot.png', type: 'image/png', data: data.toString('base64') },
  ]);
  const file = path.join(dir, m.files![0]!.file);
  await w.pass(3);
  const first = w.channelOf(atlas);
  first.accepted();
  first.failed('rate_limit', 'You have hit your limit');
  first.finished();
  await w.pass(6);
  expect(w.sent.map((s) => s.files)).toEqual([
    [{ path: file, type: 'image/png' }],
    [{ path: file, type: 'image/png' }],
  ]);
  expect(w.sent[1]!.session).not.toBe(w.sent[0]!.session);
  expect(w.sent[1]!.text).toContain(file);
  rmSync(dir, { recursive: true, force: true });
});

it('compacts a full Codex conversation right after the answer, and then gives it what came meanwhile', async () => {
  const w = world([on('codex')]);
  const atlas = w.add('Atlas');
  const { channel, status } = await begin(w, atlas);
  channel.context = { used: 85_000, window: 100_000 };
  channel.wrote('Done');
  channel.finished();
  await w.pass();
  expect(status().status).toBe('completed');
  expect(w.sent.at(-1)!.text).toBe('/compact');
  w.team.sendAsOwner(atlas, 'Next');
  await w.pass(3);
  expect(w.sent.at(-1)!.text).toBe('/compact');
  channel.context = { used: 9_000, window: 100_000 };
  channel.compacted();
  await w.pass(3);
  expect(w.sent.at(-1)!.text).toContain('Next');
  expect(w.sent.filter((m) => m.text === '/compact')).toHaveLength(1);
});

it('carries a request to another bot and its answer back', async () => {
  const w = world();
  const [atlas, forge] = [w.add('Atlas'), w.add('Forge')];
  const { channel, status } = await begin(w, atlas);
  w.team.sendAsAgent(w.sessionOf(atlas), { to: ['Forge'], text: 'Price?', expectsReply: true });
  channel.wrote('Asked Forge');
  channel.finished();
  await w.pass(3);
  expect(status().status).toBe('waiting');
  const other = w.channelOf(forge);
  other.accepted();
  other.wrote('19 USD');
  other.finished();
  await w.pass(3);
  expect(w.sent.at(-1)).toMatchObject({ session: w.sessionOf(atlas) });
  expect(w.sent.at(-1)!.text).toContain('19 USD');
});

it('shows what it waits for, and takes the owner’s word once', async () => {
  const w = world();
  const atlas = w.add('Atlas');
  const { channel, status } = await begin(w, atlas);
  channel.ask({ id: 'p', kind: 'approval', title: 'Write', detail: 'a.txt', questions: [] });
  await w.pass(5);
  const view = () => w.team.threadView(w.team.store.thread(atlas)!);
  expect(view()).toMatchObject({ state: 'needs-you', asks: [{ id: 'p' }] });
  expect(status().status).toBe('running');
  w.team.answerAsk(atlas, 'p', { allow: true });
  expect(view()).toMatchObject({ state: 'working', asks: [] });
  expect(() => w.team.answerAsk(atlas, 'p', { allow: true })).toThrow('no longer');
});

it('stops a turn on the owner’s word and keeps the next message', async () => {
  const w = world();
  const atlas = w.add('Atlas');
  const { channel, status } = await begin(w, atlas);
  w.team.sendAsOwner(atlas, 'Next');
  await w.pass();
  expect(w.sent).toHaveLength(1);
  await w.team.stopTurn(atlas);
  channel.finished();
  await w.pass(2);
  expect(status()).toMatchObject({ status: 'interrupted', reason: 'You stopped it' });
  expect(w.sent.at(-1)!.text).toContain('Next');
});

it('does a waiting message of the owner’s now, before the others that wait', async () => {
  const w = world();
  const [atlas, forge] = [w.add('Atlas'), w.add('Forge')];
  const { channel, status } = await begin(w, atlas);
  w.team.sendAsOwner(atlas, 'Second');
  const third = w.team.sendAsOwner(atlas, 'Third');
  expect(third.behind).toBe(true);
  await begin(w, forge);
  w.team.sendAsAgent(w.sessionOf(forge), { to: ['Atlas'], text: 'Psst', expectsReply: false });
  const asked = w.team.store.queue(atlas).find((m) => m.body === 'Psst')!;
  await expect(w.team.now(asked.id)).rejects.toThrow('not waiting');
  await w.team.now(third.id);
  channel.finished();
  await w.pass(2);
  expect(status()).toMatchObject({ status: 'interrupted', reason: 'You stopped it' });
  expect(w.sent.at(-1)!.text).toContain('Third');
  await expect(w.team.now(third.id)).rejects.toThrow('not waiting');
  expect(w.team.store.queue(atlas).map((m) => m.body)).toEqual(['Second', 'Psst']);
});

it('moves to the backup at a limit, saying that work had begun', async () => {
  const w = world([on('claude'), on('codex')]);
  const atlas = w.add('Atlas');
  const { channel, status } = await begin(w, atlas);
  channel.used('Bash');
  channel.limited = { resetsAt: '2026-12-25T15:00:00Z' };
  channel.failed('rate_limit', 'Limit reached');
  channel.finished();
  await w.pass(4);
  expect(w.sent).toHaveLength(2);
  expect(w.sent[1]!.text).toContain('Work on this had begun');
  expect(w.sessions.get(w.sessionOf(atlas))!.providerId).toBe('codex');
  expect(status().status).toBe('starting');
});

it('never repeats a message that was under way when the app or its CLI restarted', async () => {
  const w = world();
  const atlas = w.add('Atlas');
  const { status } = await begin(w, atlas);
  // The new process resumed the conversation, and knows nothing of the message.
  w.connect(w.sessionOf(atlas));
  await w.pass(3);
  expect(status()).toMatchObject({
    status: 'interrupted',
    reason: 'It was restarted before this was finished',
  });
  expect(w.sent).toHaveLength(1);
});

it('says so when the CLI closes in the middle', async () => {
  const w = world();
  const atlas = w.add('Atlas');
  const { channel, status } = await begin(w, atlas);
  channel.close();
  await w.pass();
  expect(status()).toMatchObject({ status: 'interrupted' });
  expect(status().reason).toContain('closed');
});
