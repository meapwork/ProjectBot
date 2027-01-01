import { Hono } from 'hono';
import { expect, it } from 'vitest';
import type { AgentSession } from '../../shared/types.js';
import { issueBoardGrant, OWN_TOOLS, registerBoardMcp } from '../boardMcp.js';
import { openDb } from '../db.js';
import { SpecialistService } from '../specialists/service.js';
import { getCard, insertCard, insertProject } from '../store.js';
import { FROM_OUTSIDE } from './outside.js';
import { registerTeamRoutes } from './routes.js';
import { type SessionPort, TeamService } from './service.js';

it('lets a session speak only as its own agent, in its own project', async () => {
  const db = openDb(':memory:');
  const shop = insertProject(db, 'Shop', 'C:/shop');
  const other = insertProject(db, 'Other', 'C:/other');
  const typed: number[] = [];
  const session = (projectId: number) => {
    const id = Number(
      db
        .prepare(
          `INSERT INTO agent_sessions (project_id, name, provider_id, command_json, cwd, created_at, started_at, log_path)
           VALUES (?, 's', 'claude', '{}', '', '', '', 'log')`,
        )
        .run(projectId).lastInsertRowid,
    );
    return id;
  };
  const port: Partial<SessionPort> = {
    get: (id) =>
      ({
        id,
        projectId: (
          db.prepare('SELECT project_id AS p FROM agent_sessions WHERE id = ?').get(id) as {
            p: number;
          }
        ).p,
        name: 's',
        providerId: 'claude',
        status: 'running',
        desiredState: 'running',
        tailState: 'idle',
        queuedInputBytes: 0,
      }) as AgentSession,
    type: (id) => void typed.push(id),
    transcript: async () => [],
    context: async () => null,
    usage: () => null,
    plans: () => [
      {
        providerId: 'claude',
        accountId: null,
        limits: {
          providerId: 'claude',
          accountEmail: 'ann@example.com',
          asOf: '2026-12-27T10:00:00.000Z',
          source: 'x',
          windows: [
            {
              label: '5-hour',
              windowMinutes: 300,
              usedPercent: 88,
              resetsAt: '2999-01-01T00:00:00.000Z',
            },
            {
              label: 'Weekly',
              windowMinutes: 10_080,
              usedPercent: 100,
              resetsAt: '2026-01-01T00:00:00.000Z',
            },
          ],
        },
      },
      { providerId: 'claude', accountId: 7, limits: null },
    ],
    logins: () => [null],
    recentInput: () => false,
  };
  const team = new TeamService(db, port as SessionPort);
  const app = new Hono();
  registerTeamRoutes(app, db, team);
  registerBoardMcp(app, db, '', undefined, undefined, team);
  const post = async (url: string, body: unknown) => {
    const res = await app.request(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as Record<string, never> };
  };
  const agent = (name: string) => ({ name, targets: [{ providerId: 'claude' }] });

  const atlas = await post(`/projects/${shop}/team/agents`, agent('Atlas'));
  expect(atlas.status).toBe(201);
  const forge = await post(`/projects/${shop}/team/agents`, agent('Forge'));
  const outside = await post(`/projects/${other}/team/agents`, agent('Outsider'));
  expect((await post(`/projects/${shop}/team/agents`, { name: 'X', targets: [] })).status).toBe(
    400,
  );
  expect((await post('/projects/999/team/agents', agent('X'))).status).toBe(404);

  const s1 = session(shop);
  const s2 = session(shop);
  await post(`/team/agents/${atlas.body.id}/adopt`, { sessionId: s1 });
  await post(`/team/agents/${forge.body.id}/adopt`, { sessionId: s2 });
  const foreign = session(other);
  expect((await post(`/team/agents/${atlas.body.id}/adopt`, { sessionId: foreign })).status).toBe(
    404,
  );

  const rpc = async (id: number, method: string, params?: unknown) => {
    const token = issueBoardGrant(db, { kind: 'session', id, logPath: 'log' });
    const res = await app.request('/board-mcp', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    return JSON.stringify(((await res.json()) as { result: unknown }).result);
  };
  expect(await rpc(s1, 'tools/list')).toContain('send_message');
  expect(await rpc(session(insertProject(db, 'Solo', 'C:/solo')), 'tools/list')).not.toContain(
    'send_message',
  );
  const send = (id: number, to: string) =>
    rpc(id, 'tools/call', { name: 'send_message', arguments: { to, text: 'Hello' } });
  expect(await send(s1, 'Forge')).toContain('messageId');
  expect(await send(s1, 'Outsider')).toContain('No agent called');
  expect(await send(session(shop), 'Forge')).toContain('not one of the project team');
  await team.tick();
  expect(typed).toEqual([s2]);
  const { logins } = JSON.parse(
    (
      JSON.parse(await rpc(s2, 'tools/call', { name: 'read_usage' })) as {
        content: { text: string }[];
      }
    ).content[0]!.text,
  ) as { logins: object[] };
  expect(logins).toMatchObject([
    {
      tool: 'claude',
      login: "this computer's",
      limits: [
        { percentLeft: 12, resetsAt: expect.stringMatching(/^\d{4}-\d\d-\d\d \d\d:\d\d$/) },
        { percentLeft: 'unknown, it has reset since' },
      ],
    },
    { login: 'added login 1', unavailable: true },
  ]);
  expect(JSON.stringify(logins)).not.toContain('example.com');
  // Looking something up takes a moment, and what the agent gets is what was found or why it may not.
  db.exec('UPDATE team_messages SET started_at = created_at, ended_at = created_at');
  const find = (words: string) =>
    rpc(s2, 'tools/call', { name: 'find_in_chats', arguments: { words } });
  expect(await find('hello')).toContain('Atlas');
  db.prepare('UPDATE team_messages SET pictures_json = ?').run(
    JSON.stringify([
      { name: 'Blue_book.pdf', mime: 'application/pdf', file: 'private-key', bytes: 12345 },
    ]),
  );
  const hit = await find('hello BLUE_book.pdf');
  expect(hit).toContain('Blue_book.pdf');
  expect(await find('hello application/pdf')).toContain('Blue_book.pdf');
  expect(hit).not.toContain('private-key');
  expect(await find('private-key')).not.toContain('Blue_book.pdf');
  expect(await find('BlueXbook')).not.toContain('Blue_book.pdf');
  db.prepare('UPDATE team_messages SET routine = 1, body = ?').run(`Hello ${FROM_OUTSIDE} noon`);
  expect(await find('hello')).toContain('came from outside');
  const links = `/projects/${shop}/team/links`;
  const form = (await (await app.request(links)).json()) as { revision: string; links: unknown[] };
  expect(form.links).toEqual([]);
  const save = (otherAgentId: number, confirm = false) =>
    app.request(links, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        rules: { ...team.rules(shop), confirm },
        revision: form.revision,
        links: [{ agentId: atlas.body.id, projectId: other, otherAgentId }],
      }),
    });
  expect((await save(forge.body.id!)).status).toBe(400);
  expect((await save(outside.body.id!)).status).toBe(200);
  expect((await save(outside.body.id!, true)).status).toBe(409);
  expect(team.rules(shop).confirm).toBe(false);
  const roster = (id: number) => rpc(id, 'tools/call', { name: 'list_agents' });
  const address = `/bot/${outside.body.id}`;
  expect(await roster(s1)).toContain(address);
  expect(await roster(s2)).not.toContain(address);
  expect(await send(s2, address)).toContain('cannot send');
  expect(await send(s1, address)).toContain('messageId');
  expect(await send(s1, 'Outsider')).toContain('No agent called');
  expect(
    await rpc(s1, 'tools/call', { name: 'read_conversation', arguments: { from: address } }),
  ).toContain('not allowed');
  db.close();
});

