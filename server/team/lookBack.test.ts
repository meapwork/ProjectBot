import { existsSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { openDb } from '../db.js';
import type { AttemptInput, AttemptResult } from '../specialists/runner.js';
import { insertProject } from '../store.js';
import { LookBacks } from './lookBack.js';
import { memoriesOf } from './memory.js';
import { migrateTeam } from './schema.js';
import { type SessionPort, TeamService } from './service.js';

const databases: ReturnType<typeof openDb>[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const db of databases.splice(0)) db.close();
});

type Found = { message: number; text: string }[];
function world(login: () => number | null | undefined = () => 4) {
  const db = openDb(':memory:');
  databases.push(db);
  migrateTeam(db);
  const projectId = insertProject(db, 'Shop', 'C:/shop');
  const team = new TeamService(db, { usage: () => null } as unknown as SessionPort);
  const target = { providerId: 'claude', model: 'opus', reasoningEffort: 'high', accountId: null };
  const atlas = team.createAgent(projectId, {
    name: 'Atlas',
    title: '',
    instructions: '',
    targets: [target],
    switchAtPercent: null,
    rules: null,
  }).id;
  const main = team.store.mainThread(atlas).id;
  const calls: AttemptInput[] = [];
  let next: (input: AttemptInput) => Partial<AttemptResult> = () => ({ answer: '{"notes":[]}' });
  const make = () =>
    new LookBacks(db, team, {
      login,
      way: async () => ({ accountEnv: { HOME_OF: '4' } }),
      fullModel: async (_, name) => `claude-${name}-9`,
      run: async (input) => {
        calls.push(input);
        return {
          outcome: 'completed',
          answer: '',
          reason: null,
          errorText: '',
          files: [],
          toolRan: false,
          tokens: { input: 900, cached: 0, output: 20 },
          ...next(input),
        };
      },
    });
  let backs = make();
  const say = (body: string, more: Record<string, unknown> = {}, thread = main) => {
    const m = team.store.insertMessage(
      { kind: 'request', from_thread: null, from_name: null, to_thread: thread, body } as never,
      team.at(),
    );
    const set = { status: 'completed', started_at: team.at(), answer: 'ANSWER', ...more };
    for (const [key, value] of Object.entries(set))
      db.prepare(`UPDATE team_messages SET ${key} = ? WHERE id = ?`).run(value as string, m.id);
    return m.id;
  };
  return {
    db,
    team,
    atlas,
    main,
    calls,
    say,
    get backs() {
      return backs;
    },
    restart: () => (backs = make()),
    finds: (notes: Found) => (next = () => ({ answer: `Here:\n${JSON.stringify({ notes })}` })),
    does: (f: typeof next) => (next = f),
    notes: () => memoriesOf(db, atlas).map((n) => n.text),
    round: async (words: string[] = Array.from({ length: 10 }, (_, i) => `Word ${i}`)) => {
      const ids = words.map((w) => say(w));
      backs.answered(atlas);
      await backs.settled();
      return ids;
    },
  };
}

it('waits for a usable pool member instead of starting on an excluded default login', async () => {
  let available: number | undefined = undefined;
  const w = world(() => available);
  w.backs.set(w.atlas, 10);
  await w.round();
  expect(w.calls).toHaveLength(0);
  available = 7;
  await w.round(['One more']);
  expect(w.calls[0]?.target.accountId).toBe('7');
});

it('protects only the login in use while a background read runs', async () => {
  const w = world();
  w.backs.set(w.atlas, 10);
  let busy = false;
  w.does(() => {
    busy =
      w.backs.usingLogin('claude', 4) &&
      !w.backs.usingLogin('claude', 5) &&
      !w.backs.usingLogin('codex', 4);
    return { answer: '{"notes":[]}' };
  });
  await w.round();
  expect(busy).toBe(true);
  expect(w.backs.usingLogin('claude', 4)).toBe(false);
});

it('does nothing until it is turned on, and then reads only what comes after', async () => {
  const w = world();
  await w.round();
  w.backs.set(w.atlas, 10);
  await w.round(['One', 'Two']);
  expect(w.calls).toHaveLength(0);
  await w.round(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'Eight']);
  expect(w.calls).toHaveLength(1);
  const [call] = w.calls;
  expect(call!.prompt).toContain('Eight');
  expect(call!.prompt).not.toContain('Word');
  // The small model, on the login of the bot's tool, without tools and away from the project.
  expect(call).toMatchObject({
    target: { model: 'claude-haiku-9', reasoningEffort: null, accountId: '4' },
    noTools: true,
    access: 'read',
  });
  expect(call!.cwd).not.toContain('shop');
  expect(existsSync(call!.cwd)).toBe(false);
  w.backs.set(w.atlas, null);
  await w.round();
  expect(w.calls).toHaveLength(1);
});

