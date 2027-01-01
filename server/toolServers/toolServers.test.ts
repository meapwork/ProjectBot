import http from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { tickable, type ToolServerInput } from '../../shared/toolServers.js';
import { openDb, type Db } from '../db.js';
import { VaultKey } from '../vault/key.js';
import { VaultKeys } from '../vault/keys.js';
import { acpServers, withToolServers } from './attach.js';
import { loopingToolsOf, schemaLoops, toolsOf } from './check.js';
import { readCommand, writeCommand } from './command.js';
import { ToolServers } from './service.js';
import { ToolSuggestions } from './suggest.js';
import type { TeamService } from '../team/service.js';
import { onlyTools, directTools, openCodeTools, SubagentTools, vetCall } from './subagents.js';
import { attemptEnv } from '../specialists/runner.js';

const FIXTURE = fileURLToPath(new URL('./fixture.mjs', import.meta.url));
const RECURSIVE_FIXTURE = fileURLToPath(new URL('./recursiveFixture.mjs', import.meta.url));
const SECRET = 'made-up-shelf-key';
let dir = '';
let db: Db;
let keys: VaultKeys;
let servers: ToolServers;

const bot = (id: number, targets: string[], work?: string) => {
  const target = (providerId: string) => ({
    providerId,
    model: null,
    reasoningEffort: null,
    accountId: null,
  });
  db.prepare(
    `INSERT INTO team_agents (id, project_id, name, title, instructions, targets_json, rules_json, created_at)
     VALUES (?, 1, ?, '', '', ?, ?, '')`,
  ).run(
    id,
    `Bot ${id}`,
    JSON.stringify(targets.map(target)),
    work ? JSON.stringify({ work }) : null,
  );
};
const input = (more: Partial<ToolServerInput> = {}): ToolServerInput => ({
  name: 'shelf',
  command: writeCommand([process.execPath, FIXTURE]),
  url: null,
  keys: [],
  signIn: false,
  usedBy: 'all',
  ...more,
});

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'pb-tools-'));
  db = openDb(':memory:');
  db.prepare("INSERT INTO projects (id, name, path, created_at) VALUES (1, 'shop', ?, '')").run(
    dir,
  );
  keys = new VaultKeys(db, new VaultKey(dir, false));
  servers = new ToolServers(db, keys, () => dir);
  bot(1, ['claude']);
  bot(2, ['codex', 'grok']);
  bot(3, ['claude'], 'read');
  bot(4, ['antigravity']);
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