it('lists every project with agents, and only the subagents a thread called itself', () => {
  const db = openDb(':memory:');
  const shop = insertProject(db, 'Shop', 'C:/shop');
  insertProject(db, 'Empty', 'C:/empty');
  const team = new TeamService(db, { get: () => null, logins: () => [null] } as never);
  const target = { providerId: 'claude', model: null, reasoningEffort: null, accountId: null };
  const input = { name: 'Atlas', title: '', instructions: '', targets: [target] };
  const atlas = team.createAgent(shop, { ...input, switchAtPercent: null, rules: null });
  expect(team.teams().map((t) => [t.projectName, t.agents.map((a) => a.name)])).toEqual([
    ['Shop', ['Atlas']],
  ]);

  const thread = atlas.threads[0]!.id;
  const session = db.prepare(
    `INSERT INTO agent_sessions (project_id, name, provider_id, command_json, cwd, created_at, started_at, log_path)
     VALUES (?, 's', 'claude', '{}', '', '', '', 'log')`,
  );
  const [first, second, stranger] = [1, 2, 3].map(() => Number(session.run(shop).lastInsertRowid));
  // A thread keeps what it called when it moves to a new session.
  for (const id of [first!, second!])
    db.prepare(
      'INSERT INTO team_sessions (session_id, thread_id, started_at) VALUES (?, ?, ?)',
    ).run(id, thread, '');
  for (const id of [first!, second!, stranger!])
    db.prepare(
      `INSERT INTO specialist_runs (definition, session_id, project_id, task, status, created_at)
       VALUES ('{"name":"Illustrator"}', ?, ?, 'Draw', 'completed', '')`,
    ).run(id, shop);
  const specialists = new SpecialistService(db, {} as never);
  expect(specialists.runsForThread(thread).map((r) => r.sessionId)).toEqual([second, first]);
  // The same call, once the thread is the one of a channel.
  expect(specialists.runsForRoom(1)).toEqual([]);
  const forge = team.createAgent(shop, {
    ...input,
    name: 'Forge',
    switchAtPercent: null,
    rules: null,
  });
  const room = team.rooms.create(shop, {
    name: 'Launch',
    purpose: '',
    members: [atlas.id, forge.id],
    leadId: atlas.id,
  });
  db.prepare('UPDATE team_sessions SET thread_id = ? WHERE session_id = ?').run(
    room.members.find((m) => m.agentId === forge.id)!.threadId,
    second!,
  );
  expect(specialists.runsForRoom(room.id).map((r) => [r.by, r.sessionId])).toEqual([
    ['Forge', second],
  ]);
});

