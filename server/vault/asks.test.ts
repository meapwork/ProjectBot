import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { AgentSession } from '../../shared/types.js';
import { openDb, type Db } from '../db.js';
import { LAN_HEADER, REMOTE_HEADER } from '../fromOutside.js';
import { insertProject } from '../store.js';
import { type SessionPort, TeamError, TeamService } from '../team/service.js';
import { callKeyAskTool, registerKeyAskRoutes } from './asks.js';
import { VaultKey } from './key.js';
import { VaultKeys } from './keys.js';

const VALUE = 'made-up-value-123';
const ASK = { service: 'Weather', variable: 'WEATHER_API_KEY', why: 'To read the forecast' };
let dir: string;
let db: Db;
let team: TeamService;
let keys: VaultKeys;
let app: Hono;
let bot: number;
let thread: number;
let session: number;

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'pb-key-ask-'));
  db = openDb(':memory:');
  const project = insertProject(db, 'Shop', dir);
  team = new TeamService(db, {
    get: () => null as AgentSession | null,
    create: async () => {
      throw new Error('not used');
    },
    type: () => undefined,
    transcript: async () => [],
    resumeOn: async () => undefined,
    stop: async () => undefined,
    context: async () => null,
    logins: () => [null],
    usage: () => null,
    recentInput: () => false,
  } as SessionPort);
  const atlas = team.createAgent(project, {
    name: 'Atlas',
    title: '',
    instructions: '',
    targets: [{ providerId: 'claude', model: null, reasoningEffort: null, accountId: null }],
    switchAtPercent: null,
    rules: null,
  });
  bot = atlas.id;
  thread = atlas.threads[0]!.id;
  session = Number(
    db
      .prepare(
        `INSERT INTO agent_sessions (project_id, name, command_json, cwd, created_at, started_at, log_path)
         VALUES (?, 's', '{}', '', '', '', 'log')`,
      )
      .run(project).lastInsertRowid,
  );
  team.store.patchThread(thread, { session_id: session });
  keys = new VaultKeys(db, new VaultKey(dir, false));
  app = new Hono();
  app.onError((e, c) =>
    c.json({ error: e.message }, e instanceof TeamError ? (e.status as 400) : 500),
  );
  registerKeyAskRoutes(app, db, team, keys);
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
const ask = (more = {}) => callKeyAskTool(db, team, keys, session, { ...ASK, ...more });
const saved = (headers = {}) =>
  app.request(`/team/threads/${thread}/key-ask/saved`, { method: 'POST', headers });
const shown = () => team.threadView(team.store.thread(thread)!).keyAsk;
const said = () => team.store.history(thread).map((m) => m.body);

it('goes from what a bot asks to a message without the key', async () => {
  expect(ask()).toContain('end your turn');
  expect(shown()).toEqual({ name: 'Weather', variable: ASK.variable, why: ASK.why });
  // Not before it is there, and for this bot.
  expect((await saved()).status).toBe(409);
  const input = { name: 'Weather', variable: ASK.variable, value: VALUE };
  const { id } = await keys.save(1, null, { ...input, usedBy: [bot + 1] });
  expect((await saved()).status).toBe(409);
  expect(ask()).not.toContain('already');
  await keys.save(1, id, { ...input, usedBy: [bot] });
  for (const header of [LAN_HEADER, REMOTE_HEADER])
    expect((await saved({ [header]: '1' })).status).toBe(403);
  expect(said()).toEqual([]);
  expect((await saved()).status).toBe(204);
  expect(shown()).toBeNull();
  expect(said()).toEqual([expect.stringContaining(ASK.variable)]);
  expect(said()[0]).not.toContain(VALUE);
  expect((await saved()).status).toBe(404);
  expect(ask()).toContain('gave you WEATHER_API_KEY already');
});

it('is put away by the owner without a word to the bot', async () => {
  ask();
  const gone = await app.request(`/team/threads/${thread}/key-ask`, { method: 'DELETE' });
  expect(gone.status).toBe(204);
  expect(shown()).toBeNull();
  expect(said()).toEqual([]);
});

it('refuses names that steer the computer or the tool, and words on more than one line', () => {
  for (const variable of ['PATH', 'ANTHROPIC_API_KEY', 'NODE_OPTIONS'])
    expect(() => ask({ variable })).toThrow('steers the computer');
  expect(() => ask({ variable: 'weather key' })).toThrow('capital letters');
  expect(() => ask({ why: 'a\nb' })).toThrow('why');
  expect(shown()).toBeNull();
});