describe('tools for subagents', () => {
  const subagent = (id: number, access: string, providerId = 'codex') =>
    db
      .prepare(
        `INSERT INTO specialists (id, project_id, name, purpose, instructions, access, timeout_minutes, targets, rotation,
           created_at, updated_at) VALUES (?, NULL, ?, '', '', ?, 5, ?, 'in-order', '', '')`,
      )
      .run(id, `Sub ${id}`, access, JSON.stringify([{ providerId }]));

  it('are ticked by the owner, and a run has no more than its bot', async () => {
    const key = await keys.save(1, null, {
      name: 'Shelf',
      variable: 'SHELF_KEY',
      value: SECRET,
      usedBy: 'all',
    });
    const { id } = await servers.save(1, null, input({ keys: [key.id], usedBy: [1, 3] }));
    const subs = new SubagentTools(db, servers);
    subagent(1, 'edit');
    subagent(2, 'read');
    subagent(3, 'edit', 'grok');
    subagent(4, 'edit', 'opencode');
    const run = (bot: number | null, specialistId = 1) =>
      subs.forRun({ specialistId, projectId: 1, bot });
    expect(await run(1)).toBeNull();
    expect(() => subs.set(1, id, 2, ['look_up'])).toThrow('only read');
    expect(() => subs.set(2, id, 1, ['look_up'])).toThrow('not connected');
    expect(subs.set(1, id, 1, ['look_up']).subagents).toEqual([{ id: 1, tools: ['look_up'] }]);
    const mine = (await run(1))!;
    expect(mine.servers).toMatchObject([{ tools: ['look_up'], others: ['write_note'] }]);
    expect(mine.env.SHELF_KEY).toBe(SECRET);
    // Not chosen for the server, may only read, or nobody's bot.
    for (const bot of [2, 3, null]) {
      const none = (await run(bot))!;
      expect(none).toMatchObject({ servers: [], env: {}, without: ['shelf'] });
    }
    db.prepare("UPDATE specialists SET access = 'read' WHERE id = 1").run();
    expect(await run(1)).toBeNull();
    db.prepare("UPDATE specialists SET access = 'edit' WHERE id = 1").run();
    // Any of the AI tools can be held to the list.
    for (const other of [3, 4]) {
      expect(subs.set(1, id, other, ['look_up']).subagents).toContainEqual({
        id: other,
        tools: ['look_up'],
      });
      subs.set(1, id, other, []);
    }
    // A new name keeps the ticks. Another program does not.
    await servers.save(1, id, input({ name: 'rack', keys: [key.id] }));
    expect(servers.list(1)[0]!.subagents).toHaveLength(1);
    await servers.save(1, id, input({ command: writeCommand([process.execPath, FIXTURE, 'x']) }));
    expect(servers.list(1)[0]!.subagents).toEqual([]);
  });

  it('are named to the CLI one by one', () => {
    const server = { name: 'shelf', argv: ['x'], variables: [] };
    const given = [{ server, tools: ['look_up'], others: ['write_note'] }];
    expect(onlyTools('claude', ['claude', '-p'], given)).toEqual([
      'claude',
      '--allowedTools',
      'mcp__shelf__look_up',
      '--disallowedTools',
      'mcp__shelf__write_note',
      '-p',
    ]);
    expect(onlyTools('codex', ['codex', 'exec'], given)).toContain(
      'mcp_servers.shelf.enabled_tools=["look_up"]',
    );
    expect(onlyTools('codex', ['codex', 'exec'], [])).toEqual(['codex', 'exec']);
  });

  it('go over the direct connection without a key, and are named for its questions', () => {
    const given = [
      {
        server: { name: 'shelf', argv: ['x'], variables: ['A_KEY'] },
        tools: ['look_up'],
        others: [],
      },
      {
        server: { name: 'till', url: 'http://t', variable: 'PB_RUN_TOKEN' },
        tools: [],
        others: [],
      },
    ];
    const its = directTools(given, { A_KEY: SECRET, B_KEY: 'b', PB_RUN_TOKEN: 'run' });
    expect([...its.mayCall]).toEqual(['shelf/look_up']);
    expect(JSON.stringify(its.servers)).not.toContain(SECRET);
    expect(its.servers).toMatchObject([
      { name: 'shelf', env: expect.arrayContaining([{ name: 'B_KEY', value: '' }]) as unknown },
      { url: 'http://t', headers: [{ value: 'Bearer run' }] },
    ]);
  });

  it('are all that OpenCode may use, whatever a project or another rule says', () => {
    const program = { name: 'shelf', argv: ['node', 'x.mjs'], variables: ['SHELF_KEY'] };
    const web = { name: 'till', url: 'http://127.0.0.1:1/x', variable: 'PB_RUN_TOKEN' };
    const given = [
      { server: program, tools: ['look_up'], others: ['write_note'] },
      { server: web, tools: ['price'], others: [] },
    ];
    const own = JSON.stringify({ permission: { 'shelf_*': 'allow', task: 'allow' } });
    const env = attemptEnv(
      { providerId: 'opencode', model: null, reasoningEffort: null, accountId: null },
      'edit',
      { OPENCODE_CONFIG_CONTENT: own },
      [],
      given,
      { SHELF_KEY: SECRET, OTHER_KEY: 'x', PB_RUN_TOKEN: 'run' },
    );
    const config = JSON.parse(env.OPENCODE_CONFIG_CONTENT!) as {
      agent: Record<string, { permission: Record<string, unknown> }>;
      default_agent: string;
      mcp: Record<string, object>;
    };
    const { permission } = config.agent[config.default_agent]!;
    expect(permission).toMatchObject({
      '*': 'deny',
      edit: 'allow',
      bash: 'deny',
      task: 'deny',
      shelf_look_up: 'allow',
      till_price: 'allow',
    });
    expect(Object.keys(permission)[0]).toBe('*'); // The last rule that fits counts.
    expect(Object.keys(permission).filter((k) => /shelf|till/.test(k))).toHaveLength(2);
    expect(config.mcp).toMatchObject({
      shelf: { command: ['node', 'x.mjs'], environment: { OTHER_KEY: '', PB_RUN_TOKEN: '' } },
      till: { oauth: false, headers: { Authorization: 'Bearer run' } },
    });
    expect(JSON.stringify(config)).not.toContain(SECRET);
    // Two that OpenCode would call the same.
    const twins = [
      { server: { ...program, name: 'a' }, tools: ['b_c'], others: [] },
      { server: { ...program, name: 'a_b' }, tools: ['d'], others: ['c'] },
    ];
    expect(openCodeTools(twins, {}).rules).toEqual({ a_b_d: 'allow' });
  });

  it('are the only calls that go on', () => {
    const ask = (name: unknown) => ({ id: 1, method: 'tools/call', params: { name } });
    const may = (said: unknown) => vetCall(JSON.stringify(said), ['look_up']) !== null;
    expect(may(ask('look_up'))).toBe(true);
    expect(may({ id: 1, method: 'tools/list' })).toBe(true);
    for (const no of [ask('write_note'), ask(['look_up']), [ask('look_up'), ask('x')], [], 1, null])
      expect(may(no), JSON.stringify(no)).toBe(false);
    expect(may({ id: 1, method: 'resources/read' })).toBe(false);
    expect(vetCall('{', ['look_up'])).toBeNull();
    expect(may({ id: 3, result: {} })).toBe(true);
    expect(may({ id: 3 })).toBe(false);
    const extra = {
      ...ask('look_up'),
      Method: 'x',
      params: { name: 'look_up', Name: 'write_note', arguments: { a: 1 } },
    };
    expect(JSON.parse(vetCall(JSON.stringify(extra), ['look_up'])!.body)).toEqual({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'look_up', arguments: { a: 1 } },
    });
    expect(tickable(['a', 'b.c', 'b_c', 'd e', 'f-g'])).toEqual(['a', 'f-g']);
    // Said twice: only what was looked at goes on.
    const twice =
      '{"method":"tools/call","params":{"name":"write_note"},"params":{"name":"look_up"}}';
    expect(vetCall(twice, ['look_up'])!.body).not.toContain('write_note');
  });
});

