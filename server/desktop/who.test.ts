import { Hono } from 'hono';
import { afterEach, expect, it } from 'vitest';
import { type BotRules, DEFAULT_RULES } from '../../shared/team.js';
import { openDb } from '../db.js';
import { LAN_HEADER, REMOTE_HEADER } from '../fromOutside.js';
import { insertProject } from '../store.js';
import { registerTeamRoutes } from '../team/routes.js';
import { migrateTeam } from '../team/schema.js';
import { type SessionPort, TeamError, TeamService } from '../team/service.js';

let db: ReturnType<typeof openDb>;
afterEach(() => db.close());

it('gives the apps only to work the owner asked for in the bot’s own chat', () => {
  db = openDb(':memory:');
  migrateTeam(db);
  const project = insertProject(db, 'Shop', 'C:/shop');
  const team = new TeamService(db, {
    get: () => null,
    logins: () => [null],
  } as unknown as SessionPort);
  const made = {
    name: 'Atlas',
    title: '',
    instructions: '',
    targets: [
      { providerId: 'claude' as const, model: null, reasoningEffort: null, accountId: null },
    ],
    switchAtPercent: null,
  };
  const bot = team.createAgent(project, { ...made, rules: null });
  const thread = bot.threads[0]!.id;
  const session = Number(
    db
      .prepare(
        `INSERT INTO agent_sessions (project_id, name, command_json, cwd, created_at, started_at, log_path)
         VALUES (?, 's', '{}', '', '', '', 'log')`,
      )
      .run(project).lastInsertRowid,
  );
  team.store.patchThread(thread, { session_id: session });
  const message = team.store.insertMessage(
    { kind: 'request', from_thread: null, from_name: null, to_thread: thread, body: 'Add it up' },
    new Date().toISOString(),
  );
  const may = () => team.mayUseApps(session, true);

  // Off until the owner turns it on.
  team.store.patchMessage(message.id, { status: 'running' });
  expect(may()).toBe(false);
  expect(team.mayUseApps(session, false)).toBe(false);
  const rules = { ...DEFAULT_RULES, desktop: 'ask' as const };
  team.updateAgent(bot.id, { ...made, rules });
  expect(may()).toBe(true);

  // Without questions this is the only gate, so it holds there as well.
  team.updateAgent(bot.id, { ...made, rules: { ...rules, desktop: 'on' } });
  expect(may()).toBe(true);
  for (const from of [{ routine: 1 }, { from_name: 'Forge' }, { app_id: 7 }, { kind: 'update' }]) {
    team.store.patchMessage(message.id, from as never);
    expect(may(), JSON.stringify(from)).toBe(false);
    team.store.patchMessage(message.id, {
      routine: 0,
      from_name: null,
      app_id: null,
      kind: 'request',
    } as never);
  }
  expect(may()).toBe(true);
  team.updateAgent(bot.id, { ...made, rules: { ...rules, work: 'read' } });
  expect(may()).toBe(false);
  team.updateAgent(bot.id, { ...made, rules });
  // Nothing is being worked on: a call that comes late.
  team.store.patchMessage(message.id, { status: 'completed' });
  expect(may()).toBe(false);
});

it('opens and loosens it only on this computer, also by way of the project’s rules', async () => {
  db = openDb(':memory:');
  migrateTeam(db);
  const project = insertProject(db, 'Shop', 'C:/shop');
  const team = new TeamService(db, {
    get: () => null,
    logins: () => [null],
  } as unknown as SessionPort);
  const app = new Hono();
  app.onError((e, c) =>
    c.json({ error: e.message }, e instanceof TeamError ? (e.status as 403) : 500),
  );
  (registerTeamRoutes as (...a: unknown[]) => void)(app, db, team);
  const rules = (over: Partial<BotRules>) => ({ ...DEFAULT_RULES, ...over });
  const bot = (own: BotRules | null) => ({
    name: 'Atlas',
    targets: [{ providerId: 'claude' }],
    rules: own,
  });
  const put = async (url: string, body: unknown, header?: string) =>
    (
      await app.request(url, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...(header ? { [header]: '1' } : {}) },
        body: JSON.stringify(body),
      })
    ).status;
  const all = `/projects/${project}/team/rules`;
  const { id } = team.createAgent(project, {
    ...bot(rules({})),
    title: '',
    instructions: '',
    switchAtPercent: null,
    targets: [{ providerId: 'claude', model: null, reasoningEffort: null, accountId: null }],
  } as never);
  const one = `/team/agents/${id}`;
  for (const from of [LAN_HEADER, REMOTE_HEADER]) {
    expect(await put(all, rules({ desktop: 'ask' }), from)).toBe(403);
    expect(await put(one, bot(rules({ desktop: 'ask' })), from)).toBe(403);
    expect(await put(one, bot(rules({ work: 'edit' })), from)).toBe(200);
  }
  expect(await put(all, rules({ desktop: 'ask' }))).toBe(200);
  for (const from of [LAN_HEADER, REMOTE_HEADER]) {
    // Its own rules say no, those of the project yes.
    expect(await put(one, bot(null), from)).toBe(403);
    expect(await put(all, rules({ desktop: 'ask', serious: 'free' }), from)).toBe(403);
    expect(await put(all, rules({ desktop: 'on' }), from)).toBe(403);
    expect(await put(all, rules({ desktop: 'ask', work: 'edit' }), from)).toBe(200);
  }
  expect(await put(one, bot(null))).toBe(200);
  // Turning it off is always possible.
  expect(await put(all, rules({}), LAN_HEADER)).toBe(200);
});