it('reads the words of the owner alone', async () => {
  const w = world();
  w.backs.set(w.atlas, 10);
  w.say('FROM-BOT', { from_name: 'Forge' });
  w.say('FROM-CLOCK', { kind: 'update', routine: 1 });
  w.say('FROM-RESULT', { kind: 'result', from_name: 'Forge' });
  w.say('FROM-COPY', { copy_of: w.say('Original') });
  w.say('NOT-DONE', { status: 'failed' });
  await w.round();
  expect(w.calls).toHaveLength(1);
  expect(w.calls[0]!.prompt).toContain('Original');
  expect(w.calls[0]!.prompt).not.toMatch(/FROM-|NOT-DONE|ANSWER/);
});

it('notes what it finds under the newest answer, and each message only once', async () => {
  const w = world();
  w.backs.set(w.atlas, 10);
  w.does((input) => ({
    answer: JSON.stringify({
      notes: [
        { message: Number(/\[message (\d+)\]/.exec(input.prompt)![1]), text: 'Prices with tax' },
        { message: 99999, text: 'Not from a message' },
        { message: Number(/\[message (\d+)\]/.exec(input.prompt)![1]), text: 'The password is x' },
      ],
    }),
  }));
  const ids = await w.round();
  expect(w.notes()).toEqual(['Prices with tax']);
  const { store } = w.team;
  expect(store.toDelivery(store.message(ids.at(-1)!)!).noted).toMatchObject([
    { text: 'Prices with tax' },
  ]);
  expect(store.toDelivery(store.message(ids[0]!)!).noted).toBeUndefined();
  // Its threads have yet to hear of it, and Usage shows what it cost.
  expect(store.thread(w.main)!.memory_told).toBeNull();
  expect(w.db.prepare('SELECT who, model, input FROM used_turns').all()).toEqual([
    { who: 'Atlas, looking back', model: 'haiku', input: 900 },
  ]);

  // Forgotten stays forgotten, also after a restart.
  w.db.exec('DELETE FROM team_memories');
  w.restart();
  w.backs.answered(w.atlas);
  await w.backs.settled();
  await w.round();
  expect(w.calls).toHaveLength(2);
  expect(w.calls[1]!.prompt).not.toContain(`[message ${ids[9]}]`);
});

it('goes with the message it came from, also when that is deleted meanwhile', async () => {
  const w = world();
  w.backs.set(w.atlas, 10);
  let first = 0;
  w.does((input) => {
    const [a, b] = [...input.prompt.matchAll(/\[message (\d+)\]/g)].map((m) => Number(m[1]));
    first = a!;
    w.db.prepare('DELETE FROM team_messages WHERE id = ?').run(b!);
    return {
      answer: JSON.stringify({
        notes: [
          { message: b, text: 'Gone' },
          { message: a, text: 'Stays' },
        ],
      }),
    };
  });
  await w.round();
  expect(w.notes()).toEqual(['Stays']);
  w.db.prepare('DELETE FROM team_messages WHERE id = ?').run(first);
  expect(w.notes()).toEqual([]);
});

it('waits a full round after a failure, then reads what it missed too', async () => {
  const w = world();
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  w.backs.set(w.atlas, 10);
  w.does(() => ({ answer: 'I could not do that.' }));
  const ids = await w.round();
  await w.round(['One more']);
  expect(w.calls).toHaveLength(1);
  expect(log).toHaveBeenCalledOnce();
  w.finds([]);
  await w.round(Array.from({ length: 9 }, (_, i) => `Later ${i}`));
  expect(w.calls).toHaveLength(2);
  expect(w.calls[1]!.prompt).toContain(`[message ${ids[0]}]`);
});

it('asks nothing at a limit, and tries again after the next message', async () => {
  const w = world();
  w.backs.set(w.atlas, 10);
  const held = vi.spyOn(w.team.models, 'held').mockReturnValue({ reason: 'full', until: null });
  await w.round();
  expect(w.calls).toHaveLength(0);
  held.mockReturnValue(null);
  await w.round(['Next']);
  expect(w.calls).toHaveLength(1);
});