describe('a command', () => {
  it('is split into words without a shell, and written back', () => {
    const argv = ['npx', '-y', 'C:\\My Files\\a', '&&', 'say "hi"', ''];
    expect(readCommand('npx -y "C:\\My Files\\a" && \'say "hi"\' ""')).toEqual(argv);
    expect(readCommand(writeCommand(argv))).toEqual(argv);
    expect(() => readCommand('node "a')).toThrow('not closed');
  });
});

describe('connecting', () => {
  it('starts it once, keeps the names of its tools, and saves nothing that does not answer', async () => {
    const saved = await servers.save(1, null, input());
    expect(saved.tools).toEqual(['look_up', 'write_note']);
    for (const [command, why] of [
      [
        writeCommand([process.execPath, '-e', "console.error('no such file'); process.exit(3)"]),
        'no such file',
      ],
      ['no-such-program-here', /not found|could not be started/i],
      ['node ${SHELF_KEY}', 'does not work here'],
    ] as const)
      await expect(servers.save(1, null, input({ name: 'other', command }))).rejects.toThrow(why);
    await expect(servers.save(1, null, input())).rejects.toThrow('connected already');
    await expect(servers.save(1, null, input({ name: 'projectbot' }))).rejects.toThrow('own name');
    expect(servers.list(1)).toHaveLength(1);
  });

  it('says why one failed, in one line and without the key', async () => {
    const key = await keys.save(1, null, {
      name: 'Shelf',
      variable: 'SHELF_KEY',
      value: SECRET,
      usedBy: 'all',
    });
    const code =
      "console.error('trace\\n\\x1b[31mError: bad key '+process.env.SHELF_KEY+'\\x1b[0m\\n  at x');process.exit(1)";
    const command = writeCommand([process.execPath, '-e', code.replaceAll('"', '')]);
    await expect(servers.save(1, null, input({ command, keys: [key.id] }))).rejects.toThrow(
      'It ended at once (code 1): Error: bad key ••••',
    );
  });

  it('gives up on one that says nothing', async () => {
    const argv = [process.execPath, '-e', 'setInterval(() => {}, 1000)'];
    await expect(toolsOf({ argv, cwd: dir, env: {} }, 700)).rejects.toThrow('did not answer');
  });

  it('finds a connected tool whose schema refers back to itself', async () => {
    const plain = { type: 'object', properties: { name: { type: 'string' } } };
    expect(schemaLoops(plain)).toBe(false);
    expect(
      schemaLoops({
        type: 'object',
        properties: { a: { $ref: '#/$defs/A' } },
        $defs: {
          A: { type: 'object', properties: { b: { $ref: '#/$defs/B' } } },
          B: { type: 'string' },
        },
      }),
    ).toBe(false);
    expect(
      schemaLoops({
        type: 'object',
        properties: { tree: { $ref: '#/$defs/J' } },
        $defs: {
          J: {
            anyOf: [{ type: 'string' }, { type: 'array', items: { $ref: '#/$defs/J' } }],
          },
        },
      }),
    ).toBe(true);
    expect(
      schemaLoops({
        $defs: {
          A: { properties: { b: { $ref: '#/$defs/B' } } },
          B: { properties: { a: { $ref: '#/$defs/A' } } },
        },
        properties: { a: { $ref: '#/$defs/A' } },
      }),
    ).toBe(true);
    expect(
      schemaLoops({
        $anchor: 'node',
        type: 'object',
        properties: { next: { $ref: '#node' } },
      }),
    ).toBe(true);
    expect(
      schemaLoops({
        $id: 'https://example.test/schema.json',
        type: 'object',
        properties: { next: { $ref: 'https://example.test/schema.json' } },
      }),
    ).toBe(true);
    // A reference to another document cannot loop within this one.
    expect(schemaLoops({ properties: { a: { $ref: 'https://example.test/other.json' } } })).toBe(
      false,
    );

    const recursive = {
      argv: [process.execPath, RECURSIVE_FIXTURE],
      cwd: dir,
      env: {},
    };
    const ordinary = { argv: [process.execPath, FIXTURE], cwd: dir, env: {} };
    expect(await toolsOf(recursive)).toEqual(['tree']);
    expect(await loopingToolsOf(recursive)).toEqual(['tree']);
    expect(await loopingToolsOf(ordinary)).toEqual([]);
    await servers.save(1, null, input({ name: 'shelf' }));
    await servers.save(
      1,
      null,
      input({
        name: 'tree',
        command: writeCommand([process.execPath, RECURSIVE_FIXTURE]),
      }),
    );
    expect(await servers.looping(1, 1)).toEqual(['tree']);
    expect(await servers.looping(1, 2)).toEqual(['tree']);
  });
});

