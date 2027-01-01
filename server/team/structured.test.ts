import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_RULES, type ModelTarget } from '../../shared/team.js';
import type { AgentSession } from '../../shared/types.js';
import { Channel, type PictureFile } from '../agents/structured/channel.js';
import { openDb } from '../db.js';
import { iconTeam } from '../desktop/icon.js';
import { BotDesktops } from '../desktop/service.js';
import { RealtimeService } from '../realtime/service.js';
import { deleteProject, insertProject } from '../store.js';
import { MessageFiles } from './messageFiles.js';
import { setGlobalDefaults } from './newBots.js';
import { littleLeft } from './port.js';
import { commandRule, commandsAllowed, setCommandRule } from './rules.js';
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
        projectId: input.projectId,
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
  const add = (name: string, project = projectId) =>
    team.createAgent(project, {
      name,
      title: '',
      instructions: '',
      targets,
      switchAtPercent: null,
      rules: null,
    }).threads[0]!.id;
  const sessionOf = (thread: number) => team.threadView(team.store.thread(thread)!).sessionId!;
  const channelOf = (thread: number) => channels.get(sessionOf(thread))!;
  return {
    team,
    port,
    pass,
    add,
    sent,
    sessions,
    channels,
    sessionOf,
    channelOf,
    connect,
    clock,
  };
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

it('leaves out a connected tool whose schema loops when the model refuses it, then continues the message', async () => {
  const w = world([on('opencode', 'opencode-go/muse-ember-1.1')]);
  const restarts: { id: number; names: string[] }[] = [];
  w.port.loopingTools = async () => ['linear'];
  w.port.restartWithoutTools = async (id, names) => {
    restarts.push({ id, names });
    w.channels.get(id)!.close();
    Object.assign(w.sessions.get(id)!, { status: 'running', desiredState: 'running' });
    w.connect(id);
  };
  const thread = w.add('Forge');
  const { channel, status } = await begin(w, thread, 'Create the owner pages');
  channel.accepted();
  channel.failed('', 'Internal error: Recursive JSON schemas are not currently supported');
  channel.finished();
  await w.pass(3);
  expect(restarts).toHaveLength(1);
  expect(restarts[0]!.names).toEqual(['linear']);
  expect(w.sent).toHaveLength(2);
  expect(w.sent[1]!.text).toContain('these connected tools were left out for this try: linear');
  expect(w.sent[1]!.text).toContain('The request just above is still in this conversation');
  expect(w.sent[1]!.text).not.toContain('Create the owner pages');
  const retried = w.channelOf(thread);
  retried.accepted();
  retried.wrote('Done');
  retried.finished();
  await w.pass(3);
  expect(status().status).toBe('completed');
  expect(status().answer).toBe('Done');
});

it('keeps the model error when no connected tool server loops, and tries a restart only once', async () => {
  const w = world([on('opencode', 'opencode-go/muse-ember-1.1')]);
  let restarts = 0;
  let looping: string[] = [];
  w.port.loopingTools = async () => looping;
  w.port.restartWithoutTools = async (id) => {
    restarts++;
    w.channels.get(id)!.close();
    Object.assign(w.sessions.get(id)!, { status: 'running', desiredState: 'running' });
    w.connect(id);
  };
  const first = w.add('No tools');
  const one = await begin(w, first);
  one.channel.accepted();
  one.channel.failed('', 'Internal error: Recursive JSON schemas are not currently supported');
  one.channel.finished();
  await w.pass(4);
  expect(restarts).toBe(0);
  expect(one.status().status).toBe('failed');
  expect(one.status().reason).toContain('Recursive JSON schemas');

  looping = ['linear'];
  const second = w.add('Loops again');
  const two = await begin(w, second);
  two.channel.accepted();
  two.channel.failed('', 'Internal error: Recursive JSON schemas are not currently supported');
  two.channel.finished();
  await w.pass(3);
  expect(restarts).toBe(1);
  expect(w.sent.filter((s) => s.session === w.sessionOf(second))).toHaveLength(2);
  const retried = w.channelOf(second);
  retried.accepted();
  retried.failed('', 'Internal error: Recursive JSON schemas are not currently supported');
  retried.finished();
  await w.pass(4);
  expect(restarts).toBe(1);
  expect(two.status().status).toBe('failed');
  expect(two.status().reason).toContain('Recursive JSON schemas');
});

it('finishes a running turn before taking the new shared model and its backups', async () => {
  const w = world([on('claude')]);
  const thread = w.add('Atlas');
  const { channel, status } = await begin(w, thread);
  const view = () => w.team.threadView(w.team.store.thread(thread)!);
  const primary = on('codex', 'one');
  const backup = on('grok', 'two');
  setGlobalDefaults(w.team.store.db, {
    bot: { targets: [primary, backup], switchAtPercent: 10 },
    applyToAll: true,
  });
  const next = w.team.sendAsOwner(thread, 'Next');
  await w.pass(2);
  expect(view().target?.providerId).toBe('claude');
  expect(w.sent).toHaveLength(1);
  channel.wrote('Finished the first task');
  channel.finished();
  await w.pass(5);
  expect(status().status).toBe('completed');
  expect(view().target).toEqual(primary);
  const second = w.channelOf(thread);
  second.accepted();
  second.limited = { resetsAt: '2026-12-25T15:00:00Z' };
  second.failed('rate_limit', 'Limit reached');
  second.finished();
  await w.pass(5);
  expect(view().target).toEqual(backup);
  expect(w.team.store.inFlight(thread)?.id).toBe(next.id);
  expect(w.sent).toHaveLength(3);
});

it('waits for background work before changing pool logins and sends the message once', async () => {
  const w = world();
  const thread = w.add('Atlas');
  const { channel } = await begin(w, thread);
  const first = w.sessionOf(thread);
  channel.background = 1;
  channel.wrote('Checking in the background');
  channel.finished();
  await w.pass();
  w.port.logins = () => [7, null];
  w.team.sendAsOwner(thread, 'Next');
  await w.pass(3);
  expect(w.sessionOf(thread)).toBe(first);
  expect(w.sent).toHaveLength(1);
  channel.background = 0;
  await w.pass(4);
  expect(w.sessionOf(thread)).not.toBe(first);
  expect(w.team.threadView(w.team.store.thread(thread)!).target?.accountId).toBe(7);
  expect(w.sent).toHaveLength(2);
});

it('shows live thinking and masked tool activity until the turn ends, failing closed when secrets cannot be read', async () => {
  const w = world();
  w.team.secretsOf = async () => ['vault-secret-99'];
  const id = w.add('Atlas');
  const { channel } = await begin(w, id);
  const view = () => w.team.threadView(w.team.store.thread(id)!);
  channel.live = 'Checking the tests.';
  channel.wrote(channel.live);
  channel.thought('t1', 'Reviewing with vault-secret-99 first.');
  channel.used('Read app.ts', false, 'read', { id: 'r1' });
  channel.used('cat .env', true, 'execute', { id: 'r2' });
  channel.toolOutcome('failed', 'r2', 'vault-secret-99 failed');
  channel.used('npm test --token hunter2', true, 'execute', { id: 'r3' });
  channel.toolOutcome('failed', 'r3', 'Error with vault-secret-99');
  const t = view();
  expect(t.live).toBe('Checking the tests.');
  expect(t.progress?.updates).toEqual([{ after: 0, text: 'Checking the tests.' }]);
  expect(t.progress?.count).toBe(4);
  expect(t.progress?.recent).toEqual([
    {
      id: 't1',
      kind: 'thinking',
      action: 'Thinking',
      detail: 'Reviewing with [masked] first.',
      status: 'completed',
    },
    {
      id: 'r1',
      kind: 'tool',
      action: 'Reading a file',
      detail: 'Read app.ts',
      status: 'started',
    },
    {
      id: 'r2',
      kind: 'tool',
      action: 'Running a command',
      detail: '(a file for passwords or keys)',
      status: 'failed',
    },
    {
      id: 'r3',
      kind: 'tool',
      action: 'Running a command',
      detail: 'npm test --token [masked]',
      status: 'failed',
      error: 'Error with [masked]',
    },
  ]);
  expect(JSON.stringify(t.progress)).not.toContain('vault-secret-99');
  expect(JSON.stringify(t.progress)).not.toContain('hunter2');
  // Unreadable secrets fall back to fixed action labels alone.
  channel.setSecrets(null);
  expect(view().progress?.updates).toBeUndefined();
  expect(view().live).toBe('');
  expect(view().progress?.recent[0]).toEqual({
    id: 't1',
    kind: 'thinking',
    action: 'Thinking',
    status: 'completed',
  });
  expect(view().progress?.recent[3]).toEqual({
    id: 'r3',
    kind: 'tool',
    action: 'Running a command',
    status: 'failed',
  });
  channel.setSecrets(['vault-secret-99']);
  channel.live = 'The tests failed on vault-secret-99.';
  channel.wrote(channel.live);
  expect(view().progress?.updates?.at(-1)).toEqual({
    after: 4,
    text: 'The tests failed on [masked].',
  });
  expect(view().live).toBe('The tests failed on [masked].');
  channel.live = 'Here is the result.';
  expect(view().live).toBe(channel.live);
  channel.finished();
  expect(view().progress).toBeUndefined();
  expect(view().live).toBe('');
});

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
  const choice = w.team.waiting().items[0]!.ask!.id;
  expect(choice).toBe(w.team.threadView(w.team.store.thread(forge)!).asks[0]!.id);
  w.team.answerAsk(forge, choice, { allow: true });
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

