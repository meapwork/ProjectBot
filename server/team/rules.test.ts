import { describe, afterEach, expect, it } from 'vitest';
import { type BotRules, DEFAULT_RULES } from '../../shared/team.js';
import type { AgentSession } from '../../shared/types.js';
import { openDb } from '../db.js';
import { insertProject } from '../store.js';
import { FROM_OUTSIDE } from './outside.js';
import { migrateTeam } from './schema.js';
import { type SessionPort, TeamService } from './service.js';

const databases: ReturnType<typeof openDb>[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});

/** Atlas, Forge and Iris in one project, each with a session, on CLIs that only take messages. */
function world(project: Partial<BotRules> = {}) {
  const db = openDb(':memory:');
  databases.push(db);
  migrateTeam(db);
  const projectId = insertProject(db, 'Shop', 'C:/shop');
  const typed: string[] = [];
  const sessions = new Map<number, AgentSession>();
  const port: SessionPort = {
    get: (id) => sessions.get(id) ?? null,
    create: async () => {
      throw new Error('not used');
    },
    type: (_id, text) => void typed.push(text),
    transcript: async () => [],
    resumeOn: async () => undefined,
    stop: async () => undefined,
    context: async () => null,
    logins: () => [null],
    usage: () => null,
    recentInput: () => false,
  };
  const team = new TeamService(db, port);
  team.setRules(projectId, { ...DEFAULT_RULES, ...project });
  const target = { providerId: 'claude', model: null, reasoningEffort: null, accountId: null };
  const input = (name: string, rules: Partial<BotRules> | null = null) => ({
    name,
    title: '',
    instructions: '',
    targets: [target],
    switchAtPercent: null,
    rules: rules && { ...DEFAULT_RULES, ...rules },
  });
  const bots = Object.fromEntries(
    ['Atlas', 'Forge', 'Iris'].map((name) => {
      const agent = team.createAgent(projectId, input(name));
      const session = Number(
        db
          .prepare(
            `INSERT INTO agent_sessions (project_id, name, command_json, cwd, created_at, started_at, log_path)
             VALUES (?, ?, '{}', '', '', '', '')`,
          )
          .run(projectId, name).lastInsertRowid,
      );
      sessions.set(session, {
        id: session,
        projectId,
        providerId: 'claude',
        status: 'running',
        desiredState: 'running',
        tailState: 'idle',
        queuedInputBytes: 0,
      } as AgentSession);
      const thread = team.adoptSession(agent.id, session).id;
      return [name, { id: agent.id, session, thread }];
    }),
  ) as Record<string, { id: number; session: number; thread: number }>;
  const [atlas, forge, iris] = [bots.Atlas!, bots.Forge!, bots.Iris!];
  const own = (bot: { id: number }, name: string, rules: Partial<BotRules> | null) =>
    team.updateAgent(bot.id, input(name, rules));
  const send = (from: { session: number }, to: string, text = 'Price?') =>
    team.sendAsAgent(from.session, { to: [to], text, expectsReply: true });
  const names = (bot: { session: number }) =>
    team.rosterAsAgent(bot.session).agents.map((a) => a.name);
  return { team, projectId, atlas, forge, iris, own, send, names, typed };
}

it('lets everyone ask everyone, with the message alone, until the owner says otherwise', async () => {
  const w = world();
  w.team.sendAsOwner(w.atlas.thread, 'The secret word is heron');
  const { sent } = w.send(w.atlas, 'Forge');
  expect(w.names(w.atlas)).toEqual(['Atlas', 'Forge', 'Iris']);
  expect(w.team.history(w.forge.thread)[0]).toMatchObject({
    id: sent[0]!.messageId,
    held: false,
    context: null,
  });
  expect(() => w.team.readAsAgent(w.atlas.session, 'Forge')).toThrow('not allowed you to read');
});

it('keeps a bot to the ones it may talk to, and still lets it answer', async () => {
  const w = world();
  w.own(w.atlas, 'Atlas', { talksTo: [w.forge.id], mayRead: true });
  expect(w.names(w.atlas)).toEqual(['Atlas', 'Forge']);
  expect(() => w.send(w.atlas, 'Iris')).toThrow('has not connected you with Iris');
  expect(() => w.team.readAsAgent(w.atlas.session, 'Iris')).toThrow('has not connected you');
  // Iris follows the project and may ask Atlas, who may answer.
  const { sent } = w.send(w.iris, 'Atlas');
  await w.team.tick();
  expect(w.typed.at(-1)).toContain('Your teammates: Forge.');
  w.team.replyAsAgent(w.atlas.session, sent[0]!.messageId, '19 USD');
  expect(w.team.history(w.iris.thread).at(-1)).toMatchObject({ kind: 'result', body: '19 USD' });
});