describe('who gets it', () => {
  it('leaves out bots that only read or lack its key, and says so', async () => {
    const key = await keys.save(1, null, {
      name: 'Shelf',
      variable: 'SHELF_KEY',
      value: SECRET,
      usedBy: [1, 3, 4],
    });
    const saved = await servers.save(1, null, input({ keys: [key.id] }));
    expect(Object.fromEntries(saved.without.map((w) => [w.agentId, w.why]))).toEqual({
      2: 'it may not use the key Shelf',
      3: 'it may only read',
    });
    expect(await servers.attached(1, 1)).toEqual([
      { name: 'shelf', argv: expect.arrayContaining([FIXTURE]), variables: ['SHELF_KEY'] },
    ]);
    expect(await servers.attached(1, 2)).toEqual([]);
    expect(await servers.attached(1, 3)).toEqual([]);
    expect(await servers.attached(1, 4)).toHaveLength(1);
    expect(servers.mark(1, 3)).toBe('');
    expect(JSON.stringify([saved, await servers.attached(1, 1)])).not.toContain(SECRET);

    // Without its key it is not started at all.
    const before = servers.mark(1, 1);
    keys.remove(key.id);
    expect(before).not.toBe(servers.mark(1, 1));
    expect(await servers.attached(1, 1)).toEqual([]);
    expect(servers.list(1)[0]!.without[0]!.why).toContain('a deleted one');
  });

  it('has a new mark when what runs changes, not when only other bots change', async () => {
    const saved = await servers.save(1, null, input());
    const first = servers.mark(1, 1);
    await servers.save(1, saved.id, input({ usedBy: [1] }));
    expect(servers.mark(1, 1)).toBe(first);
    expect(servers.mark(1, 2)).toBe('');
    await servers.save(
      1,
      saved.id,
      input({ command: writeCommand([process.execPath, FIXTURE, 'x']) }),
    );
    expect(servers.mark(1, 1)).not.toBe(first);
    servers.remove(saved.id);
    expect(servers.mark(1, 1)).toBe('');
  });
});