it('lets a departing login finish turns and background work before only its idle chats sleep', async () => {
  const w = world();
  w.port.logins = () => [7];
  const thread = w.add('First');
  const { channel } = await begin(w, thread);
  const session = w.sessionOf(thread);
  const running = () => w.sessions.get(session)!.status === 'running';
  await w.team.releaseIdleLogin(7);
  expect(running()).toBe(true);
  channel.wrote('Done');
  channel.background = 1;
  channel.finished();
  await w.pass(2);
  await w.team.releaseIdleLogin(7);
  expect(running()).toBe(true);
  channel.background = 0;
  await w.team.releaseIdleLogin(8);
  expect(running()).toBe(true);
  w.port.structured = () => false;
  await w.team.releaseIdleLogin(7);
  expect(running()).toBe(true);
  w.port.structured = () => true;
  await w.team.releaseIdleLogin(7);
  expect(running()).toBe(false);
});

it('waits on a pending pin and resumes it once on cancellation', async () => {
  const w = world([{ ...on('claude'), accountId: 7 }]);
  const thread = w.add('First');
  const { channel } = await begin(w, thread);
  channel.wrote('Done');
  channel.finished();
  await w.pass(2);
  w.port.leaving = (id) => id === 7;
  w.team.sendAsOwner(thread, 'Next');
  await w.pass(3);
  expect(w.sent).toHaveLength(1);
  w.port.leaving = () => false;
  w.team.poolChanged('claude', 7);
  await w.pass(3);
  expect(w.sent).toHaveLength(2);
  expect(w.sent[1]!.text).toContain('Next');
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
  expect(await w.team.restartTool('codex')).toEqual({ restarted: 0, left: 0 });
  expect(await w.team.restartTool('claude')).toEqual({ restarted: 1, left: 2 });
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
    {
      kind: 'tool',
      label: 'echo private-command-argument',
      failed: 1,
      error: '[masked] was refused',
    },
    { kind: 'tool', label: 'private-tool-argument', failed: 0, error: null },
    { kind: 'tool', label: 'private-tool-argument', failed: 0, error: null },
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

  it('keeps unsolicited background output local after an answer crossed a project link', async () => {
    const w = world();
    const atlas = w.add('Atlas');
    const agent = w.team.store.thread(atlas)!.agent_id;
    const here = w.team.store.agent(agent)!.project_id;
    const other = insertProject(w.team.store.db, 'Studio', 'C:/studio');
    const forge = w.add('Forge', other);
    const destination = w.team.store.thread(forge)!.agent_id;
    const form = w.team.links.choices(here);
    w.team.setRules(here, form.rules, {
      revision: form.revision,
      links: [{ agentId: agent, projectId: other, otherAgentId: destination }],
    });
    const { channel } = await begin(w, atlas, 'Ask for an estimate');
    w.team.sendAsAgent(w.sessionOf(atlas), {
      to: [`/bot/${destination}`],
      text: 'How much?',
      expectsReply: true,
    });
    channel.wrote('I asked.');
    channel.finished();
    await w.pass(4);
    await answered(w, forge, 'Ten.');
    expect(w.sent.at(-1)!.text).toContain('Ten.');
    await answered(w, atlas, 'The estimate is ten.');
    await alone(w, forge, 'Private report from an unrelated program.');
    expect(w.team.history(forge).at(-1)?.answer).toContain('Private report');
    expect(
      w.team
        .history(atlas)
        .filter((m) => m.kind === 'result')
        .map((m) => m.body),
    ).toEqual(['Ten.']);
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
  const choice = view().asks[0]!.id;
  expect(choice).not.toBe('p');
  expect(view()).toMatchObject({ state: 'needs-you', asks: [{ id: choice }] });
  expect(status().status).toBe('running');
  w.team.answerAsk(atlas, choice, { allow: true });
  expect(view()).toMatchObject({ state: 'working', asks: [] });
  expect(() => w.team.answerAsk(atlas, choice, { allow: true })).toThrow('no longer');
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

it('says what helps when a model is gone, unless a backup takes over', async () => {
  const gone = 'Unknown model ID: gemini-3-flash-high';
  for (const [text, backup, reason] of [
    [gone, false, `${gone} (Choose another model for this bot, then send it again.)`],
    [gone, true, null],
    ['Something broke', false, 'Something broke'],
  ] as const) {
    const w = world([on('claude'), ...(backup ? [on('codex')] : [])]);
    const atlas = w.add('Atlas');
    const { m, channel } = await begin(w, atlas);
    channel.failed('', text);
    channel.finished();
    await w.pass(4);
    const now = w.team.store.message(m.id)!;
    if (reason) expect([now.status, now.reason], text).toEqual(['failed', reason]);
    else expect(now.reason ?? '', text).not.toContain('Choose another');
    expect(w.sent, text).toHaveLength(backup ? 2 : 1);
  }
});

it.each(['Limit reached', 'ECONNRESET'])(
  'honours an explicit limit after work even when the CLI reports %s',
  async (error) => {
    const w = world([on('claude'), on('codex')]);
    const atlas = w.add('Atlas');
    const { channel, status } = await begin(w, atlas);
    channel.used('Bash');
    channel.limited = { resetsAt: '2026-12-25T15:00:00Z' };
    channel.failed('rate_limit', error);
    channel.finished();
    await w.pass(4);
    expect(w.sent).toHaveLength(2);
    expect(w.sent[1]!.text).toContain('Work on this had begun');
    expect(w.sessions.get(w.sessionOf(atlas))!.providerId).toBe('codex');
    expect(status().status).toBe('starting');
  },
);

it('keeps a confirmed answer when the CLI restarts before the next poll', async () => {
  const w = world();
  const atlas = w.add('Atlas');
  const { channel, status } = await begin(w, atlas);
  channel.setSecrets(['test-marker']);
  channel.wrote('Finished test-marker');
  channel.finished();
  channel.close();
  w.connect(w.sessionOf(atlas));
  await w.pass(3);
  expect(status()).toMatchObject({
    status: 'completed',
    answer: 'Finished [masked]',
    reason: null,
  });
  expect(status().replies).toBeUndefined();
  expect(w.sent).toHaveLength(1);
  expect(w.team.store.db.prepare('SELECT who FROM used_turns').all()).toEqual([{ who: 'Atlas' }]);
});

it('keeps a replaced connection only long enough to mask and finish its own reply', async () => {
  const w = world();
  const atlas = w.add('Atlas');
  const { channel, status } = await begin(w, atlas);
  const { promise, resolve } = Promise.withResolvers<string[]>();
  channel.awaitSecrets(promise);
  channel.wrote('Ready test-marker');
  channel.finished();
  channel.close();
  const current = w.connect(w.sessionOf(atlas));
  await w.pass(2);
  expect(status()).toMatchObject({ status: 'running', answer: null });
  resolve(['test-marker']);
  await w.pass(2);
  expect(status()).toMatchObject({ status: 'completed', answer: 'Ready [masked]' });
  const next = w.team.sendAsOwner(atlas, 'Check the next section');
  await w.pass(3);
  current.accepted();
  current.wrote('Next section');
  current.finished();
  await w.pass(2);
  expect(w.team.store.message(next.id)).toMatchObject({
    status: 'completed',
    answer: 'Next section',
  });
  expect(w.sent).toHaveLength(2);
});

it('respects Stop when the CLI reconnects before confirming the cancellation', async () => {
  const w = world();
  const atlas = w.add('Atlas');
  const { channel, status } = await begin(w, atlas);
  await w.team.stopTurn(atlas);
  channel.close();
  w.connect(w.sessionOf(atlas));
  await w.pass(4);
  expect(status()).toMatchObject({ status: 'interrupted', reason: 'You stopped it' });
  expect(w.sent).toHaveLength(1);
});

it('does not repeat a message that was under way when its CLI alone restarted', async () => {
  const w = world();
  const atlas = w.add('Atlas');
  const { channel, status, m } = await begin(w, atlas);
  channel.setSecrets(['test-marker']);
  channel.wrote('Checked test-marker');
  channel.used('Read');
  w.port.transcript = async () => [
    { id: 'older', kind: 'assistant', text: 'A different turn', at: null },
  ];
  // The new process resumed the conversation, and knows nothing of the message.
  w.connect(w.sessionOf(atlas));
  await w.pass(3);
  expect(status()).toMatchObject({
    status: 'interrupted',
    reason: 'The AI tool restarted before it confirmed the result.',
    answer: null,
    replies: [{ text: 'Checked [masked]' }],
  });
  expect(w.sent).toHaveLength(1);
  const resumed = w.team.retry(m.id);
  expect(() => w.team.retry(m.id)).toThrow('sent again already');
  await w.pass(3);
  expect(w.sent).toHaveLength(2);
  expect(w.sent[1]!.text).toContain('Check what is done already');
  const next = w.channelOf(atlas);
  next.accepted();
  next.wrote('All done');
  next.finished();
  await w.pass(2);
  expect(w.team.store.message(resumed.id)).toMatchObject({
    status: 'completed',
    answer: 'All done',
  });
});

/** The app starts anew on the same data: its CLIs are there again and know of no message. */
function restart(w: ReturnType<typeof world>, thread: number, after = 5_000) {
  w.clock.now += after;
  w.connect(w.sessionOf(thread));
  const team = new TeamService(w.team.store.db, w.port, () => w.clock.now);
  const pass = async (n = 1) => {
    for (let i = 0; i < n; i++) {
      w.clock.now += 100;
      await team.tick();
      await new Promise((r) => setTimeout(r, 0));
    }
  };
  return { team, pass };
}

it('persists a message across repeated app restarts up to the cap, before what waits', async () => {
  const w = world();
  const atlas = w.add('Atlas');
  const { m, channel } = await begin(w, atlas, 'Sort the shelf');
  channel.used('Bash');
  w.team.sendAsOwner(atlas, 'And then the bin');
  let current = restart(w, atlas);
  await current.pass(3);
  expect(w.sent).toHaveLength(2);
  expect(w.sent[1]!.text).toContain('Sort the shelf');
  expect(w.sent[1]!.text).toContain('Work on this had begun before and was cut off');
  // The same message, so nothing shows twice.
  expect(current.team.history(atlas).map((d) => d.body)).toEqual([
    'Sort the shelf',
    'And then the bin',
  ]);
  expect(current.team.store.queue(atlas).map((q) => q.body)).toEqual(['And then the bin']);

  // Survives repeated app restarts (up to 8), then stops on the 9th so a crash loop cannot spin forever.
  for (let i = 2; i <= 8; i++) {
    w.channelOf(atlas).accepted();
    await current.pass();
    current = restart(w, atlas);
    await current.pass(3);
    expect(current.team.store.message(m.id)!.restarted).toBe(i);
  }
  w.channelOf(atlas).accepted();
  await current.pass();
  const capped = restart(w, atlas);
  await capped.pass(3);
  expect(capped.team.store.message(m.id)!.status).toBe('interrupted');
  expect(w.sent.filter((s) => s.text.includes('Sort the shelf'))).toHaveLength(9);
  // The owner still can.
  expect(capped.team.retry(m.id).status).toBe('queued');
});

it('tells a Codex bot that it can ask past its sandbox, unless it may not or need not', async () => {
  for (const [provider, work, told] of [
    ['codex', 'tool', true],
    ['codex', 'edit', true],
    ['codex', 'read', false],
    ['codex', 'auto', false],
    ['codex', 'full', false],
    ['claude', 'tool', false],
  ] as const) {
    const w = world([on(provider)]);
    const atlas = w.add('Atlas');
    const id = w.team.store.thread(atlas)!.agent_id;
    w.team.store.db
      .prepare('UPDATE team_agents SET rules_json = ? WHERE id = ?')
      .run(JSON.stringify({ ...DEFAULT_RULES, work }), id);
    w.team.sendAsOwner(atlas, 'Hello');
    await w.pass(3);
    expect(w.sent[0]!.text.includes('Your sandbox may stop'), `${provider} ${work}`).toBe(told);
  }
});

it('goes on with what a teammate asked, who hears of no failure', async () => {
  const w = world();
  const [atlas, forge] = [w.add('Atlas'), w.add('Forge')];
  await begin(w, atlas);
  w.team.sendAsAgent(w.sessionOf(atlas), { to: ['Forge'], text: 'Weigh it', expectsReply: true });
  await w.pass(3);
  w.channelOf(forge).accepted();
  await w.pass();
  w.channelOf(atlas).finished();
  await w.pass();
  const next = restart(w, forge);
  await next.pass(3);
  expect(w.sent.filter((s) => s.text.includes('Weigh it'))).toHaveLength(2);
  expect(next.team.store.history(atlas).filter((d) => d.kind === 'result')).toEqual([]);
  w.channelOf(forge).accepted();
  w.channelOf(forge).wrote('Three pounds');
  w.channelOf(forge).finished();
  await next.pass(3);
  expect(next.team.store.history(atlas).find((d) => d.kind === 'result')!.body).toBe(
    'Three pounds',
  );
});

it('leaves what a restart cut off when it is old, uncertain or a run that comes again', async () => {
  const cases: [string, (w: ReturnType<typeof world>, id: number) => void, number?][] = [
    ['old', () => undefined, 25 * 60 * 60_000],
    ['uncertain', (w, id) => w.team.store.patchMessage(id, { status: 'starting' })],
    ['a run', (w, id) => w.team.store.patchMessage(id, { routine: 1 })],
  ];
  for (const [name, change, after] of cases) {
    const w = world();
    const atlas = w.add('Atlas');
    const { m } = await begin(w, atlas);
    change(w, m.id);
    const next = restart(w, atlas, after);
    await next.pass(3);
    expect(next.team.store.message(m.id), name).toMatchObject({
      status: 'interrupted',
      reason: 'ProjectBot restarted before the AI tool confirmed the result.',
    });
    expect(w.sent, name).toHaveLength(1);
  }
});

it('leaves a message alone that the owner stopped before the restart', async () => {
  const w = world();
  const atlas = w.add('Atlas');
  const { channel } = await begin(w, atlas);
  await w.team.stopTurn(atlas);
  channel.finished();
  await w.pass(2);
  const next = restart(w, atlas);
  await next.pass(3);
  expect(w.sent).toHaveLength(1);
});

it('remembers Stop if the app restarts before the provider confirms it', async () => {
  const w = world();
  const atlas = w.add('Atlas');
  const { m } = await begin(w, atlas);
  await w.team.stopTurn(atlas);
  const next = restart(w, atlas);
  await next.pass(4);
  expect(w.sent).toHaveLength(1);
  expect(next.team.store.message(m.id)).toMatchObject({
    status: 'interrupted',
    reason: 'You stopped it',
  });
});

it('recovers a provider cancellation once in place when a confirmed turn did no work', async () => {
  const w = world([on('codex')]);
  const id = w.add('Atlas');
  const { channel, m, status } = await begin(w, id);
  for (let attempt = 1; attempt <= 2; attempt++) {
    channel.open()!.interrupted = true;
    channel.finished();
    await w.pass();
    if (attempt === 1) expect(status().status).toBe('queued');
    w.clock.now += 3100;
    await w.pass(3);
    if (attempt === 1) channel.accepted();
  }
  expect(w.sent).toHaveLength(2);
  expect(w.team.history(id)).toHaveLength(1);
  expect(status()).toMatchObject({ id: m.id, status: 'interrupted' });
  expect(status().reason).not.toBe('You stopped it');
});

it.each(['tool', 'reply', 'stream', 'closed', 'approval'])(
  'keeps the result for review after a provider cancellation (%s)',
  async (action) => {
    const w = world([on('codex'), on('claude')]);
    const { channel, status } = await begin(w, w.add('Atlas'));
    if (action === 'tool') channel.used('command', true);
    if (action === 'reply') channel.wrote('Half done');
    if (action === 'stream') channel.live = 'Half done';
    if (action === 'approval')
      channel.ask({ id: 'q', kind: 'approval', title: 'Write', detail: 'a', questions: [] });
    channel.open()!.interrupted = true;
    if (action === 'closed') channel.close();
    else channel.finished();
    await w.pass(2);
    w.clock.now += 60_000;
    await w.pass(4);
    expect(w.sent).toHaveLength(1);
    expect(status().status).toBe('interrupted');
    expect(status().reason).not.toBe('You stopped it');
    if (action === 'reply' || action === 'stream') expect(status().answer).toBe('Half done');
  },
);

it('treats Escape in the terminal as Stop even before the first reply', async () => {
  const w = world([on('codex'), on('claude')]);
  const { channel, status } = await begin(w, w.add('Atlas'));
  channel.interrupt();
  channel.finished();
  await w.pass(4);
  expect(status()).toMatchObject({ status: 'interrupted', reason: 'You stopped it' });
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

it('forgets command choices when a bot or project disappears, including reused project ids', () => {
  const w = world();
  const db = w.team.store.db;
  const bot = w.team.store.thread(w.add('Atlas'))!.agent_id;
  const project = w.team.store.agent(bot)!.project_id;
  const other = project * 10;
  setCommandRule(db, 'ask');
  setCommandRule(db, 'allow', project);
  setCommandRule(db, 'allow', project, bot);
  setCommandRule(db, 'allow', other, bot);
  w.team.store.deleteAgent(bot);
  expect(commandRule(db, project, bot)).toBe('inherit');
  expect(commandRule(db, project)).toBe('allow');
  expect(deleteProject(db, project)).toBe(true);
  const replacement = insertProject(db, 'Other', 'C:/other');
  expect(replacement).toBe(project);
  expect(commandRule(db, replacement)).toBe('inherit');
  expect(commandsAllowed(db, replacement, bot)).toBe(false);
  expect(commandRule(db, other, bot)).toBe('allow');
});

it('bounds transport recovery even when more backups are available', async () => {
  const w = world([on('claude'), on('codex'), on('grok'), on('antigravity')]);
  const id = w.add('Atlas');
  const { status } = await begin(w, id);
  for (let attempt = 0; attempt < 3; attempt++) {
    const channel = w.channelOf(id);
    channel.accepted();
    channel.failed('', 'ECONNRESET');
    channel.finished();
    await w.pass(5);
  }
  expect(w.sent).toHaveLength(3);
  expect(status().status).toBe('failed');
});

it('ends a silent request after the backup also returns nothing', async () => {
  const w = world([on('claude'), on('codex')]);
  const atlas = w.add('Atlas');
  const { channel, status } = await begin(w, atlas);
  channel.finished();
  await w.pass(4);
  expect(w.sessions.get(w.sessionOf(atlas))!.providerId).toBe('codex');
  const backup = w.channelOf(atlas);
  backup.accepted();
  backup.finished();
  await w.pass(3);
  w.clock.now += 60_000;
  await w.pass(3);
  expect(w.sent).toHaveLength(2);
  expect(status().status).toBe('failed');
});

describe('command approval in chat', () => {
  it('resolves bot, project and global decisions at each command and lets a turn opt out', async () => {
    const w = world();
    const id = w.add('Atlas');
    const bot = w.team.store.thread(id)!.agent_id;
    const db = w.team.store.db;
    const project = w.team.store.agent(bot)!.project_id;
    const { channel } = await begin(w, id);
    setCommandRule(db, 'allow');
    channel.ask(ask, true);
    expect(channel.asks).toHaveLength(0);
    setCommandRule(db, 'ask', project);
    channel.ask(ask, true);
    expect(channel.asks).toHaveLength(1);
    channel.answer(ask.id, { allow: true });
    setCommandRule(db, 'allow', project, bot);
    channel.ask(ask, true);
    expect(channel.asks).toHaveLength(0);
    setCommandRule(db, 'inherit', project, bot);
    channel.ask(ask, true);
    expect(channel.asks).toHaveLength(1);
    channel.answer(ask.id, { allow: true });
    setCommandRule(db, 'inherit', project);
    channel.ask(ask, true);
    expect(channel.asks).toHaveLength(0);
    w.team.approveCommands(id, channel.commandApproval!, false);
    channel.ask(ask, true);
    expect(channel.asks).toHaveLength(1);
    w.team.approveCommands(id, channel.asks[0]!.commandChoice!, true);
    channel.ask(ask, true);
    expect(channel.asks).toHaveLength(0);
  });
  const ask = {
    id: 'same',
    kind: 'approval' as const,
    title: 'Run a command',
    detail: 'npm test',
    questions: [],
  };
  it('invalidates a stale yes after withdrawal, replacement or reconnect', async () => {
    const w = world();
    const id = w.add('Atlas');
    const other = w.add('Forge');
    const { channel } = await begin(w, id);
    const second = await begin(w, other);
    const shown = () => w.team.threadView(w.team.store.thread(id)!).asks[0]!;
    channel.ask(ask, true);
    second.channel.ask(ask, true);
    const old = shown();
    expect(() => w.team.answerAsk(other, old.id, { allow: true })).toThrow('no longer');
    channel.withdrawn(ask.id);
    channel.ask(ask, true);
    const next = shown();
    expect(next.id).not.toBe(old.id);
    expect(() => w.team.answerAsk(id, old.id, { allow: true })).toThrow('no longer');
    expect(() => w.team.approveCommands(id, old.commandChoice!, true, 'global')).toThrow(
      'no longer',
    );
    expect(commandRule(w.team.store.db)).toBe('ask');
    channel.ask(ask);
    expect(() => w.team.answerAsk(id, next.id, { allow: false })).toThrow('no longer');
    const replaced = shown();
    const fresh = w.connect(w.sessionOf(id));
    fresh.ask(ask);
    expect(() => w.team.answerAsk(id, replaced.id, { allow: true })).toThrow('no longer');
    expect(fresh.asks).toEqual([ask]);
    w.team.answerAsk(id, shown().id, { allow: true });
    expect(fresh.asks).toHaveLength(0);
  });

  it.each(['bot', 'project', 'global'] as const)(
    'saves a verified choice for %s and releases only matching commands',
    async (scope) => {
      const w = world();
      const id = w.add('Atlas');
      const other = w.add('Forge');
      const bot = w.team.store.thread(id)!.agent_id;
      const project = w.team.store.agent(bot)!.project_id;
      const { channel } = await begin(w, id);
      const second = await begin(w, other);
      channel.ask(ask, true);
      channel.ask({ ...ask, id: 'second' }, true);
      channel.ask({ ...ask, id: 'file', title: 'Write' });
      second.channel.ask(ask, true);
      const [shown] = w.team.threadView(w.team.store.thread(id)!).asks;
      expect(shown!.commandScopes).toEqual({
        project: 'Shop',
        options: ['bot', 'project', 'global'],
      });
      w.team.approveCommands(id, shown!.commandChoice!, true, scope);
      expect(channel.asks.map((a) => a.id)).toEqual(['file']);
      expect(second.channel.asks).toHaveLength(scope === 'bot' ? 1 : 0);
      const db = w.team.store.db;
      expect(commandRule(db)).toBe(scope === 'global' ? 'allow' : 'ask');
      expect(commandRule(db, project)).toBe(scope === 'project' ? 'allow' : 'inherit');
      expect(commandRule(db, project, bot)).toBe(scope === 'bot' ? 'allow' : 'inherit');
      w.team.saveCommandRule('ask', project, bot);
      expect(channel.commandApproval).toBeUndefined();
      channel.ask(ask, true);
      expect(channel.asks).toHaveLength(2);
    },
  );

  it('respects narrower rules, a paused turn and changed settings on a waiting card', async () => {
    const w = world();
    const id = w.add('Atlas');
    const bot = w.team.store.thread(id)!.agent_id;
    const project = w.team.store.agent(bot)!.project_id;
    const { channel } = await begin(w, id);
    channel.ask(ask, true);
    const shown = () => w.team.threadView(w.team.store.thread(id)!).asks[0]!;
    const token = shown().commandChoice!;
    w.team.saveCommandRule('ask', project);
    expect(shown().commandScopes?.options).toEqual(['bot', 'project']);
    expect(() => w.team.approveCommands(id, token, true, 'global')).toThrow('settings changed');
    expect(commandRule(w.team.store.db)).toBe('ask');
    w.team.saveCommandRule('ask', project, bot);
    w.team.saveCommandRule('allow', project);
    expect(shown().commandScopes?.options).toEqual(['bot']);
    w.team.saveCommandRule('inherit', project, bot);
    expect(channel.asks).toHaveLength(0);
    w.team.approveCommands(id, channel.commandApproval!, false);
    channel.ask(ask, true);
    w.team.saveCommandRule('allow');
    expect(channel.asks).toHaveLength(1);
    expect(channel.commandApproval).toBeUndefined();
    w.team.approveCommands(id, shown().commandChoice!, true);
    channel.ask(ask, true);
    expect(channel.asks).toHaveLength(0);
  });
  it('requires an open choice, supports revocation and expires at the end of the turn', async () => {
    const w = world();
    const id = w.add('Atlas');
    const { channel } = await begin(w, id);
    const view = () => w.team.threadView(w.team.store.thread(id)!);
    channel.ask(ask);
    expect(view().asks[0]?.commandChoice).toBeUndefined();
    expect(() => w.team.approveCommands(id, 'same', true)).toThrow(/no longer active/);
    channel.ask(ask, true);
    const token = view().asks[0]!.commandChoice!;
    expect(w.team.approveCommands(id, token, true).commandApproval).toBe(token);
    expect(view().asks).toEqual([]);
    expect(w.team.approveCommands(id, token, false).commandApproval).toBeUndefined();
    channel.ask(ask, true);
    expect(() => w.team.approveCommands(id, token, true)).toThrow(/no longer active/);
    const fresh = view().asks[0]!.commandChoice!;
    w.team.approveCommands(id, fresh, true);
    channel.wrote('Done');
    channel.finished();
    expect(view().commandApproval).toBeUndefined();
    await w.pass();
    await begin(w, id, 'One more');
    channel.ask(ask, true);
    expect(view().asks).toHaveLength(1);
    expect(() => w.team.approveCommands(id, fresh, true)).toThrow(/no longer active/);
  });

  it('never groups commands for a teammate or after rules change to read only', async () => {
    const w = world();
    const id = w.add('Atlas');
    const other = w.add('Forge');
    const { channel } = await begin(w, id);
    w.team.sendAsAgent(w.sessionOf(id), { to: ['Forge'], text: 'Check it', expectsReply: true });
    await w.pass(3);
    w.channelOf(other).ask(ask, true);
    expect(w.channelOf(other).asks[0]!.commandChoice).toBeUndefined();
    channel.ask(ask, true);
    w.team.approveCommands(id, channel.asks[0]!.commandChoice!, true);
    w.team.store.db
      .prepare('UPDATE team_agents SET rules_json = ? WHERE id = ?')
      .run(JSON.stringify({ ...DEFAULT_RULES, work: 'read' }), w.team.store.thread(id)!.agent_id);
    channel.ask(ask, true);
    expect(channel.asks).toEqual([ask]);
    expect(channel.commandApproval).toBeUndefined();
  });
});

it.each(['ECONNRESET', ''])('recovers once after a confirmed no-work result %s', async (error) => {
  const w = world();
  const id = w.add('Atlas');
  const { channel, status } = await begin(w, id);
  const finish = () => {
    if (error) channel.failed('', error);
    channel.finished();
  };
  finish();
  await w.pass(3);
  expect(status().status).toBe('queued');
  expect(w.sent).toHaveLength(1);
  w.clock.now += 3100;
  await w.pass(2);
  expect(w.sent).toHaveLength(2);
  channel.accepted();
  finish();
  await w.pass(3);
  expect(status().status).toBe('failed');
  expect(w.team.history(id)).toHaveLength(1);
});
it.each([
  ['start', 'ECONNRESET'],
  ['result', 'ECONNRESET'],
  ['result', 'Connection error'],
  ['start', 'Upstream request timeout'],
])('does not replay a command after its %s and a transport failure of %s', async (event, error) => {
  const w = world([on('claude'), on('codex')]);
  const id = w.add('Atlas');
  const { channel, status } = await begin(w, id);
  if (event === 'start') channel.used('command', true);
  else channel.toolOutcome('completed', 'done');
  channel.failed('', error);
  channel.finished();
  await w.pass(3);
  expect(status().status).toBe('failed');
  expect(w.sent).toHaveLength(1);
});

it('does not move a disconnected request to a backup without a final result', async () => {
  const w = world([on('claude'), on('codex')]);
  const { channel, status } = await begin(w, w.add('Atlas'));
  channel.failed('', 'Connection error');
  channel.close();
  await w.pass(4);
  expect(w.sent).toHaveLength(1);
  expect(status().status).toBe('failed');
});

it('does not keep replacing a missing session for the same request', async () => {
  const w = world([on('codex')]);
  const id = w.add('Atlas');
  const { status } = await begin(w, id);
  for (let attempt = 0; attempt < 2; attempt++) {
    const channel = w.channelOf(id);
    channel.lost = true;
    channel.failed('', 'Conversation missing');
    channel.finished();
    await w.pass(5);
  }
  expect(w.sent).toHaveLength(2);
  expect(status().status).toBe('failed');
});

it('does not open a replacement for a missing session after a tool result', async () => {
  const w = world([on('codex')]);
  const { channel, status } = await begin(w, w.add('Atlas'));
  channel.toolOutcome('completed', 'saved');
  channel.lost = true;
  channel.failed('', 'Conversation missing');
  channel.finished();
  await w.pass(5);
  expect(w.sent).toHaveLength(1);
  expect(status().status).toBe('failed');
});

it('refreshes active bot sessions when project or bot rules switch to full access', async () => {
  const w = world([on('antigravity')]);
  const atlas = w.add('Atlas');
  await begin(w, atlas);
  const session = w.sessionOf(atlas);
  const refreshed: Array<[number, string]> = [];
  (w.team as unknown as { sessions: SessionPort }).sessions.refreshPermissions = (id, work) => {
    refreshed.push([id, work]);
  };
  const agent = w.team.view(w.team.store.agent(w.team.store.thread(atlas)!.agent_id)!);
  w.team.setRules(agent.projectId, { ...DEFAULT_RULES, work: 'full' });
  expect(refreshed).toEqual([[session, 'full']]);
  refreshed.length = 0;
  w.team.updateAgent(agent.id, {
    name: agent.name,
    title: agent.title,
    instructions: agent.instructions,
    targets: agent.targets,
    switchAtPercent: agent.switchAtPercent,
    rules: { ...DEFAULT_RULES, work: 'edit' },
  });
  expect(refreshed).toEqual([[session, 'edit']]);
});

function allowSteering(channel: Channel, accept: (text: string) => boolean = () => true) {
  (
    channel as unknown as {
      protocol: {
        steer?: (
          wire: string,
          text: string,
          pictures: PictureFile[],
          done: (ok: boolean) => void,
        ) => void;
      };
    }
  ).protocol.steer = (_wire, text, _pictures, done) => {
    done(accept(text));
  };
}

it('delivers follow-ups together to a working backup even after the main model recovers', async () => {
  const primary = on('claude');
  const w = world([primary, on('antigravity')]);
  w.team.models.hold(primary, 'usage_limit', '2026-12-25T10:30:00Z');
  const atlas = w.add('Atlas');
  const { channel, m } = await begin(w, atlas);
  expect(w.sessions.get(w.sessionOf(atlas))!.providerId).toBe('antigravity');
  const turns: string[] = [];
  allowSteering(channel, (text) => {
    turns.push(text);
    return true;
  });
  w.team.models.clear(primary);
  const a = w.team.sendAsOwner(atlas, 'Check phones');
  const b = w.team.sendAsOwner(atlas, 'And tablets');
  await w.pass(2);
  expect(turns).toHaveLength(1);
  expect(turns[0]).toMatch(/Check phones[\s\S]+And tablets/);
  expect(w.team.store.followers(m.id).map((row) => row.id)).toEqual([a.id, b.id]);
  setGlobalDefaults(w.team.store.db, {
    bot: { targets: [on('grok'), on('antigravity')], switchAtPercent: null },
    applyToAll: true,
  });
  const changed = w.team.sendAsOwner(atlas, 'Use the new choice');
  await w.pass(2);
  expect(turns).toHaveLength(1);
  expect(w.team.store.message(changed.id)?.status).toBe('queued');
});

it('keeps approval open, cancels one waiting message and sends the rest in order', async () => {
  const w = world();
  const atlas = w.add('Atlas');
  const { channel } = await begin(w, atlas);
  const turns: string[] = [];
  allowSteering(channel, (text) => {
    turns.push(text);
    return true;
  });
  channel.ask({ id: 'approval', kind: 'approval', title: 'Write', detail: 'file', questions: [] });
  w.team.sendAsOwner(atlas, 'Keep one');
  const removed = w.team.sendAsOwner(atlas, 'Skip me');
  w.team.sendAsOwner(atlas, 'Keep two');
  await w.pass(2);
  expect(channel.asks).toHaveLength(1);
  expect(turns).toHaveLength(0);
  w.team.cancel(removed.id);
  channel.answer('approval', { allow: true });
  await w.pass(2);
  expect(turns).toHaveLength(1);
  expect(turns[0]).toMatch(/Keep one[\s\S]+Keep two/);
  expect(turns[0]).not.toContain('Skip me');
});

it('gives a provider without live follow-ups one turn for the waiting messages and pictures', async () => {
  const w = world([on('cline')]);
  const dir = mkdtempSync(path.join(os.tmpdir(), 'pb-follow-'));
  try {
    w.team.files = new MessageFiles(w.team.store.db, dir);
    const atlas = w.add('Atlas');
    const { channel } = await begin(w, atlas);
    const data = Buffer.alloc(33);
    Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(data);
    data.writeUInt32BE(9, 16);
    data.writeUInt32BE(9, 20);
    const send = (name: string) =>
      w.team.sendAsOwner(atlas, name, [
        { name: name + '.png', type: 'image/png', data: data.toString('base64') },
      ]);
    const one = send('First');
    const two = send('Second');
    const separate = w.team.sendAsOwner(atlas, 'With context', [], 'From another place');
    await w.pass(2);
    expect(w.sent).toHaveLength(1);
    channel.wrote('Ready');
    channel.finished();
    await w.pass(3);
    expect(w.sent).toHaveLength(2);
    expect(w.sent[1]!.files?.map((f) => f.path)).toEqual(
      [one, two].map((m) => path.join(dir, m.files![0]!.file)),
    );
    expect(w.sent[1]!.text).toMatch(/First[\s\S]+Second/);
    expect(w.sent[1]!.text).not.toContain('With context');
    channel.accepted();
    channel.wrote('Both done');
    channel.finished();
    await w.pass(3);
    expect(w.team.store.message(one.id)).toMatchObject({ status: 'completed', answer: null });
    expect(w.team.store.message(two.id)).toMatchObject({
      status: 'completed',
      answer: 'Both done',
    });
    expect(w.team.store.inFlight(atlas)?.id).toBe(separate.id);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('reserves a message in transit, lets other bots work and never repeats a lost delivery', async () => {
  const w = world();
  const atlas = w.add('Atlas');
  const forge = w.add('Forge');
  const { channel } = await begin(w, atlas);
  let confirm!: (ok: boolean) => void;
  (
    channel as unknown as {
      protocol: {
        steer: (wire: string, text: string, pictures: PictureFile[], done: typeof confirm) => void;
      };
    }
  ).protocol.steer = (_wire, _text, _pictures, done) => {
    confirm = done;
  };
  const next = w.team.sendAsOwner(atlas, 'Run this once');
  await w.pass();
  expect(w.team.store.message(next.id)?.status).toBe('starting');
  expect(() => w.team.cancel(next.id)).toThrow('waiting message');
  expect(() => w.team.moveToNewThread(next.id)).toThrow('waiting messages');
  await begin(w, forge);
  expect(w.sent).toHaveLength(2);
  channel.wrote('Done');
  channel.finished();
  confirm(true);
  await w.pass(4);
  expect(w.team.store.message(next.id)).toMatchObject({
    status: 'failed',
    reason: expect.stringContaining('did not confirm'),
  });
  expect(w.sent).toHaveLength(2);
});

it('never resumes a follow-up whose receipt was lost on restart', async () => {
  const w = world();
  const id = w.add('Atlas');
  const { m } = await begin(w, id);
  const follow = w.team.sendAsOwner(id, 'Do this once');
  w.team.store.patchMessage(follow.id, { status: 'starting', lead_id: m.id, sent_at: w.team.at() });
  w.clock.now += 2000;
  w.connect(w.sessionOf(id));
  const restarted = new TeamService(w.team.store.db, w.port, () => w.clock.now);
  await restarted.tick();
  expect(restarted.store.message(follow.id)).toMatchObject({
    status: 'failed',
    lead_id: null,
    resumed: 0,
  });
  expect(restarted.store.queue(id).map((r) => r.id)).toEqual([m.id]);
});

describe('Screen Use without a CLI turn', () => {
  function robot() {
    const w = world();
    const { team } = w;
    const thread = w.add('Atlas');
    const rules = { ...DEFAULT_RULES, desktop: 'on' as const };
    team.setRules(1, rules);
    const calls: string[] = [];
    const desktops = new BotDesktops({
      hands: {
        warm: async () => void calls.push('warm'),
        ask: async <T>(what: string) => {
          calls.push(what);
          return (what === 'startable' ? [] : true) as T;
        },
        stop: () => void calls.push('stop'),
        close: () => undefined,
      },
      turn: (id) => team.store.inFlight(id)?.id ?? null,
      rules: (id) => team.browserRules(id),
      resume: () => undefined,
      stop: () => {
        throw new Error('No CLI to stop');
      },
    });
    team.desktops = desktops;
    const sent = Promise.withResolvers<AbortSignal>();
    const reply = Promise.withResolvers<Response>();
    const realtime = new RealtimeService(
      team.store.db,
      { seal: async () => Buffer.from('sealed'), open: async () => 'test' },
      {
        fetchFn: async (_, init) => {
          sent.resolve(init!.signal!);
          return reply.promise;
        },
        stopScreenUse: () => desktops.stopDirect(),
      },
    );
    const icon = iconTeam(team, desktops, realtime);
    const run = () => {
      const abort = new AbortController();
      return icon.drive!(thread, 'Select the first item', {
        initial: '- [1] button "Add"',
        signal: abort.signal,
        stop: () => abort.abort(),
      });
    };
    return { w, team, thread, rules, desktops, realtime, icon, run, sent, reply, calls };
  }

  it.each([
    'chat Stop',
    'Esc twice',
    'a chat message',
    'read only',
    'turn off',
    'remove key',
    'replace key',
  ])('drops a late model action after %s', async (how) => {
    const { w, team, thread, rules, desktops, realtime, icon, run, sent, reply, calls } = robot();
    try {
      await realtime.configure({ enabled: true, apiKey: 'test' });
      icon.ready(thread);
      const pending = run();
      const signal = await sent.promise;
      expect(icon.thread(thread)?.thread.state).toBe('working');
      expect(w.sessions.size).toBe(0);
      expect(calls).toEqual(['startable', 'warm', 'watch']);
      if (how === 'chat Stop') await team.stopTurn(thread);
      if (how === 'Esc twice') desktops.stopPressed();
      if (how === 'a chat message') team.sendAsOwner(thread, 'Start a different task');
      if (how === 'read only') team.setRules(1, { ...rules, work: 'read' });
      if (how === 'turn off') await realtime.configure({ enabled: false });
      if (how === 'remove key') realtime.remove();
      if (how === 'replace key') await realtime.configure({ apiKey: 'new test' });
      expect(signal.aborted).toBe(true);
      expect(icon.front()).toBeNull();
      expect(icon.thread(thread)?.thread.state).not.toBe('working');
      const text = JSON.stringify({ action: 'press', n: 1, finish: true });
      reply.resolve(Response.json({ candidates: [{ content: { parts: [{ text }] } }] }));
      expect(await pending).toMatchObject({ kind: 'stopped', acted: false });
      expect(calls).toEqual(['startable', 'warm', 'watch']);
      expect(w.sent).toEqual([]);
      if (how === 'read only') {
        expect(icon.bots()[0]?.rules.desktop).toBe('off');
        expect(await desktops.glance(thread)).toBeNull();
        expect(await run()).toBeNull();
      }
    } finally {
      desktops.close();
    }
  });

  it('leaves the CLI asleep until a project request needs it, then respects its queue and turn', async () => {
    const { w, thread, desktops, realtime, icon, run, sent, reply } = robot();
    try {
      await realtime.configure({ enabled: true, apiKey: 'test' });
      icon.ready(thread);
      const pending = run();
      await sent.promise;
      reply.resolve(
        Response.json({ candidates: [{ content: { parts: [{ text: '{"handoff":true}' }] } }] }),
      );
      expect(await pending).toMatchObject({ kind: 'handoff', acted: false });
      expect(w.sessions.size).toBe(0);
      icon.send(thread, 'Fix the tests', 'At the robot', false);
      expect(await run()).toBeNull();
      await w.pass(3);
      expect(w.sent).toHaveLength(1);
      expect(w.sent[0]?.text).toContain('Fix the tests');
      expect(await run()).toBeNull();
      expect(desktops.driving(thread)).toBe(false);
    } finally {
      desktops.close();
    }
  });
});

it('keeps a browser or desktop permission card when a follow-up arrives during work', async () => {
  const w = world();
  const id = w.add('Atlas');
  const { channel } = await begin(w, id);
  allowSteering(channel);
  let browser = true;
  let desktop = true;
  w.team.browsers = {
    state: () => (browser ? { asked: 'Approve this website' } : null),
    dropAsk: () => {
      browser = false;
    },
  } as unknown as TeamService['browsers'];
  w.team.desktops = {
    state: () => (desktop ? { asked: { id: 'screen' } } : null),
    driving: () => false,
    ownerWrote: () => {
      desktop = false;
    },
  } as unknown as TeamService['desktops'];
  const next = w.team.sendAsOwner(id, 'Also consider this');
  await w.pass(2);
  expect([browser, desktop]).toEqual([true, true]);
  expect(w.team.store.message(next.id)?.status).toBe('queued');
  browser = false;
  await w.pass();
  expect(w.team.store.message(next.id)?.status).toBe('queued');
  desktop = false;
  await w.pass();
  expect(w.team.store.message(next.id)?.status).toBe('running');
});

it('offers one retry for a stopped turn and queues its messages in order exactly once', async () => {
  const w = world([on('codex')]);
  const atlas = w.add('Atlas');
  const { m, channel } = await begin(w, atlas, 'First');
  allowSteering(channel);
  const second = w.team.sendAsOwner(atlas, 'Second');
  const third = w.team.sendAsOwner(atlas, 'Third');
  await w.pass(3);
  channel.wrote('I saved the first file');
  await w.team.stopTurn(atlas);
  channel.finished();
  await w.pass(2);
  const group = { lastId: third.id, count: 3 };
  const messages = w.team.history(atlas);
  expect(messages.map((d) => d.retryGroup)).toEqual([group, group, group]);
  expect(messages[2]!.answer).toBe('I saved the first file');
  expect(() => w.team.retry(second.id, 3)).toThrow();
  expect(() => w.team.retry(third.id, 2)).toThrow();
  expect(w.team.store.queue(atlas)).toHaveLength(0);
  // A failure on the final insert must leave even the first message unclaimed.
  const db = w.team.store.db;
  db.exec(`CREATE TRIGGER reject_last BEFORE INSERT ON team_messages WHEN NEW.body = 'Third'
    BEGIN SELECT RAISE(ABORT, 'No room'); END`);
  expect(() => w.team.retry(third.id, 3)).toThrow('No room');
  expect(w.team.store.queue(atlas)).toHaveLength(0);
  expect(w.team.store.message(m.id)!.again_id).toBeNull();
  db.exec('DROP TRIGGER reject_last');
  w.team.retry(third.id, 3);
  expect(() => w.team.retry(third.id, 3)).toThrow();
  expect(w.team.store.queue(atlas).map((q) => q.body)).toEqual(['First', 'Second', 'Third']);
  for (const original of [m, second, third]) {
    const row = w.team.store.message(original.id)!;
    expect(w.team.store.message(row.again_id!)!.body).toBe(original.body);
  }
  expect(w.team.history(atlas).every((d) => !d.retryGroup)).toBe(true);
});

it('does not replay a partially retried group or an independent interruption', async () => {
  const w = world();
  const atlas = w.add('Atlas');
  const { m, channel } = await begin(w, atlas);
  allowSteering(channel);
  const followUp = w.team.sendAsOwner(atlas, 'Second');
  await w.pass(2);
  await w.team.stopTurn(atlas);
  channel.finished();
  await w.pass(2);
  const other = await begin(w, atlas, 'Unrelated');
  await w.team.stopTurn(atlas);
  other.channel.finished();
  await w.pass();
  expect(other.status().retryGroup).toBeUndefined();
  expect(() => w.team.retry(other.m.id, 3)).toThrow();
  w.team.retry(m.id);
  expect(() => w.team.retry(followUp.id, 2)).toThrow();
  expect(w.team.store.queue(atlas)).toHaveLength(1);
  expect(w.team.history(atlas).every((d) => !d.retryGroup)).toBe(true);
});

it.each(['empty', 'cancelled', 'temporary'])(
  'recovers a confirmed %s turn with its follow-ups in place',
  async (result) => {
    const w = world();
    const atlas = w.add('Atlas');
    const { m, channel } = await begin(w, atlas);
    allowSteering(channel);
    const followUp = w.team.sendAsOwner(atlas, 'Second');
    await w.pass(2);
    if (result === 'cancelled') channel.open()!.interrupted = true;
    if (result === 'temporary') channel.failed('', 'ECONNRESET');
    channel.finished();
    await w.pass(2);
    expect(w.team.store.queue(atlas).map((q) => [q.id, q.recovery_attempts])).toEqual([
      [m.id, 1],
      [followUp.id, 1],
    ]);
    w.clock.now += 3100;
    await w.pass(2);
    channel.accepted();
    await w.pass(2);
    channel.wrote('Both done');
    channel.finished();
    await w.pass(2);
    expect(w.team.history(atlas).map((d) => d.status)).toEqual(['completed', 'completed']);
    expect(w.team.store.message(followUp.id)!.answer).toBe('Both done');
  },
);

it('keeps every completed reply in order across follow-ups, reload and a repeated final answer', async () => {
  const w = world([on('codex')]);
  const atlas = w.add('Atlas');
  const { m, channel } = await begin(w, atlas, 'First');
  const history = () => w.team.history(atlas);
  const prompts: string[] = [];
  allowSteering(channel, (text) => !!prompts.push(text));
  channel.live = 'Checking.';
  channel.wrote(channel.live);
  channel.used('Read a file');
  channel.wrote('First result');
  const next = w.team.sendAsOwner(atlas, 'Another detail');
  expect(history()[0]?.replies?.map((r) => r.text)).toEqual(['Checking.', 'First result']);
  await w.pass(2);
  expect(prompts[0]).toContain('more context');
  expect(prompts[0]).toContain('Another detail');
  channel.live = 'Still';
  expect(history()[1]?.writing).toBe('Still');
  expect(w.team.threadView(w.team.store.thread(atlas)!).liveFor).toBe(next.id);
  channel.wrote('Still checking');
  await w.pass();
  const middle = new TeamService(w.team.store.db, w.port, () => w.clock.now);
  expect(middle.history(atlas).flatMap((d) => d.replies?.map((r) => r.text) ?? [])).toEqual([
    'Checking.',
    'First result',
    'Still checking',
  ]);
  const a = w.team.sendAsOwner(atlas, 'One more');
  const b = w.team.sendAsOwner(atlas, 'Last');
  await w.pass(2);
  expect(prompts[1]).toMatch(/One more[\s\S]+Last/);
  channel.wrote('Still checking');
  channel.finished();
  // The provider ended it between two history polls.
  expect(history().at(-1)?.replies?.at(-1)?.text).toBe('Still checking');
  await w.pass(2);
  const final = history();
  expect(final.map((d) => [d.id, d.status, d.answer])).toEqual([
    [m.id, 'completed', 'First result'],
    [next.id, 'completed', 'Still checking'],
    [a.id, 'completed', null],
    [b.id, 'completed', 'Still checking'],
  ]);
  expect(final.flatMap((d) => d.replies?.map((r) => r.text) ?? [])).toEqual(['Checking.']);
  expect(w.team.save('threads', atlas).text).toMatch(
    /Checking\.[\s\S]+First result[\s\S]+Another detail[\s\S]+Still checking[\s\S]+Last[\s\S]+Still checking/,
  );
  expect(prompts).toHaveLength(2);
  expect(w.sent).toHaveLength(1);
  const copy = w.team.branch(b.id);
  expect(w.team.store.thread(copy.id)?.handoff).toMatch(/Checking\.[\s\S]+First result/);
  expect(w.team.history(copy.id)[0]?.replies).toEqual(final[0]?.replies);
});

it('keeps earlier replies and their IDs through a burst, a long turn and a follow-up', async () => {
  const w = world();
  const thread = w.add('Atlas');
  const { m, channel } = await begin(w, thread);
  allowSteering(channel);
  channel.wrote('First result');
  const first = w.team.history(thread)[0]!.replies![0]!;
  const ref = { messageId: m.id, part: first.id };
  w.team.react(thread, ref, 'thanks');
  const burst = Array.from({ length: 45 }, (_, i) => `Result ${i}`);
  for (const text of burst) channel.wrote(text);
  const before = w.team.history(thread)[0]!.replies!;
  expect(before.map((r) => r.text)).toEqual([first.text, ...burst]);
  await w.pass();
  expect(w.team.history(thread)[0]!.replies).toEqual(before);
  const long = Array.from({ length: 6 }, (_, i) => `Report ${i} ${'word '.repeat(1200)}.`);
  for (const text of long) {
    channel.wrote(text);
    await w.pass();
  }
  await w.team.sendInChat(thread, 'Check again', [], false, undefined, ref);
  await w.pass(2);
  channel.wrote('Confirmed');
  channel.finished();
  await w.pass(2);
  const restored = new TeamService(w.team.store.db, w.port);
  const [original, next] = restored.history(thread);
  expect(original?.replies?.slice(0, before.length)).toEqual(before);
  expect(original?.replies?.slice(before.length).map((r) => r.text)).toEqual(long.slice(0, -1));
  expect(original?.answer).toBe(long.at(-1));
  expect(original?.reactions).toEqual({ [first.id]: 'thanks' });
  expect(next).toMatchObject({ answer: 'Confirmed', quote: { ...ref, text: first.text } });
  expect(w.sent).toHaveLength(1);
});

it('keeps a large public message through a follow-up and masks it before shortening it', async () => {
  const w = world();
  const thread = w.add('Atlas');
  const { channel } = await begin(w, thread);
  allowSteering(channel);
  channel.setSecrets(['test-vault-secret']);
  channel.wrote('word '.repeat(4100) + 'First test-vault-secret.');
  w.team.sendAsOwner(thread, 'Next');
  await w.pass(2);
  channel.wrote('word '.repeat(4100) + 'Second test-vault-secret.');
  channel.finished();
  await w.pass();
  const [first, second] = w.team.history(thread);
  expect(first?.answer).toMatch(/First \[masked\]\.$/);
  expect(second?.answer).toMatch(/Second \[masked\]\.$/);
  expect(w.team.save('threads', thread).text).not.toContain('test-vault-secret');
});

it('waits for masking keys before saving a fast final reply, without blocking other bots', async () => {
  const w = world();
  const thread = w.add('Atlas');
  const { channel, status } = await begin(w, thread);
  const { promise, resolve } = Promise.withResolvers<string[]>();
  channel.awaitSecrets(promise);
  const completed: string[] = [];
  w.team.onTurnCompleted = (_, __, answer) => completed.push(answer);
  channel.wrote('First test-vault-secret.');
  channel.wrote('Second test-vault-secret.');
  channel.finished();
  const other = w.add('Iris');
  w.team.sendAsOwner(other, 'Other work');
  await w.pass(3);
  expect(w.sent).toHaveLength(2);
  expect(status()).toMatchObject({ status: 'running', answer: null });
  expect(completed).toEqual([]);
  resolve(['test-vault-secret']);
  await w.pass(2);
  expect(status()).toMatchObject({
    replies: [{ text: 'First [masked].' }],
    answer: 'Second [masked].',
  });
  expect(completed).toEqual(['Second [masked].']);
});

it('never saves an unmasked final reply if the keys cannot be read', async () => {
  const w = world();
  const thread = w.add('Atlas');
  const { channel, status } = await begin(w, thread);
  channel.awaitSecrets(Promise.reject(new Error('Unavailable')));
  channel.wrote('Checked test-vault-secret.');
  channel.finished();
  await w.pass(2);
  expect(status()).toMatchObject({ status: 'failed', answer: null });
  expect(w.team.save('threads', thread).text).not.toContain('test-vault-secret');
  expect(w.sent).toHaveLength(1);
});

it('keeps a reaction and a quoted follow-up on the public reply that becomes an answer', async () => {
  const w = world();
  const thread = w.add('Atlas');
  const { m, channel } = await begin(w, thread);
  const prompts: string[] = [];
  allowSteering(channel, (text) => !!prompts.push(text));
  channel.setSecrets(['test-vault-secret']);
  channel.wrote('Checked test-vault-secret.');
  const first = w.team.history(thread)[0]!.replies![0]!;
  const ref = { messageId: m.id, part: first.id };
  w.team.react(thread, ref, 'thanks');
  expect(w.sent).toHaveLength(1);
  await w.team.sendInChat(thread, 'Check again', [], false, undefined, ref);
  await w.pass(2);
  expect(prompts).toHaveLength(1);
  expect(prompts[0]).toMatch(/Quoted for context only.*Checked \[masked\]\.[\s\S]*Check again/);
  expect(prompts[0]).not.toMatch(/test-vault-secret|thanks/);
  channel.wrote('Confirmed');
  channel.finished();
  await w.pass(2);
  const restored = new TeamService(w.team.store.db, w.port);
  expect(restored.history(thread)).toMatchObject([
    { answer: 'Checked [masked].', answerId: first.id, reactions: { [first.id]: 'thanks' } },
    { answer: 'Confirmed', quote: { ...ref, text: 'Checked [masked].' } },
  ]);
  restored.react(thread, { messageId: m.id, part: 'answer' }, null);
  expect(restored.history(thread)[0]!.reactions).toBeUndefined();
});

it('keeps the masked version when a public message becomes an answer', async () => {
  const w = world();
  const thread = w.add('Atlas');
  const { channel } = await begin(w, thread);
  channel.setSecrets(['test-vault-secret']);
  channel.wrote('Checked test-vault-secret.');
  await w.pass();
  channel.finished();
  await w.pass();
  expect(w.team.history(thread)[0]?.answer).toBe('Checked [masked].');
  expect(w.team.save('threads', thread).text).not.toContain('test-vault-secret');
});

it('keeps a stream that started before a follow-up on its original message', async () => {
  const w = world();
  const thread = w.add('Atlas');
  const { channel } = await begin(w, thread);
  allowSteering(channel);
  channel.live = 'First';
  w.team.sendAsOwner(thread, 'Next');
  await w.pass(2);
  channel.live += ' answer';
  expect(w.team.history(thread).map((m) => m.writing)).toEqual(['First answer', undefined]);
  channel.wrote(channel.live);
  channel.wrote('Second answer');
  channel.finished();
  await w.pass(2);
  expect(w.team.history(thread).map((m) => m.answer)).toEqual(['First answer', 'Second answer']);
});

it('keeps the previous response when a steered turn stops before it can respond again', async () => {
  const w = world();
  const thread = w.add('Atlas');
  const { channel } = await begin(w, thread);
  allowSteering(channel);
  channel.wrote('First answer');
  w.team.sendAsOwner(thread, 'Next');
  await w.pass(2);
  await w.team.stopTurn(thread);
  channel.finished();
  await w.pass(2);
  expect(w.team.history(thread).map((m) => [m.status, m.answer])).toEqual([
    ['interrupted', 'First answer'],
    ['interrupted', null],
  ]);
});

it('masks saved updates and keeps them on the original delivery after failure, including a partial Stop', async () => {
  const w = world();
  const thread = w.add('Atlas');
  const { channel, m } = await begin(w, thread);
  channel.setSecrets(null);
  channel.wrote('I checked vault-secret-99.');
  channel.live = 'Testing vault-secret-99.';
  await w.pass();
  expect(w.team.history(thread)[0]?.replies).toBeUndefined();
  expect(w.team.history(thread)[0]?.writing).toBeUndefined();
  channel.setSecrets(['vault-secret-99']);
  expect(w.team.history(thread)[0]?.writing).toBe('Testing [masked].');
  await w.pass();
  expect(w.team.store.message(m.id)?.replies_json).not.toContain('vault-secret-99');
  await w.team.stopTurn(thread);
  channel.finished();
  await w.pass();
  expect(w.team.history(thread)[0]).toMatchObject({
    status: 'interrupted',
    answer: 'Testing [masked].',
    replies: [{ text: 'I checked [masked].' }],
  });
});

it('keeps public messages when a follow-up is refused, without turning the last one into two answers', async () => {
  const w = world();
  const thread = w.add('Atlas');
  const { channel } = await begin(w, thread);
  allowSteering(channel, () => false);
  channel.wrote('I started.');
  w.team.sendAsOwner(thread, 'Later');
  await w.pass(2);
  channel.wrote('Here is my work');
  channel.failed('', 'Connection lost');
  channel.finished();
  await w.pass();
  const rows = w.team.history(thread);
  expect(rows[0]?.replies?.map((r) => r.text)).toContain('I started.');
  expect(rows[0]?.status).toBe('failed');
  expect(rows[1]?.status).toBe('queued');
  expect(w.team.save('threads', thread).text.match(/Here is my work/g)).toHaveLength(1);
});

it('steers owner follow-ups live into an active turn and attaches the final reply to the newest message', async () => {
  const w = world([on('codex')]);
  const atlas = w.add('Atlas');
  const { m: first, channel } = await begin(w, atlas);
  const steered: string[] = [];
  let accept = true;
  allowSteering(channel, (text) => {
    steered.push(text);
    return accept;
  });

  const followUp = w.team.sendAsOwner(atlas, 'Also make it blue');
  await w.pass(2);
  expect(steered).toHaveLength(1);
  expect(steered[0]).toContain('Also make it blue');
  const steeredDelivery = w.team.delivery(w.team.store.message(followUp.id)!);
  expect(steeredDelivery.status).toBe('running');
  expect(steeredDelivery.behind).toBeUndefined();

  channel.wrote('Updated and made it blue.');
  channel.finished();
  await w.pass(2);
  const doneFirst = w.team.store.message(first.id)!;
  const doneFollowUp = w.team.store.message(followUp.id)!;
  expect(doneFirst).toMatchObject({ status: 'completed', answer: null });
  expect(doneFollowUp).toMatchObject({ status: 'completed', answer: 'Updated and made it blue.' });

  // When a steer attempt is rejected (turn just ended), the message stays queued and starts next.
  accept = false;
  const second = w.team.sendAsOwner(atlas, 'Next task');
  await w.pass(2);
  channel.accepted();
  await w.pass();
  const third = w.team.sendAsOwner(atlas, 'Follow-up after race');
  await w.pass(2);
  expect(w.team.store.message(third.id)!.status).toBe('queued');
  expect(w.team.delivery(w.team.store.message(third.id)!)).toMatchObject({
    status: 'queued',
    reason: null,
    behind: true,
  });
  channel.wrote('Done second.');
  channel.finished();
  await w.pass(3);
  expect(w.team.store.message(second.id)!.status).toBe('completed');
  expect(w.sent.at(-1)!.text).toContain('Follow-up after race');
});

it('keeps separate public replies on direct bot-to-bot result turns instead of overwriting them', async () => {
  const w = world([on('codex')]);
  const atlas = w.add('Atlas');
  const iris = w.add('Iris');
  // Put Atlas on a running session first.
  const { m: first, channel } = await begin(w, atlas);
  channel.wrote('Asked Iris.');
  channel.finished();
  await w.pass(3);
  expect(w.team.store.message(first.id)!.status).toBe('completed');

  // A teammate result arrives in Atlas's direct thread.
  const result = w.team.store.insertMessage(
    {
      kind: 'result',
      from_thread: iris,
      from_name: 'Iris',
      to_thread: atlas,
      body: 'Audit complete for all 41 games.',
    },
    '2026-12-31T05:00:00.000Z',
  );
  await w.pass(3);

  // Atlas writes two progress replies during the result turn, then finishes.
  channel.wrote('Checking citations across all 41 games.');
  await w.pass(1);
  channel.wrote('All 41 games now have a cited finding.');
  await w.pass(1);

  const live = w.team.history(atlas).find((m) => m.id === result.id)!;
  expect(live.replies?.map((r) => r.text)).toEqual([
    'Checking citations across all 41 games.',
    'All 41 games now have a cited finding.',
  ]);
  expect(w.team.threadView(w.team.store.thread(atlas)!).liveFor).toBe(result.id);

  channel.finished();
  await w.pass(3);

  const saved = w.team.history(atlas).find((m) => m.id === result.id)!;
  expect(saved.status).toBe('completed');
  expect(saved.replies?.map((r) => r.text)).toEqual(['Checking citations across all 41 games.']);
  expect(saved.answer).toBe('All 41 games now have a cited finding.');
});
