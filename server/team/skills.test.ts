import { Hono } from 'hono';
import { beforeEach, expect, it } from 'vitest';
import type { Skill } from '../../shared/skills.js';
import { openDb } from '../db.js';
import { insertProject } from '../store.js';
import { briefing } from './prompts.js';
import { TeamError, type TeamService } from './service.js';
import { callDraftTool, callSkillTool, draftOf, registerSkillRoutes, skillsFor } from './skills.js';
import { TeamStore } from './store.js';

let db: ReturnType<typeof openDb>;
let app: Hono;
let store: TeamStore;
let shop: number;
let bots: number[];
/** The session's number is that of its bot here. */
let team: TeamService;
const ask = (bot: number, name?: string) => callSkillTool(db, team, bot, name ? { name } : {});
const send = async (method: string, path: string, input?: unknown) => {
  const res = await app.request(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: input === undefined ? undefined : JSON.stringify(input),
  });
  return { status: res.status, body: res.status === 204 ? null : ((await res.json()) as Skill) };
};
const release = {
  name: 'Release',
  when: 'When I ask for a new version',
  steps: '1. Run the tests.\n2. Ask me.',
  usedBy: 'all' as const,
};

beforeEach(() => {
  db = openDb(':memory:');
  store = new TeamStore(db);
  shop = insertProject(db, 'Shop', 'C:/shop');
  bots = ['Atlas', 'Forge'].map((name) =>
    Number(
      db
        .prepare(
          `INSERT INTO team_agents (project_id, name, title, instructions, targets_json, created_at)
           VALUES (?, ?, '', '', '[]', '')`,
        )
        .run(shop, name).lastInsertRowid,
    ),
  );
  team = {
    store,
    callerThread: (id: number) => ({ agent: store.agent(id)!, thread: store.mainThread(id) }),
    sendAsOwner: (thread: number, body: string) =>
      store.insertMessage(
        { kind: 'request', from_thread: null, from_name: null, to_thread: thread, body },
        '2026-12-26',
      ),
  } as unknown as TeamService;
  app = new Hono();
  app.onError((e, c) =>
    c.json({ error: e.message }, e instanceof TeamError ? (e.status as 404) : 400),
  );
  registerSkillRoutes(app, db, team);
});

it('gives a bot the names first, and the steps when it asks', async () => {
  const [atlas, forge] = bots as [number, number];
  expect(ask(atlas)).toContain('no skills');
  await send('POST', `/projects/${shop}/skills`, release);
  await send('POST', `/projects/${shop}/skills`, {
    ...release,
    name: 'Secret sauce',
    usedBy: [forge],
  });
  expect(ask(atlas)).toBe('- Release: When I ask for a new version');
  expect(ask(atlas, 'release')).toContain('1. Run the tests.\n2. Ask me.');
  expect(() => ask(atlas, 'Secret sauce')).toThrow('no skill “Secret sauce” for you');
  expect(ask(forge, 'Secret sauce')).toContain('Run the tests');

  const agent = store.agent(atlas)!;
  const thread = store.insertThread(atlas, 'Main', true, '');
  const told = (canSend: boolean) =>
    briefing(agent, thread, [], canSend, [], undefined, [], [], undefined, skillsFor(db, agent));
  expect(told(true)).toContain('- Release: When I ask for a new version');
  expect(told(true)).not.toContain('Run the tests');
  // Without this app's tools it could not get the steps.
  expect(told(false)).not.toContain('Release');
});

it('keeps names apart, and each project to its own', async () => {
  const { body } = await send('POST', `/projects/${shop}/skills`, release);
  expect(
    await send('POST', `/projects/${shop}/skills`, { ...release, name: 'RELEASE' }),
  ).toMatchObject({ status: 409 });
  const at = `/projects/${shop}/skills/${body!.id}`;
  expect((await send('PUT', at, { ...release, name: 'release' })).body!.name).toBe('release');
  expect(
    (await send('POST', `/projects/${shop}/skills`, { ...release, when: 'a\nb' })).status,
  ).toBe(400);
  const other = insertProject(db, 'Garden', 'C:/garden');
  const elsewhere = `/projects/${other}/skills/${body!.id}`;
  expect((await send('PUT', elsewhere, release)).status).toBe(404);
  await send('DELETE', elsewhere);
  expect(await (await app.request(`/projects/${shop}/skills`)).json()).toHaveLength(1);
  await send('DELETE', at);
  expect(await (await app.request(`/projects/${shop}/skills`)).json()).toEqual([]);
});

it('takes a draft only on the owner\u2019s own message after they asked, and adds nothing by itself', async () => {
  const atlas = bots[0]!;
  const thread = store.insertThread(atlas, 'Main', true, '').id;
  const hand = (name = 'Mugs') =>
    callDraftTool(db, team, atlas, { name, when: 'When mugs come', steps: '1. Count them.' });
  const working = (from: string | null) => {
    db.exec("UPDATE team_messages SET status = 'completed'");
    const m = store.insertMessage(
      { kind: 'request', from_thread: null, from_name: from, to_thread: thread, body: 'x' },
      '2026-12-26',
    );
    store.patchMessage(m.id, { status: 'running' });
  };
  working(null);
  expect(() => hand()).toThrow('has not asked for a skill');
  const at = `/team/threads/${thread}/skill-draft`;
  expect((await send('POST', at, {})).status).toBe(201);
  expect(draftOf(db, thread)).toBeNull();
  expect((await send('GET', at)).status).toBe(404);
  // Another bot's message, meanwhile, gets nothing written.
  working('Iris');
  expect(() => hand()).toThrow('has not asked for a skill');
  working(null);
  expect(() => hand('two\nlines')).toThrow('name: It is one line');
  expect(hand()).toContain('not kept yet');
  // The owner wants it changed: the next draft takes its place.
  working(null);
  hand('Counting mugs');
  expect((await send('GET', at)).body).toEqual({
    name: 'Counting mugs',
    when: 'When mugs come',
    steps: '1. Count them.',
  });
  expect(skillsFor(db, store.agent(atlas)!)).toEqual([]);
  await send('DELETE', at);
  expect(() => hand()).toThrow('has not asked for a skill');
  // What the owner takes back does not live on in a draft.
  await send('POST', at, {});
  working(null);
  hand();
  store.removeMessages([], [thread], '2026-01-01');
  expect(draftOf(db, thread)).toBeUndefined();
});

it('copies a skill to other projects, and leaves one of that name there as it is', async () => {
  const cafe = insertProject(db, 'Cafe', 'C:/cafe');
  const farm = insertProject(db, 'Farm', 'C:/farm');
  const made = await send('POST', `/projects/${shop}/skills`, { ...release, usedBy: [bots[0]] });
  await send('POST', `/projects/${farm}/skills`, { ...release, name: 'RELEASE', steps: 'Mine' });
  const at = `/projects/${shop}/skills/${made.body!.id}/copy`;
  expect((await send('POST', at, { projects: [cafe, cafe, farm, 999] })).body).toEqual({
    copied: ['Cafe'],
    kept: ['Farm'],
    full: [],
  });
  const [there] = (await send('GET', `/projects/${cafe}/skills`)).body as unknown as Skill[];
  expect(there).toMatchObject({ name: 'Release', steps: release.steps, usedBy: 'all' });
  const [mine] = (await send('GET', `/projects/${farm}/skills`)).body as unknown as Skill[];
  expect(mine!.steps).toBe('Mine');
  // Of its own project only.
  expect(
    (await send('POST', at.replace(`/${shop}/`, `/${cafe}/`), { projects: [farm] })).status,
  ).toBe(404);
});