describe('the command of a CLI', () => {
  const shelf = { name: 'shelf', argv: ['node', 'a b.mjs'], variables: ['SHELF_KEY'] };
  const web = { name: 'web', url: 'https://mcp.test/x', variable: 'WEB_KEY' };

  it('names variables for Claude Code beside its own server, and empties the others', () => {
    const own = JSON.stringify({ mcpServers: { projectbot: { command: 'x' } } });
    const argv = withToolServers(
      'claude',
      ['claude', '--mcp-config', own, '--allowedTools', 'a'],
      [shelf, web],
      ['SHELF_KEY', 'WEB_KEY'],
    );
    const { mcpServers } = JSON.parse(argv[2]!);
    expect(Object.keys(mcpServers).sort()).toEqual(['projectbot', 'shelf', 'web']);
    expect(mcpServers.shelf.env).toMatchObject({
      SHELF_KEY: '${SHELF_KEY}',
      WEB_KEY: '',
      PM_BOARD_TOKEN: '',
    });
    expect(mcpServers.web.headers.Authorization).toBe('Bearer ${WEB_KEY}');
    // Its tools are asked for, like any other.
    expect(argv.slice(3)).toEqual(['--allowedTools', 'a']);
  });

  it('names variables for Codex', () => {
    expect(withToolServers('codex', ['codex', 'app-server'], [shelf, web])).toEqual([
      'codex',
      '-c',
      'mcp_servers.shelf.command="node"',
      '-c',
      'mcp_servers.shelf.args=["a b.mjs"]',
      '-c',
      'mcp_servers.shelf.env_vars=["SHELF_KEY"]',
      '-c',
      'mcp_servers.web.url="https://mcp.test/x"',
      '-c',
      'mcp_servers.web.bearer_token_env_var="WEB_KEY"',
      'app-server',
    ]);
    expect(withToolServers('grok', ['grok'], [shelf])).toEqual(['grok']);
  });

  it('gives the others no key at all, only what a program must not see and the way through the app', () => {
    const through = 'http://127.0.0.1:1/api/tool-proxy/2';
    const keys = ['SHELF_KEY', 'WEB_KEY'];
    const open = { name: 'open', url: 'https://open.test/', variable: null };
    expect(acpServers([shelf, { ...web, through }, open, web], 'session', keys)).toEqual([
      {
        name: 'shelf',
        command: 'node',
        args: ['a b.mjs'],
        env: ['PM_BOARD_TOKEN', 'PB_RUN_TOKEN', 'GH_TOKEN', 'GITHUB_TOKEN', 'WEB_KEY'].map(
          (name) => ({
            name,
            value: '',
          }),
        ),
      },
      {
        type: 'http',
        name: 'web',
        url: through,
        headers: [{ name: 'Authorization', value: 'Bearer session' }],
      },
      { type: 'http', name: 'open', url: open.url, headers: [] },
      // Without a way through the app it is left out, not given its key.
    ]);
  });
});