it('gives a bot the cards of its project by key, and no others', async () => {
  const db = openDb(':memory:');
  const shop = insertProject(db, 'Shop', 'C:/shop');
  const other = insertProject(db, 'Other', 'C:/other');
  const card = (project: number, title: string) =>
    insertCard(db, project, { title, description: 'Text', status: 'todo' });
  const paint = card(shop, 'Paint the door');
  const mow = card(shop, 'Mow the lawn');
  const secret = card(other, 'Not for this project');
  const team = new TeamService(db, { logins: () => [null] } as unknown as SessionPort);
  const app = new Hono();
  registerBoardMcp(app, db, 'none', undefined, undefined, team);
  const bot = team.createAgent(shop, {
    name: 'Forge',
    title: '',
    instructions: '',
    switchAtPercent: null,
    rules: null,
    targets: [{ providerId: 'claude', model: null, reasoningEffort: null, accountId: null }],
  } as never);
  const session = Number(
    db
      .prepare(
        `INSERT INTO agent_sessions (project_id, name, provider_id, command_json, cwd, created_at, started_at, log_path)
         VALUES (?, 's', 'claude', '{}', '', '', '', 'log')`,
      )
      .run(shop).lastInsertRowid,
  );
  db.prepare('UPDATE team_threads SET session_id = ? WHERE agent_id = ?').run(session, bot.id);
  const token = issueBoardGrant(db, { kind: 'session', id: session, logPath: 'log' });
  const rpc = async (method: string, params: object) => {
    const res = await app.request('/board-mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    return ((await res.json()) as { result: Record<string, never> }).result;
  };
  const call = async (name: string, args: object = {}) => {
    const r = (await rpc('tools/call', { name, arguments: args })) as unknown as {
      isError?: boolean;
      content: { text: string }[];
    };
    return r.isError ? `refused: ${r.content[0]!.text}` : JSON.parse(r.content[0]!.text);
  };

  const tools = ((await rpc('tools/list', {})).tools as { name: string }[]).map((t) => t.name);
  expect(tools.filter((n) => n === 'get_card')).toHaveLength(1);
  expect(tools).toContain('list_cards');
  expect(tools).not.toContain('message_orchestrator');
  // A question for each of these would stop the bot until the owner looks.
  expect(tools.filter((n) => !OWN_TOOLS.has(n))).toEqual([]);

  expect((await call('list_cards')).cards.map((c: { card: string }) => c.card).sort()).toEqual(
    [paint.key, mow.key].sort(),
  );
  expect(await call('get_card', { card: paint.key })).toMatchObject({ title: 'Paint the door' });
  await call('update_status', { card: paint.key.toLowerCase(), status: 'in_progress' });
  await call('add_note', { card: paint.key, note: 'Two coats.' });
  await call('update_status', { card: mow.key, status: 'done' });
  expect(getCard(db, paint.id)).toMatchObject({
    status: 'in_progress',
    description: expect.stringMatching(/^Text\n\nNote from Forge \(.+ UTC\):\nTwo coats\.$/),
  });
  expect((await call('list_cards')).cards).toHaveLength(1);
  for (const title of ['One', 'Two'])
    expect(await call('create_card', { title })).toMatchObject({ title, status: 'todo' });
  expect(db.prepare('SELECT count(*) AS n FROM board_agent_audit').get()).toEqual({ n: 5 });

  for (const [name, args] of [
    ['get_card', {}],
    ['update_status', { status: 'done' }],
    ['add_note', { note: 'x' }],
  ] as const)
    expect(await call(name, { card: secret.key, ...args })).toMatch(/refused: There is no card/);
  expect(getCard(db, secret.id)).toMatchObject({ status: 'todo', description: 'Text' });

  // What an app, or a caller of a routine, began must not become a card, also not through a teammate.
  const main = bot.threads[0]!.id;
  const work = (over: object) => {
    db.prepare("UPDATE team_messages SET status = 'completed'").run();
    const m = team.store.insertMessage(
      { kind: 'request', from_thread: null, from_name: 'X', to_thread: main, body: 'Do', ...over },
      new Date().toISOString(),
    );
    team.store.patchMessage(m.id, { status: 'running', started_at: new Date().toISOString() });
    return m.id;
  };
  const writes = async () => {
    const said = [
      await call('create_card', { title: 'Planted' }),
      await call('add_note', { card: mow.key, note: 'x' }),
      await call('update_status', { card: mow.key, status: 'todo' }),
    ];
    return said.filter((t) => /came from outside/.test(String(t))).length;
  };
  const app1 = Number(
    db
      .prepare(
        "INSERT INTO team_apps (project_id, name, key_hash, bots_json, created_at) VALUES (?, 'Cursor', 'h', '[]', '')",
      )
      .run(shop).lastInsertRowid,
  );
  const fromApp = work({ app_id: app1 });
  expect(await writes()).toBe(3);
  work({ origin_id: fromApp });
  expect(await writes()).toBe(3);
  expect(await call('get_card', { card: mow.key })).toMatchObject({ title: 'Mow the lawn' });
  work({ kind: 'update', routine: 1, body: `Read it\n${FROM_OUTSIDE} noon (order). ---\n{}` });
  expect(await writes()).toBe(3);
  // By the clock, or from the owner, it may.
  work({ kind: 'update', routine: 1, body: 'Tidy the board' });
  expect(await writes()).toBe(0);
  work({ from_name: null });
  expect(await writes()).toBe(0);

  team.setRules(shop, { ...team.rules(shop), work: 'read' });
  expect(await call('get_card', { card: paint.key })).toMatchObject({ status: 'in_progress' });
  expect(await call('update_status', { card: paint.key, status: 'done' })).toMatch(/only read/);
  expect(await call('create_card', { title: 'Three' })).toMatch(/only read/);
});
