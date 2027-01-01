import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { spawnStructured } from '../agents/structured/proc.js';
import { setPermissions } from '../agents/permissions.js';
import * as providers from '../agents/providers.js';
import { AgentSupervisor } from '../agents/supervisor.js';
import { openDb, type Db } from '../db.js';
import { insertProject } from '../store.js';
import { refuseTerminal } from '../agents/supervisor.js';
import { VaultKey } from '../vault/key.js';
import { API_KEYS, askApiKey, KEY_LOGIN, type KeyAnswer } from './apiKeys.js';
import { run } from './process.js';
import { AccountService } from './service.js';

// Listing accounts also checks the computer's own login. Never start a real CLI here.
vi.mock('./process.js', () => ({
  run: vi.fn(async () => {
    throw new Error('No installed CLI in this test');
  }),
}));

const KEY = 'fake-api-key-one';
const TOOLS = ['claude', 'codex', 'antigravity', 'grok'];

let dir: string;
let db: Db;
let service: AccountService;
let answer: KeyAnswer;
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'pb-api-keys-'));
  db = openDb(dir);
  vi.mocked(run).mockClear();
  answer = { ok: true };
  service = new AccountService(db, dir, {
    key: new VaultKey(dir, false),
    foundFolder: path.join(dir, 'none'),
    askApiKey: async () => answer,
    look: {
      antigravity: () => ({ signedIn: false }),
      grok: () => ({ signedIn: false }),
    },
  });
});
afterEach(() => {
  service.stop();
  db.close();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const everyFile = (at: string): string[] =>
  readdirSync(at, { withFileTypes: true }).flatMap((f) =>
    f.isDirectory() ? everyFile(path.join(at, f.name)) : [path.join(at, f.name)],
  );

describe('an account that is an API key', () => {
  it.each(TOOLS)('has a folder of its own, and %s gets the key only at a start', async (tool) => {
    const account = await service.saveKey({ providerId: tool }, KEY);
    expect(account).toMatchObject({ label: 'Account 2', status: 'ready', apiKey: true });
    expect(existsSync(service.homeOf(account.id!).home)).toBe(true);
    const saved = JSON.stringify([await service.list(tool), service.env(account.id)]);
    expect(saved).not.toContain(KEY);
    // Only the computer login can need a status command. A key has no CLI login to inspect.
    expect(run).toHaveBeenCalledTimes(tool === 'claude' || tool === 'codex' ? 1 : 0);
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    for (const file of everyFile(dir)) expect(readFileSync(file, 'latin1')).not.toContain(KEY);
    const { variable } = API_KEYS[tool]!;
    expect(await service.withKey(account.id!, { A: '1' })).toEqual({
      A: '1',
      [variable]: KEY,
      [KEY_LOGIN]: variable,
    });
    const { home } = service.homeOf(account.id!);
    await service.remove(account.id!);
    expect(existsSync(home)).toBe(false);
  });

  it('is never taken by itself, in either way of the pool', async () => {
    const key = (await service.saveKey({ providerId: 'claude' }, KEY)).id!;
    const login = service.add('claude').id!;
    db.prepare("UPDATE cli_accounts SET status = 'ready' WHERE id = ?").run(login);
    service.setPool('claude', true);
    for (const mode of ['order', 'spread'] as const) {
      service.setPoolMode('claude', mode);
      expect(service.inTurn('claude')).toEqual([null, login]);
      // With every login used up it is still not the way out.
      expect(service.pick('claude', { avoid: (id) => id !== key })).toBeUndefined();
      expect(() => service.setPoolMember('claude', key, true)).toThrow('cannot join');
    }
    service.setPoolMode('claude', 'order');
    expect(() => service.use('claude', key)).toThrow('not in the pool');
    expect(service.plans().map((p) => p.accountId)).not.toContain(key);
    // Named by the owner it is used.
    expect(service.pick('claude', { pinned: key })).toBe(key);
    expect(service.env(key)).toEqual({ CLAUDE_CONFIG_DIR: service.homeOf(key).home });
  });

  it('takes a new key and no sign-in, and a login takes no key', async () => {
    const key = (await service.saveKey({ providerId: 'claude' }, KEY)).id!;
    await expect(service.startSignIn(key, 'browser')).rejects.toThrow('is a key');
    await service.saveKey(key, 'fake-api-key-two');
    expect((await service.withKey(key, {})).ANTHROPIC_API_KEY).toBe('fake-api-key-two');
    const login = service.add('claude').id!;
    await expect(service.saveKey(login, KEY)).rejects.toThrow('does not take a key');
    expect(await service.withKey(login, { A: '1' })).toEqual({ A: '1' });
  });

  it('ends only when its provider says that it is no key', async () => {
    const id = (await service.saveKey({ providerId: 'grok' }, KEY)).id!;
    answer = { error: 'The provider of Grok could not be reached' };
    expect(await service.check(id)).toMatchObject({ status: 'ready' });
    answer = { error: 'The provider of Grok does not accept this key', refused: true };
    service.refused(id);
    await expect
      .poll(async () => (await service.list('grok'))[0]!.accounts[1]!.status)
      .toBe('signed-out');
    answer = { ok: true };
    expect(await service.refreshUsage('grok', id)).toMatchObject({
      status: 'ready',
      usage: null,
      usageError: null,
    });
  });
});

describe('asking a provider about a key', () => {
  let server: Server;
  let reply: [number, string];
  let url: string;
  const heard: Record<string, unknown>[] = [];
  beforeEach(async () => {
    heard.length = 0;
    server = createServer((req, res) => {
      heard.push(req.headers);
      res.writeHead(reply[0], { 'Content-Type': 'application/json' }).end(reply[1]);
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  });
  afterEach(() => void server.close());

  it('takes only a clear no for one', async () => {
    const said = async (status: number, text = '{}') => {
      reply = [status, text];
      return askApiKey('grok', 'Grok', KEY, url);
    };
    for (const status of [200, 403, 429]) expect(await said(status)).toEqual({ ok: true });
    expect(await said(401)).toMatchObject({ refused: true });
    // As xAI and Google answer.
    expect(await said(400, '{"error":"Incorrect API key provided."}')).toMatchObject({
      refused: true,
    });
    for (const status of [400, 500, 503]) {
      const answer = await said(status);
      expect(answer).toHaveProperty('error');
      expect(answer).not.toHaveProperty('refused');
      expect(JSON.stringify(answer)).not.toContain(KEY);
    }
    expect(heard[0]).toMatchObject({ authorization: `Bearer ${KEY}` });
  });

  it('says when it cannot be reached', async () => {
    server.close();
    server.closeAllConnections();
    expect(await askApiKey('claude', 'Claude', KEY, 'http://127.0.0.1:1/')).toEqual({
      error: 'The provider of Claude could not be reached',
    });
  });
});

it('reaches the CLI of a session, and another key in the environment does not', async () => {
  vi.stubEnv('ANTHROPIC_API_KEY', 'fake-from-outside');
  const health = vi.spyOn(providers, 'providerBroken').mockResolvedValue(null);
  const supervisor = new AgentSupervisor(db, path.join(dir, 'logs'), { dataDir: dir });
  supervisor.useAccounts(service);
  setPermissions(db, { global: 'cli', providers: { claude: 'cli' } });
  try {
    await supervisor.ready;
    const id = (await service.saveKey({ providerId: 'claude' }, KEY)).id!;
    const script = path.join(dir, 'fake.cjs');
    // Not the key itself: what it prints is kept in a log.
    writeFileSync(
      script,
      `console.log('own=' + (process.env.ANTHROPIC_API_KEY === ['fake', 'api', 'key', 'one'].join('-')));
       setInterval(() => {}, 1000);`,
    );
    const now = new Date().toISOString();
    const session = Number(
      db
        .prepare(
          `INSERT INTO agent_sessions
             (project_id, name, provider_id, command_json, cwd, status, desired_state,
              supervise, terminal, created_at, started_at, log_path)
           VALUES (?, 'Work', 'claude', ?, ?, 'dead', 'stopped', 1, 'pipe', ?, ?, ?)`,
        )
        .run(
          insertProject(db, 'Shop', dir),
          JSON.stringify({
            command: [process.execPath, script],
            env: service.env(id),
            accountId: id,
          }),
          dir,
          now,
          now,
          path.join(dir, 'session.log'),
        ).lastInsertRowid,
    );
    await supervisor.startSession(session);
    await vi.waitFor(
      () => expect(supervisor.readSessionOutput(session, 0)?.data).toContain('own=true'),
      { timeout: 10_000 },
    );
    await supervisor.stopSession(session);
    await vi.waitFor(() => expect(supervisor.getSession(session)?.status).not.toBe('running'), {
      timeout: 10_000,
    });
    expect(JSON.stringify(db.prepare('SELECT * FROM agent_sessions').all())).not.toContain(KEY);
  } finally {
    await supervisor.shutdown();
    health.mockRestore();
  }
});

it('hands Codex the key over the connection, and not to the commands it runs', async () => {
  const id = (await service.saveKey({ providerId: 'codex' }, KEY)).id!;
  const script = path.join(dir, 'codex.cjs');
  const heard = path.join(dir, 'heard.json');
  writeFileSync(
    script,
    `const got = { env: process.env.CODEX_API_KEY || null, args: process.argv.slice(2), calls: [] };
     require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
       const m = JSON.parse(line);
       got.calls.push([m.method, m.params && m.params.apiKey]);
       if (m.id) console.log(JSON.stringify({ id: m.id, result: { thread: { id: 't1' } } }));
       if (m.method === 'thread/start') {
         require('node:fs').writeFileSync(${JSON.stringify(heard)}, JSON.stringify(got));
         process.exit(0);
       }
     });`,
  );
  const env = await service.withKey(id, { ...process.env } as Record<string, string>);
  spawnStructured(
    'codex',
    [process.execPath, script, '-c', 'cli_auth_credentials_store="file"'],
    { cwd: dir, env },
    { resume: null, model: null, effort: null, sandbox: null, approval: null },
    { changed: () => undefined, conversation: () => undefined },
  );
  await expect.poll(() => existsSync(heard), { timeout: 10_000 }).toBe(true);
  const got = JSON.parse(readFileSync(heard, 'utf8')) as { calls: unknown[] };
  expect(got).toMatchObject({
    env: null,
    args: ['-c', 'cli_auth_credentials_store="ephemeral"'],
  });
  expect(got.calls).toEqual([
    ['initialize', null],
    ['initialized', null],
    ['account/login/start', KEY],
    ['thread/start', null],
  ]);
});

it('keeps a key out of the terminals of Claude Code and Codex, which ask about it or write it down', () => {
  for (const tool of ['claude', 'codex']) {
    expect(() => refuseTerminal(tool, true)).toThrow('does not run on an API key');
    expect(() => refuseTerminal(tool)).not.toThrow();
  }
  expect(() => refuseTerminal('grok', true)).not.toThrow();
});

it('saves a local-only API key (Muse) without calling an HTTP endpoint', async () => {
  const fetchSpy = vi.spyOn(globalThis, 'fetch');
  try {
    expect(await askApiKey('muse', 'Muse', 'meta-test-key')).toEqual({ ok: true });
    expect(fetchSpy).not.toHaveBeenCalled();
    const list = await service.list('muse');
    expect(list[0]).toMatchObject({ providerId: 'muse', takesKey: true, keyLocalOnly: true });
  } finally {
    fetchSpy.mockRestore();
  }
});