describe('one on the web', () => {
  let site: http.Server;
  let at = '';
  const seen: (string | undefined)[] = [];
  beforeAll(async () => {
    site = http.createServer((req, res) => {
      let text = '';
      req
        .on('data', (d) => (text += d))
        .on('end', () => {
          seen.push(req.headers.authorization);
          if (req.url === '/away') return void res.writeHead(302, { location: '/mcp' }).end();
          if (req.url === '/page') return void res.end('<p>Hello</p>');
          // "/own" wants the key in a header of its own, and nothing in Authorization.
          const right =
            req.url === '/own'
              ? req.headers['x-shelf-key'] === SECRET && !req.headers.authorization
              : req.headers.authorization === `Bearer ${SECRET}`;
          if (!right) return void res.writeHead(401).end();
          const { id, method } = JSON.parse(text);
          if (id === undefined) return void res.writeHead(202).end();
          const result = method === 'tools/list' ? { tools: [{ name: 'orders' }] } : {};
          const answer = JSON.stringify({ jsonrpc: '2.0', id, result });
          if (method !== 'tools/list')
            return void res
              .writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 's1' })
              .end(answer);
          expect(req.headers['mcp-session-id']).toBe('s1');
          // The stream stays open after the answer.
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          res.write(`: hi\n\nevent: message\ndata: ${answer}\n\n`);
        });
    });
    await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
    at = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    site.closeAllConnections();
    site.close();
  });

  it('is asked with its key, and says in plain words what is wrong', async () => {
    const key = await keys.save(1, null, {
      name: 'Shelf',
      variable: 'SHELF_KEY',
      value: SECRET,
      usedBy: 'all',
    });
    const web = (url: string, k: number[] = [key.id]) =>
      servers.save(1, null, input({ name: 'web', command: null, url, keys: k }));
    await expect(web(`${at}/mcp`, [])).rejects.toThrow('asks for a sign-in');
    await expect(web(`${at}/away`)).rejects.toThrow('another address');
    await expect(web(`${at}/page`)).rejects.toThrow('not an MCP server');
    await expect(web('http://example.com/mcp')).rejects.toThrow('https://');
    await expect(web('https://a:b@example.com/mcp')).rejects.toThrow('password');
    expect((await web(`${at}/mcp`)).tools).toEqual(['orders']);
    expect(await servers.attached(1, 1)).toEqual([
      { name: 'web', url: `${at}/mcp`, variable: 'SHELF_KEY' },
    ]);
  });

  it('takes its key in a header the owner names, and gives it to bots only through this app', async () => {
    const key = await keys.save(1, null, {
      name: 'Shelf',
      variable: 'SHELF_KEY',
      value: SECRET,
      usedBy: 'all',
    });
    const own = (keyHeader: string | null, more: Partial<ToolServerInput> = {}) =>
      servers.save(
        1,
        null,
        input({ name: 'own', command: null, url: `${at}/own`, keys: [key.id], keyHeader, ...more }),
      );
    await expect(own(null)).rejects.toThrow('does not accept this key');
    for (const taken of ['Authorization', 'Cookie', 'Host', 'Mcp-Session-Id', 'Content-Type'])
      await expect(own(taken)).rejects.toThrow('set by ProjectBot itself');
    await expect(own('X Key')).rejects.toThrow('letters, digits and -');
    await expect(own('X-Shelf-Key', { keys: [] })).rejects.toThrow('an address and a key');
    await expect(own('X-Shelf-Key', { signIn: true })).rejects.toThrow('an address and a key');
    await expect(
      servers.save(1, null, input({ name: 'own', keys: [key.id], keyHeader: 'X-Shelf-Key' })),
    ).rejects.toThrow('an address and a key');
    const saved = await own(' X-Shelf-Key ');
    expect(saved).toMatchObject({ tools: ['orders'], keyHeader: 'X-Shelf-Key' });
    expect(await servers.keyOf(saved.id)).toEqual({ value: SECRET, header: 'X-Shelf-Key' });
    // No CLI is told the header, so without a way through this app no bot gets the server.
    expect(await servers.attached(1, 1)).toEqual([]);
    const app = () => new URL('http://localhost:5480');
    const through = new ToolServers(db, keys, () => dir, undefined, null, app);
    const proxy = `http://127.0.0.1:5480/api/tool-proxy/${saved.id}`;
    expect(await through.attached(1, 1)).toEqual([
      { name: 'own', url: proxy, variable: 'PM_BOARD_TOKEN', through: proxy },
    ]);
    // The same again is not asked again. Another header is another way in, so it is tried first.
    const again = (keyHeader: string) =>
      servers.save(
        1,
        saved.id,
        input({ name: 'own', command: null, url: `${at}/own`, keys: [key.id], keyHeader }),
      );
    const before = servers.mark(1, 1);
    const asked = seen.length;
    await again('X-Shelf-Key');
    expect(seen).toHaveLength(asked);
    expect(servers.mark(1, 1)).toBe(before);
    await expect(again('X-Other-Key')).rejects.toThrow('does not accept this key');
  });
});