it('gives a bot that may talk to nobody no advice on talking', async () => {
  const w = world({ talksTo: [] });
  w.team.sendAsOwner(w.atlas.thread, 'Hello');
  await w.team.tick();
  expect(w.typed.at(-1)).toContain('About you');
  expect(w.typed.at(-1)).not.toContain('send_message');
  expect(() => w.send(w.atlas, 'Forge')).toThrow('has not connected you');
});

it('sends the recent chat along as background, without what still waits for the owner', async () => {
  const w = world({ context: 'recent' });
  w.team.sendAsOwner(w.atlas.thread, 'The secret word is heron');
  w.send(w.atlas, 'Forge');
  const context = w.team.history(w.forge.thread)[0]!.context!;
  expect(context).toBe('Owner: The secret word is heron');
  await w.team.tick();
  const text = w.typed.find((t) => t.includes('Price?'))!;
  expect(text).toMatch(/Price\?[\s\S]*for background[\s\S]*heron[\s\S]*End of background/);
});

it('reads a conversation when allowed', () => {
  const w = world({ mayRead: true });
  w.team.sendAsOwner(w.forge.thread, 'The secret word is heron');
  expect(w.team.readAsAgent(w.atlas.session, 'Forge')).toMatchObject({
    conversation: 'Forge',
    text: 'Owner: The secret word is heron',
  });
});

it('holds a message until the owner allows it, and says when it was refused', async () => {
  const w = world({ confirm: true });
  const first = w.send(w.atlas, 'Forge');
  expect(first.note).toContain('The owner has to allow');
  await w.team.tick();
  expect(w.typed).toEqual([]);
  const state = () => w.team.threadView(w.team.store.thread(w.atlas.thread)!).state;
  expect(state()).toBe('needs-you');
  expect(w.team.checkAsAgent(w.forge.session).waitingForYou).toEqual([]);
  w.team.release(first.sent[0]!.messageId, true);
  await w.team.tick();
  expect(w.typed.at(-1)).toContain('Price?');
  expect(state()).toBe('waiting');
  expect(() => w.team.release(first.sent[0]!.messageId, true)).toThrow('does not wait');

  const second = w.send(w.atlas, 'Iris', 'And you?');
  w.team.release(second.sent[0]!.messageId, false);
  expect(w.team.history(w.iris.thread)[0]).toMatchObject({ status: 'cancelled', held: false });
  expect(w.team.history(w.atlas.thread).at(-1)!.body).toContain('did not allow');
});

it('holds each bot to its own limit an hour', () => {
  const w = world();
  w.own(w.atlas, 'Atlas', { perHour: 2 });
  w.send(w.atlas, 'Forge', 'One');
  w.send(w.atlas, 'Forge', 'Two');
  expect(() => w.send(w.atlas, 'Forge', 'Three')).toThrow('2 messages an hour');
  for (const n of ['One', 'Two', 'Three']) w.send(w.iris, 'Forge', n);
});

