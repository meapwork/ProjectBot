import { Hono } from 'hono';
import { expect, it, onTestFinished, vi } from 'vitest';
import { openDb } from '../db.js';
import { insertProject, setSetting } from '../store.js';
import { SpecialistService } from '../specialists/service.js';
import { registerSpecialistRoutes } from '../specialists/routes.js';
import { type SessionPort, TeamService } from './service.js';
import { registerTeamRoutes } from './routes.js';
import { migrateTeam } from './schema.js';
import {
  allDefaults,
  globalDefaults,
  newBotModel,
  projectDefaults,
  setGlobalDefaults,
  setNewBotModel,
  setProjectDefaults,
} from './newBots.js';

vi.mock('../agents/providers.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../agents/providers.js')>()),
  providerStatuses: async () => ['claude', 'codex', 'grok'].map((id) => ({ id, available: true })),
}));

function setup() {
  const db = openDb(':memory:');
  const a = insertProject(db, 'A', 'C:/a');
  const b = insertProject(db, 'B', 'C:/b');
  const team = new TeamService(db, {
    get: () => null,
    usage: () => null,
  } as unknown as SessionPort);
  const sub = new SpecialistService(db, {
    dataDir: '',
    projectPath: () => null,
    accountEnv: () => ({}),
    held: () => null,
    hold: () => {},
  });
  onTestFinished(async () => {
    await sub.close();
    db.close();
  });
  const app = new Hono();
  registerTeamRoutes(app, db, team);
  registerSpecialistRoutes(app, sub);
  const save = (body: unknown, url = '/team/defaults', method = 'PUT') =>
    app.request(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  const target = {
    providerId: 'codex' as const,
    model: 'one',
    accountId: null,
    reasoningEffort: 'high',
  };
  const backup = { ...target, providerId: 'claude' as const, model: 'two' };
  const plan = { targets: [target, backup], switchAtPercent: 10 };
  const input = {
    name: 'Bot',
    title: '',
    instructions: '',
    rules: null,
    targets: [{ ...target, accountId: 7 }],
    switchAtPercent: null,
  };
  const specialist = {
    name: 'Reader',
    purpose: 'Review',
    instructions: '',
    access: 'read' as const,
    timeoutMinutes: 5,
    rotation: 'in-order' as const,
    projectId: null,
    targets: [{ ...target, accountId: '7' }],
    switchAtPercent: null,
  };
  return { db, a, b, team, sub, save, target, backup, plan, input, specialist };
}

it('starts new bots with the chosen model, while its tool is there', () => {
  const db = openDb(':memory:');
  expect(newBotModel(db, [])).toBeNull();
  // The owner's order, whatever order they were found in.
  expect(newBotModel(db, ['grok', 'codex'])?.providerId).toBe('codex');
  const chosen = { providerId: 'grok', model: 'grok-x', reasoningEffort: 'low', accountId: 7 };
  setNewBotModel(db, chosen);
  expect(newBotModel(db, ['claude', 'grok'])).toEqual({ ...chosen, accountId: null });
  expect(newBotModel(db, ['claude'])).toEqual({
    providerId: 'claude',
    model: null,
    reasoningEffort: null,
    accountId: null,
  });
  db.close();
});

it('loads legacy choices and keeps backups when an older editor changes only the first model', async () => {
  const { db, save, target, backup, plan } = setup();
  setSetting(db, 'new-bots-start-with', target);
  expect(globalDefaults(db, ['codex']).botPlan).toEqual({
    targets: [target],
    switchAtPercent: null,
  });
  expect((await save({ bot: plan })).status).toBe(200);
  const next = { ...target, model: 'three' };
  expect(await (await save(next, '/team/new-bot-model')).json()).toEqual(next);
  expect(globalDefaults(db, ['codex']).subagentPlan).toEqual({ ...plan, targets: [next, backup] });
  await save(backup, '/team/new-bot-model');
  expect(globalDefaults(db, ['claude']).botPlan?.targets).toEqual([backup]);
});

it('resolves the latest plan on save, follows the destination project on copy and keeps custom pins', async () => {
  const { a, b, team, sub, save, target, backup, plan, input, specialist } = setup();
  const first = await save({ bot: { ...plan, targets: [target, { ...backup, accountId: 5 }] } });
  expect(await first.json()).toMatchObject({ botPlan: plan, subagentPlan: plan });
  const custom = team.createAgent(a, input);
  const bot = team.createAgent(a, { ...input, name: 'Following', inheritModels: true });
  expect(bot).toMatchObject({ ...plan, inheritModels: true });
  const local = sub.create({ ...specialist, projectId: a, inheritModels: true });
  const shared = sub.create({ ...specialist, name: 'Global', inheritModels: true });
  expect(local).toMatchObject(plan);
  const override = { targets: [backup], switchAtPercent: null };
  setProjectDefaults(team.store.db, a, { bot: override });
  expect(team.view(team.store.agent(bot.id)!)).toMatchObject(override);
  expect(sub.get(local.id)).toMatchObject(override);
  expect(sub.get(shared.id)).toMatchObject(plan);
  expect(team.view(team.store.agent(custom.id)!)).toMatchObject({ ...input, inheritModels: false });
  team.copyAgent(bot.id, [b]);
  expect(team.view(team.store.agents(b)[0]!)).toMatchObject({ ...plan, inheritModels: true });
  expect(team.updateAgent(bot.id, { ...input, name: bot.name, inheritModels: true })).toMatchObject(
    override,
  );
  const edited = team.updateAgent(bot.id, { ...input, name: bot.name });
  expect(edited.inheritModels).toBe(false);
  expect(sub.update(local.id, { projectId: null })).toMatchObject(plan);
  expect(sub.update(local.id, { targets: specialist.targets }).inheritModels).toBe(false);
  await save({ bot: null }, `/projects/${a}/team/defaults`);
  expect(sub.get(local.id).targets).toEqual(specialist.targets);
  expect(team.view(team.store.agent(bot.id)!)).toMatchObject({ targets: input.targets });
  expect(team.updateAgent(bot.id, { ...input, name: bot.name, inheritModels: true })).toMatchObject(
    plan,
  );
});

it('applies one list across projects in one write and keeps following after a restart', async () => {
  const { db, a, b, team, sub, save, target, backup, plan, input, specialist } = setup();
  setGlobalDefaults(db, { subagent: backup });
  setProjectDefaults(db, a, { bot: backup });
  setProjectDefaults(db, b, { subagent: target });
  const one = team.createAgent(a, input);
  const side = team.createThread(one.id, 'Notes');
  team.chooseModel(side.id, input.targets[0]!);
  const running = team.store.mainThread(one.id);
  team.store.patchThread(running.id, { target_json: JSON.stringify(input.targets[0]) });
  const two = team.createAgent(b, input);
  const local = sub.create({ ...specialist, projectId: b, rotation: 'spread' });
  const all = sub.create({ ...specialist, name: 'Global' });
  expect(allDefaults(db, [], ['codex'])).toMatchObject({ customBots: 2, customSubagents: 2 });
  const result = await save({ bot: plan, applyToAll: true });
  expect(team.store.thread(running.id)?.target_json).toBe(JSON.stringify(input.targets[0]));
  expect(team.store.thread(side.id)?.own_target_json).toBe(JSON.stringify(input.targets[0]));
  expect(await result.json()).toMatchObject({
    botPlan: plan,
    subagent: null,
    customBots: 0,
    customSubagents: 0,
    projects: [a, b].map((projectId) => ({
      projectId,
      bot: null,
      subagent: null,
      botPlan: plan,
      subagentPlan: plan,
    })),
  });
  migrateTeam(db);
  for (const bot of [one, two])
    expect(team.view(team.store.agent(bot.id)!)).toMatchObject({ ...plan, inheritModels: true });
  expect(sub.get(local.id)).toMatchObject({ ...plan, inheritModels: true, rotation: 'spread' });
  expect(sub.get(all.id)).toMatchObject({ ...plan, inheritModels: true });
  const changed = { targets: [backup, target], switchAtPercent: 5 };
  await save({ bot: changed });
  expect(team.view(team.store.agent(two.id)!)).toMatchObject(changed);
  expect(sub.get(all.id)).toMatchObject(changed);
});

it('upgrades existing definitions in place without enrolling their pinned logins', () => {
  const { db, team, sub, a, plan, specialist, input } = setup();
  const agent = team.createAgent(a, input);
  const reader = sub.create(specialist);
  db.exec(
    'ALTER TABLE team_agents DROP COLUMN inherit_models; ALTER TABLE specialists DROP COLUMN inherit_models',
  );
  migrateTeam(db);
  migrateTeam(db);
  setGlobalDefaults(db, { bot: plan });
  expect(team.view(team.store.agent(agent.id)!)).toMatchObject({ ...input, inheritModels: false });
  expect(sub.get(reader.id)).toMatchObject({ ...specialist, inheritModels: false });
});

it('forgets both overrides when a project number is reused', () => {
  const { db, team, a, b, plan, backup } = setup();
  setGlobalDefaults(db, { bot: plan });
  for (const id of [a, b]) setProjectDefaults(db, id, { bot: backup, subagent: backup });
  team.forgetProject(a);
  expect(projectDefaults(db, a, ['codex', 'claude'])).toMatchObject({
    bot: null,
    subagent: null,
    botPlan: plan,
    subagentPlan: plan,
  });
  expect(projectDefaults(db, b, ['codex', 'claude'])).toMatchObject({
    bot: backup,
    subagent: backup,
  });
});

it('rejects empty, repeated and oversized lists and prevents an ambiguous reset', async () => {
  const { save, target, plan } = setup();
  for (const patch of [
    { bot: { targets: [] } },
    { bot: { targets: [target, { ...target, accountId: 1 }] } },
    {
      bot: { targets: Array.from({ length: 10 }, (_, i) => ({ ...target, model: 'model-' + i })) },
    },
    { bot: { ...plan, switchAtPercent: 51 } },
    { bot: { targets: [{ ...target, providerId: 'unknown' }] } },
    { applyToAll: true },
    { bot: plan, subagent: plan, applyToAll: true },
    { bot: { targets: [{ ...target, providerId: 'opencode' }] }, applyToAll: true },
  ])
    expect((await save(patch)).status).toBe(400);
});

it('rolls back settings, project overrides and definitions if any part of apply fails', () => {
  const { db, a, team, sub, backup, plan, input, specialist } = setup();
  setProjectDefaults(db, a, { bot: backup });
  const bot = team.createAgent(a, input);
  sub.create({ ...specialist, projectId: a });
  db.exec(
    "CREATE TRIGGER fail_update BEFORE UPDATE ON specialists BEGIN SELECT RAISE(ABORT,'test'); END;",
  );
  expect(() => setGlobalDefaults(db, { bot: plan, applyToAll: true })).toThrow('test');
  expect(globalDefaults(db, ['codex']).bot).toBeNull();
  expect(projectDefaults(db, a, ['claude']).bot).toEqual(backup);
  expect(team.view(team.store.agent(bot.id)!)).toMatchObject({ ...input, inheritModels: false });
});

it('ignores stale form targets when a bot or subagent opts back in via the API', async () => {
  const { a, plan, save, input, specialist } = setup();
  await save({ bot: plan });
  const create = await save(
    { ...input, inheritModels: true },
    `/projects/${a}/team/agents`,
    'POST',
  );
  expect(await create.json()).toMatchObject({ ...plan, inheritModels: true });
  const sub = await save({ ...specialist, inheritModels: true }, '/specialists', 'POST');
  expect(await sub.json()).toMatchObject({ ...plan, inheritModels: true });
});

it('inherits global and project defaults for bots and subagents', () => {
  const db = openDb(':memory:');
  const installed = ['claude', 'codex', 'grok'];
  const botGlobal = { providerId: 'codex', model: 'gpt-5', reasoningEffort: 'high', accountId: 3 };
  const subGlobal = { providerId: 'grok', model: 'grok-mini', reasoningEffort: null, accountId: 2 };
  const botProj = { providerId: 'claude', model: 'sonnet', reasoningEffort: 'low', accountId: 9 };
  const subProj = { providerId: 'codex', model: 'o4-mini', reasoningEffort: null, accountId: 5 };

  // Empty: both fall back to first installed in TOOL_ORDER (claude).
  expect(globalDefaults(db, installed)).toMatchObject({
    bot: null,
    subagent: null,
    effectiveBot: { providerId: 'claude', model: null, reasoningEffort: null, accountId: null },
    effectiveSubagent: {
      providerId: 'claude',
      model: null,
      reasoningEffort: null,
      accountId: null,
    },
  });

  // Global bot only: subagent inherits global bot.
  setGlobalDefaults(db, { bot: botGlobal });
  expect(globalDefaults(db, installed)).toMatchObject({
    bot: { ...botGlobal, accountId: null },
    subagent: null,
    effectiveBot: { ...botGlobal, accountId: null },
    effectiveSubagent: { ...botGlobal, accountId: null },
  });

  // Global subagent override: accounts are stripped.
  setGlobalDefaults(db, { subagent: subGlobal });
  expect(globalDefaults(db, installed)).toMatchObject({
    effectiveBot: { ...botGlobal, accountId: null },
    effectiveSubagent: { ...subGlobal, accountId: null },
  });

  // Project with no overrides inherits global.
  expect(projectDefaults(db, 1, installed)).toMatchObject({
    bot: null,
    subagent: null,
    effectiveBot: { ...botGlobal, accountId: null },
    effectiveSubagent: { ...subGlobal, accountId: null },
  });

  // Project bot override overrides both project bot and subagent when subagent has no own override.
  setProjectDefaults(db, 1, { bot: botProj });
  expect(projectDefaults(db, 1, installed)).toMatchObject({
    bot: { ...botProj, accountId: null },
    subagent: null,
    effectiveBot: { ...botProj, accountId: null },
    effectiveSubagent: { ...botProj, accountId: null },
  });

  // Project subagent override wins over project bot.
  setProjectDefaults(db, 1, { subagent: subProj });
  expect(projectDefaults(db, 1, installed)).toMatchObject({
    effectiveBot: { ...botProj, accountId: null },
    effectiveSubagent: { ...subProj, accountId: null },
  });

  // Clearing project overrides falls back cleanly.
  setProjectDefaults(db, 1, { subagent: null });
  expect(projectDefaults(db, 1, installed).effectiveSubagent).toEqual({
    ...botProj,
    accountId: null,
  });
  setProjectDefaults(db, 1, { bot: null });
  expect(projectDefaults(db, 1, installed).effectiveBot).toEqual({ ...botGlobal, accountId: null });
  expect(projectDefaults(db, 1, installed).effectiveSubagent).toEqual({
    ...subGlobal,
    accountId: null,
  });

  // If an overridden provider is uninstalled, effective falls back to the next usable level.
  expect(projectDefaults(db, 1, ['claude', 'codex']).effectiveSubagent).toEqual({
    ...botGlobal,
    accountId: null,
  });

  // allDefaults lists all projects with their resolved views.
  const view = allDefaults(
    db,
    [
      { id: 1, name: 'Alpha' },
      { id: 2, name: 'Beta' },
    ],
    installed,
  );
  expect(view.projects).toHaveLength(2);
  expect(view.projects[0]?.projectName).toBe('Alpha');
  expect(view.projects[1]?.projectId).toBe(2);

  // Clearing global subagent falls back to global bot.
  setGlobalDefaults(db, { subagent: null });
  expect(globalDefaults(db, installed).effectiveSubagent).toEqual({
    ...botGlobal,
    accountId: null,
  });
  db.close();
});