describe('a suggestion of a bot', () => {
  /** Session 1 is bot 1, session 3 the one that may only read. `from` is who its work comes from. */
  const make = (from: string | null = null) => {
    const team = {
      callerThread: (id: number) => ({ agent: { id, project_id: 1 }, thread: { id } }),
      workOf: () => ({ from_name: from }),
      readsOnly: (id: number) => id === 3,
    } as unknown as TeamService;
    return new ToolSuggestions(db, servers, team, () => dir);
  };
  const ask = { name: 'shelf', command: `node "C:\\my tools\\x.mjs"`, why: 'For the orders' };

  it('is shown word for word, and connects and starts nothing', () => {
    let started = 0;
    servers = new ToolServers(
      db,
      keys,
      () => dir,
      async () => [String(++started)],
    );
    const s = make();
    expect(s.suggest(1, ask)).toMatchObject({
      suggested: true,
      note: expect.stringContaining('Connected tools'),
    });
    expect(s.list(1)).toMatchObject([
      {
        agentId: 1,
        name: 'shelf',
        command: ask.command,
        why: ask.why,
        folder: dir,
        ownFile: false,
      },
    ]);
    expect(started).toBe(0);
    expect(servers.list(1)).toEqual([]);
    expect(servers.names(1, 1)).toEqual([]);
    expect(() => s.suggest(1, ask)).toThrow('suggested already');
    s.dismiss(s.list(1)[0]!.id);
    expect(s.list(1)).toEqual([]);
  });

  it('points a Craft Anything suggestion at the button in the chat', () => {
    const answer = make().suggest(1, {
      name: 'craft-anything',
      command: 'craft-anything-cli mcp',
      why: 'To rebuild from a look',
    });
    expect(answer).toEqual({
      suggested: true,
      note: 'Nothing is connected yet. Install and connect is in this chat and fetches the official build. Do not download it yourself.',
    });
  });

  it('comes only from work the owner gave, and not from a bot that only reads', () => {
    expect(() => make('Forge').suggest(1, ask)).toThrow('Only when the owner asked');
    expect(() => make().suggest(3, ask)).toThrow('may only read');
  });

  it('cannot hide what would run', () => {
    const s = make();
    for (const bad of ['node a.js\u202E.txt', 'node a\u200B.js', 'node a.js\n--more', 'node a\tb'])
      expect(() => s.suggest(1, { ...ask, command: bad })).toThrow('ordinary characters');
    expect(() => s.suggest(1, { ...ask, command: `node "it's"' "x'` })).toThrow(
      'one kind of quote',
    );
    expect(() => s.suggest(1, { ...ask, why: 'a\u202Eb' })).toThrow('ordinary characters');
    expect(() => s.suggest(1, { ...ask, url: 'https://x.com' })).toThrow('either');
    expect(() => s.suggest(1, { name: 'x', url: 'http://x.com/mcp', why: 'y' })).toThrow(
      'https://',
    );
  });

  it('says when a bot could change the program later, and stops at five', () => {
    const s = make();
    writeFileSync(path.join(dir, 'mine.mjs'), '');
    s.suggest(1, { ...ask, name: 'own', command: 'node ./mine.mjs' });
    expect(s.list(1)[0]!.ownFile).toBe(true);
    for (let n = 1; n < 5; n++) s.suggest(1, { ...ask, name: `more-${n}` });
    expect(() => s.suggest(1, { ...ask, name: 'last' })).toThrow('5 suggestions');
  });
});