describe('looking up what was said', () => {
  const ended = (w: ReturnType<typeof world>) =>
    w.team.store.db.exec(
      "UPDATE team_messages SET status = 'completed', started_at = created_at, ended_at = created_at",
    );

  it('finds attached names only within the chats it can read', async () => {
    const w = world();
    w.team.sendAsOwner(w.forge.thread, 'Review the plans');
    const id = w.team.history(w.forge.thread)[0]!.id;
    w.team.store.db.prepare('UPDATE team_messages SET pictures_json = ? WHERE id = ?').run(
      JSON.stringify([
        { name: 'cover.png', file: 'key-one', bytes: 99 },
        { name: 'West 50%.pdf', file: 'key-two', bytes: 234 },
      ]),
      id,
    );
    ended(w);
    expect(await w.team.search('plans 50%.pdf')).toMatchObject([{ message: id }]);
    expect(await w.team.search('key-two')).toEqual([]);
    expect(await w.team.search('50x.pdf')).toEqual([]);
    expect((await w.team.findAsAgent(w.atlas.session, 'pdf')).found).toEqual([]);
    w.own(w.atlas, 'Atlas', { mayRead: true });
    expect((await w.team.findAsAgent(w.atlas.session, 'plans pdf')).found).toMatchObject([
      { messageId: id, text: 'Review the plans cover.png West 50%.pdf' },
    ]);
    expect(w.team.aroundAsAgent(w.atlas.session, id).text).toContain('West 50%.pdf');
  });

  it('finds it in its own chats, and in those of others only when the owner allows it', async () => {
    const w = world();
    w.team.sendAsOwner(w.atlas.thread, 'The secret word is heron');
    w.team.sendAsOwner(w.forge.thread, 'The door code is under the heron');
    // The one it is working on now is not an answer to itself.
    expect((await w.team.findAsAgent(w.atlas.session, 'heron')).found).toEqual([]);
    ended(w);
    const mine = await w.team.findAsAgent(w.atlas.session, 'HERON word');
    expect(mine.found).toMatchObject([{ who: 'the owner', conversation: 'Atlas' }]);
    expect((await w.team.findAsAgent(w.atlas.session, 'door')).found).toEqual([]);
    const other = w.team.history(w.forge.thread)[0]!.id;
    expect(() => w.team.aroundAsAgent(w.atlas.session, other)).toThrow('no message');
    w.own(w.atlas, 'Atlas', { mayRead: true });
    expect((await w.team.findAsAgent(w.atlas.session, 'door')).found).toHaveLength(1);
    expect(w.team.aroundAsAgent(w.atlas.session, other).text).toContain('door code');
    // Not those of a bot it may not talk to.
    w.own(w.atlas, 'Atlas', { mayRead: true, talksTo: [w.iris.id] });
    expect((await w.team.findAsAgent(w.atlas.session, 'door')).found).toEqual([]);
  });

  it('looks for the letters as they are, and shows a long message in full only when asked', async () => {
    const w = world();
    const long = `${'before '.repeat(200)}100% sure ${'after '.repeat(200)}`;
    w.team.sendAsOwner(w.atlas.thread, long);
    w.team.sendAsOwner(w.atlas.thread, `1000 mugs ${'x'.repeat(11_000)}`);
    ended(w);
    const { found } = await w.team.findAsAgent(w.atlas.session, '100%');
    expect(found).toHaveLength(1);
    expect(found[0]!.text.length).toBeLessThan(500);
    const all = w.team.aroundAsAgent(w.atlas.session, found[0]!.messageId).text;
    expect(all).toContain(long.trim());
    expect(all).toContain('1000 mugs');
  });

  it('has what the bot did itself, and never what another did', async () => {
    const w = world();
    const did = (thread: number, label: string, error: string | null = null) => {
      const { id } = w.team.sendAsOwner(thread, 'Go');
      w.team.store.steps.keep(id, [{ id: '', label, failed: !!error, error }], []);
      return id;
    };
    const build = did(w.atlas.thread, 'npm run build', 'ENOSPC: no space left');
    const theirs = did(w.forge.thread, 'npm run deploy', 'ENOSPC again');
    // Still at it.
    expect(await w.team.findAsAgent(w.atlas.session, 'enospc')).not.toHaveProperty('yourSteps');
    ended(w);
    w.own(w.atlas, 'Atlas', { mayRead: true });
    const { found, yourSteps } = await w.team.findAsAgent(w.atlas.session, 'enospc build');
    expect(found).toEqual([]);
    expect(yourSteps).toMatchObject([
      { messageId: build, step: 'npm run build', failed: true, error: 'ENOSPC: no space left' },
    ]);
    expect((await w.team.findAsAgent(w.atlas.session, 'ENOSPC')).yourSteps).toHaveLength(1);
    expect(w.team.aroundAsAgent(w.atlas.session, build).yourSteps).toEqual([
      'Failed: npm run build\nENOSPC: no space left',
    ]);
    // It may read that chat, where none of this was said.
    expect(w.team.aroundAsAgent(w.atlas.session, theirs)).not.toHaveProperty('yourSteps');
    expect(await w.team.search('enospc')).toEqual([]);
    w.team.store.db.prepare('DELETE FROM team_messages WHERE id = ?').run(build);
    expect(w.team.store.steps.of(build)).toEqual([]);
  });

  it('is not done for work that came from outside', async () => {
    const w = world();
    w.team.sendAsOwner(w.atlas.thread, 'The secret word is heron');
    ended(w);
    w.team.store.db.exec(
      `UPDATE team_messages SET routine = 1, body = body || ' ${FROM_OUTSIDE} 10:00 ---'`,
    );
    await expect(w.team.findAsAgent(w.atlas.session, 'heron')).rejects.toThrow('from outside');
  });
});