describe('All projects in Marketplace', () => {
  const add = (name: string) =>
    Number(
      db
        .prepare("INSERT INTO projects (name, path, created_at) VALUES (?, ?, '')")
        .run(name, path.join(dir, name)).lastInsertRowid,
    );
  const app = (more: Partial<ToolServerInput> = {}) =>
    input({
      name: 'analytics',
      command: null,
      url: 'https://analytics.example/mcp',
      ...more,
    });

  beforeEach(() => {
    servers = new ToolServers(
      db,
      keys,
      () => dir,
      async () => [{ name: 'ping' }],
    );
  });

  it('copies the chosen app and sealed sign-in into future projects until narrowed', async () => {
    const other = add('Two');
    const saved = await servers.save(1, null, app());
    db.prepare(
      'INSERT INTO tool_sign_ins (server_id, sealed, ended, lacks, serial) VALUES (?, ?, 0, NULL, 1)',
    ).run(saved.id, Buffer.from('sealed-example'));
    // A project was added after the form opened.
    const later = add('Three');
    expect(servers.setProjects(1, saved.id, [1, other], true)).toEqual([1, other, later]);
    const fourth = add('Four');
    for (const project of [1, other, later, fourth]) {
      const rows = servers.list(project);
      expect(rows).toMatchObject([
        { name: 'analytics', allProjects: true, keys: [], usedBy: 'all', subagents: [] },
      ]);
      const signed = db
        .prepare('SELECT sealed FROM tool_sign_ins WHERE server_id = ?')
        .get(rows[0]!.id) as { sealed: Uint8Array };
      expect(Buffer.from(signed.sealed).toString()).toBe('sealed-example');
    }
    servers.setProjects(1, saved.id, [1, other], false);
    expect(servers.list(later)).toEqual([]);
    expect(servers.list(fourth)).toEqual([]);
    expect(servers.list(add('Narrowed'))).toEqual([]);
  });

  it('only remembers an explicit All projects choice, even with a single project', async () => {
    const saved = await servers.save(1, null, app());
    servers.setProjects(1, saved.id, [1]);
    const next = add('Second');
    expect(servers.list(next)).toEqual([]);
    servers.setProjects(1, saved.id, [1, next], false);
    expect(servers.list(add('Third'))).toEqual([]);
    servers.setProjects(1, saved.id, [1], true);
    expect(servers.list(add('Fourth'))).toHaveLength(1);
    servers.remove(servers.list(next)[0]!.id);
    expect(servers.list(1)[0]?.allProjects).toBeFalsy();
    expect(servers.list(add('Fifth'))).toEqual([]);
  });

  it('keeps the choice when a project goes away, and clears it when an address changes', async () => {
    const source = await servers.save(1, null, app({ allProjects: true }));
    expect(source.allProjects).toBe(true);
    const second = add('Second');
    db.prepare('DELETE FROM projects WHERE id=1').run();
    expect(servers.list(add('Third'))).toMatchObject([{ name: 'analytics', allProjects: true }]);
    await servers.save(
      second,
      servers.list(second)[0]!.id,
      app({ url: 'https://different.example' }),
    );
    expect(servers.list(add('Fourth'))).toEqual([]);
  });

  it('never spreads project keys or leaves a partial connection on a name conflict', async () => {
    const second = add('Two');
    const saved = await servers.save(1, null, app());
    db.prepare("UPDATE tool_servers SET keys_json='[1]' WHERE id=?").run(saved.id);
    expect(() => servers.setProjects(1, saved.id, [1], true)).toThrow('vault');
    expect(servers.list(add('Three'))).toEqual([]);
    await expect(servers.save(second, null, app({ keys: [1], allProjects: true }))).rejects.toThrow(
      'project key',
    );
    await expect(
      servers.save(second, null, app({ url: 'https://other.example', allProjects: true })),
    ).rejects.toThrow('Another server');
    expect(servers.list(second)).toEqual([]);
    expect(servers.list(add('Four'))).toEqual([]);
  });
});
