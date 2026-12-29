import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LAN_HEADER, REMOTE_HEADER } from '../fromOutside.js';
import { registerAccountRoutes } from './routes.js';
import { ACCOUNT_SOURCE_SCHEMA, ACCOUNTS_SCHEMA, LINKED_ACCOUNTS_SCHEMA } from './schema.js';
import { AccountService, type AccountOptions } from './service.js';

const SECRET = 'SECRET-TOKEN-do-not-show';
const PASTED = 'PASTED-CODE-abc123';

// One script stands in for both CLIs. Its behaviour comes from control files in the temp folder.
const FAKE = `
const fs = require('node:fs');
const path = require('node:path');
const [provider, control, ...rest] = process.argv.slice(2);
const args = rest[0] === '-c' ? rest.slice(2) : rest;
const home = process.env[provider === 'claude' ? 'CLAUDE_CONFIG_DIR' : 'CODEX_HOME'];
const read = (name, fallback) => {
  try { return fs.readFileSync(path.join(control, name), 'utf8'); } catch { return fallback; }
};
fs.appendFileSync(path.join(control, 'calls.log'), JSON.stringify({
  provider, args, home: home || null,
  board: process.env.PM_BOARD_TOKEN || null,
  key: process.env.ANTHROPIC_API_KEY || null,
}) + '\\n');
const state = home ? path.join(home, 'login.json') : path.join(control, 'computer-' + provider);
const login = () => { try { return JSON.parse(fs.readFileSync(state, 'utf8')); } catch { return null; } };
const save = () => {
  const who = JSON.parse(read('next', '{"email":"one@example.com","org":"org1"}'));
  fs.writeFileSync(state, JSON.stringify(who));
  if (provider === 'codex') {
    const jwt = 'x.' + Buffer.from(JSON.stringify({ email: who.email })).toString('base64url') + '.y';
    fs.writeFileSync(path.join(home, 'auth.json'), JSON.stringify({
      tokens: { id_token: jwt, account_id: who.org, access_token: '${SECRET}', refresh_token: '${SECRET}' },
    }));
  }
};
const command = args.join(' ');
if (command === 'auth status' && !home && read('broken') !== undefined) {
  process.exit(7);
} else if (command === 'auth status') {
  const who = login();
  process.stderr.write('note: ${SECRET}\\n');
  console.log(JSON.stringify(who ? { loggedIn: true, email: who.email, orgId: who.org,
    orgName: who.team || who.email + "'s Organization", subscriptionType: 'team', planTier: who.tier } : { loggedIn: false }));
  process.exit(who ? 0 : 1);
} else if (command === 'login status') {
  if (read('broken') !== undefined) process.exit(7);
  console.error(login() ? 'Logged in using ChatGPT' : 'Not logged in');
  process.exit(login() ? 0 : 1);
} else if (command === 'auth logout' || command === 'logout') {
  fs.rmSync(state, { force: true });
} else if (read('mode') === 'hang') {
  console.log('Open https://example.com/sign-in to continue ');
  setInterval(() => {}, 1000);
} else if (read('mode') === 'fail') {
  console.error('boom ${SECRET}');
  process.exit(2);
} else if (provider === 'claude') {
  process.stdout.write('\\x1b[1mIf the browser did not open, visit: https://claude.example/oauth?a=1\\x1b[0m\\n');
  process.stdout.write('Paste code here if prompted > ');
  process.stdin.once('data', (data) => {
    console.log('got ' + data);
    if (String(data).trim() === '${PASTED}') { save(); process.exit(0); }
    process.exit(1);
  });
} else {
  process.stdout.write('1. Open this link\\n   https://auth.example/device\\n2. Enter this one-time code\\n   AB12-CD34');
  setTimeout(() => process.stdout.write('E\\n'), 200);
  const wait = setInterval(() => {
    if (read('approve') !== undefined) { clearInterval(wait); save(); process.exit(0); }
  }, 20);
}
`;

let dir: string;
let db: DatabaseSync;
let service: AccountService;

const control = (name: string, value?: string) => {
  const file = path.join(dir, name);
  if (value === undefined) rmSync(file, { force: true });
  else writeFileSync(file, value);
};
const who = (email: string, org = 'org1') => control('next', JSON.stringify({ email, org }));
const calls = () =>
  readFileSync(path.join(dir, 'calls.log'), 'utf8')
    .trim()
    .split('\n')
    .map(
      (line) =>
        JSON.parse(line) as { args: string[]; home: string | null; board: unknown; key: unknown },
    );
const home = (provider: string, id: number) =>
  path.join(dir, 'data', 'accounts', provider, String(id));

function make(options: AccountOptions = {}) {
  const script = path.join(dir, 'fake.cjs');
  return new AccountService(db, path.join(dir, 'data'), {
    commands: {
      claude: [process.execPath, script, 'claude', dir],
      codex: [process.execPath, script, 'codex', dir],
    },
    ...options,
  });
}

const ended = (id: number) =>
  vi.waitFor(
    () => {
      const state = service.signInState(id);
      expect(state.ended).toBe(true);
      return state;
    },
    { timeout: 45_000, interval: 20 },
  );
const printed = (id: number) =>
  vi.waitFor(() => expect(service.signInState(id).url).not.toBeNull(), {
    timeout: 45_000,
    interval: 20,
  });

async function claude(label: string, email: string) {
  who(email);
  const { id } = service.add('claude', label);
  await service.startSignIn(id!, 'browser');
  await printed(id!);
  service.submitCode(id!, PASTED);
  await ended(id!);
  return id!;
}

const row = (id: number) =>
  db.prepare('SELECT * FROM cli_accounts WHERE id = ?').get(id) as Record<string, unknown>;

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'pb-accounts-'));
  writeFileSync(path.join(dir, 'fake.cjs'), FAKE);
  db = new DatabaseSync(':memory:');
  db.exec(
    'CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);' +
      ACCOUNTS_SCHEMA +
      LINKED_ACCOUNTS_SCHEMA +
      ACCOUNT_SOURCE_SCHEMA,
  );
  vi.stubEnv('PM_BOARD_TOKEN', 'board-token');
  vi.stubEnv('ANTHROPIC_API_KEY', 'api-key');
  vi.stubEnv('CODEX_HOME', path.join(dir, 'none'));
  service = make();
});

afterEach(async () => {
  for (const { id } of db.prepare('SELECT id FROM cli_accounts').all() as { id: number }[])
    await service.cancelSignIn(id);
  service.stop();
  db.close();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

describe('sign-in', () => {
  it('signs a Claude account in with a pasted code, in its own home', async () => {
    who('person@example.com');
    const account = service.add('claude', 'Work');
    const id = account.id!;
    expect(account.status).toBe('new');
    await service.startSignIn(id, 'browser');
    await printed(id);
    expect(service.signInState(id).url).toBe('https://claude.example/oauth?a=1');
    expect(() => service.env(id)).toThrow('not signed in');
    await expect(service.startSignIn(id, 'browser')).rejects.toMatchObject({ status: 409 });
    service.submitCode(id, PASTED);
    const state = await ended(id);
    expect(state.error).toBeNull();
    expect(row(id)).toMatchObject({ status: 'ready', email_hint: 'person@example.com' });
    expect(service.env(id)).toEqual({ CLAUDE_CONFIG_DIR: home('claude', id) });
    expect(service.env(null)).toEqual({});
    expect((await service.check(id)).team).toBe('Personal');

    const login = calls().find((c) => c.args[1] === 'login')!;
    expect(login).toMatchObject({ home: home('claude', id), board: null, key: null });
    expect(login.args).toEqual(['auth', 'login', '--claudeai']);
    const seen = JSON.stringify([row(id), state, await service.list()]);
    for (const secret of [SECRET, PASTED, 'board-token']) expect(seen).not.toContain(secret);
  });

  it('signs a Codex account in with a device code', async () => {
    who('dev@example.com', 'workspace');
    const id = service.add('codex', 'Second').id!;
    expect(readFileSync(path.join(home('codex', id), 'config.toml'), 'utf8')).toContain('"file"');
    await service.startSignIn(id, 'code');
    await vi.waitFor(() => expect(service.signInState(id).code).toBe('AB12-CD34E'), {
      timeout: 45_000,
    });
    expect(service.signInState(id).url).toBe('https://auth.example/device');
    expect(() => service.submitCode(id, 'x')).toThrow('does not take a code');
    control('approve', '');
    await ended(id);
    expect(row(id)).toMatchObject({ status: 'ready', email_hint: 'dev@example.com' });
    expect(calls().some((c) => c.args.join(' ') === 'login --device-auth')).toBe(true);
    expect(JSON.stringify([row(id), await service.list('codex')])).not.toContain(SECRET);
  });

  it('cancels, leaving a new account new', async () => {
    control('mode', 'hang');
    const id = service.add('claude', 'Work').id!;
    await service.startSignIn(id, 'browser');
    await printed(id);
    await service.cancelSignIn(id);
    expect(service.signInState(id)).toMatchObject({
      ended: true,
      error: 'The sign-in was cancelled.',
    });
    expect(row(id).status).toBe('new');
  });

  it('times out', async () => {
    control('mode', 'hang');
    service = make({ signInTimeoutMs: 400 });
    const id = service.add('claude', 'Work').id!;
    await service.startSignIn(id, 'browser');
    expect((await ended(id)).error).toContain('too long');
    expect(row(id).status).toBe('new');
  });

  it('reports a failed sign-in without the CLI output', async () => {
    control('mode', 'fail');
    const errors = vi.spyOn(console, 'error');
    const id = service.add('claude', 'Work').id!;
    await service.startSignIn(id, 'browser');
    const state = await ended(id);
    expect(state.error).toBe('The sign-in failed (exit code 2).');
    expect(JSON.stringify([state, row(id), errors.mock.calls])).not.toContain(SECRET);
    errors.mockRestore();
  });

  it('refuses the same login twice and signs the second one out', async () => {
    const first = await claude('First', 'same@example.com');
    const second = await claude('Second', 'same@example.com');
    expect(row(first).status).toBe('ready');
    expect(row(second)).toMatchObject({ status: 'signed-out', identity_hash: null });
    expect(row(second).reason).toContain('already connected as "First"');
    expect(service.signInState(second).error).toContain('already connected');
    expect(existsSync(path.join(home('claude', second), 'login.json'))).toBe(false);
    expect(calls().some((c) => c.args[1] === 'logout' && c.home === home('claude', second))).toBe(
      true,
    );
    await service.check(second);
    expect(row(second).reason).toContain('already connected');
  });

  it('refuses the login the computer already uses, but lets an account keep its own', async () => {
    control('computer-claude', JSON.stringify({ email: 'mine@example.com', org: 'org1' }));
    const id = await claude('Copy', 'mine@example.com');
    expect(row(id).reason).toContain('"This computer"');

    const other = await claude('Other', 'other@example.com');
    control('computer-claude', JSON.stringify({ email: 'other@example.com', org: 'org1' }));
    await service.check(other);
    expect(row(other).status).toBe('ready');
    // Never signed in or out on the computer's own login.
    expect(calls().filter((c) => !c.home && c.args[1] !== 'status')).toEqual([]);
  });

  it('resets a sign-in that a restart interrupted', () => {
    const id = service.add('claude', 'Work').id!;
    db.prepare("UPDATE cli_accounts SET status = 'signing-in' WHERE id = ?").run(id);
    make();
    expect(row(id).status).toBe('signed-out');
  });
});

describe('remove', () => {
  it('refuses while in use, then logs out and deletes the folder', async () => {
    let busy = true;
    service = make({ inUse: () => busy });
    const id = await claude('Work', 'a@example.com');
    await expect(service.remove(id)).rejects.toMatchObject({ status: 409 });
    expect(existsSync(home('claude', id))).toBe(true);
    busy = false;
    await service.remove(id);
    expect(existsSync(home('claude', id))).toBe(false);
    expect(row(id)).toBeUndefined();
    expect(calls().at(-1)).toMatchObject({ args: ['auth', 'logout'], home: home('claude', id) });
    // The id is not handed out again.
    expect(service.add('claude', 'Next').id).toBeGreaterThan(id);
  });

  it('does not leave a signed-out account ready when removal stops short', async () => {
    let asked = 0;
    service = make({ inUse: () => ++asked > 1 });
    const id = await claude('Work', 'a@example.com');
    await expect(service.remove(id)).rejects.toMatchObject({ status: 409 });
    expect(row(id)).toMatchObject({ status: 'signed-out', reason: 'Removal did not finish.' });
    expect(() => service.env(id)).toThrow('not signed in');
  });

  it('leaves a folder that links outside the accounts root', async () => {
    const id = service.add('claude', 'Work').id!;
    const outside = path.join(dir, 'outside');
    mkdirSync(outside);
    writeFileSync(path.join(outside, 'keep'), 'x');
    rmSync(home('claude', id), { recursive: true });
    symlinkSync(outside, home('claude', id), 'junction');
    await expect(service.remove(id)).rejects.toMatchObject({ status: 409 });
    expect(existsSync(path.join(outside, 'keep'))).toBe(true);
    expect(row(id)).toBeDefined();
    rmSync(home('claude', id), { recursive: false, force: true });
  });
});

describe('addresses', () => {
  it('reads those saved shortened again, only of the login that was saved', async () => {
    const a = await claude('A', 'ann@example.com');
    const b = await claude('B', 'bob@example.com');
    db.exec(`UPDATE cli_accounts SET email_hint = 'x***@example.com'`);
    db.prepare('UPDATE cli_accounts SET identity_hash = ? WHERE id = ?').run('another', b);
    await service.list();
    await vi.waitFor(() => expect(row(a).email_hint).toBe('ann@example.com'));
    await service['addresses'];
    expect(row(b).email_hint).toBe('x***@example.com');
  });
});

describe('teams', () => {
  it('tells the plan and the team of a login, also for one saved before that was kept', async () => {
    control(
      'next',
      JSON.stringify({ email: 'a@example.com', org: 'o', team: 'Northwind', tier: 'max_5x' }),
    );
    const { id } = service.add('claude', 'Work');
    await service.startSignIn(id!, 'browser');
    await printed(id!);
    service.submitCode(id!, PASTED);
    await ended(id!);
    db.exec('UPDATE cli_accounts SET plan = NULL, team = NULL');
    await service.list();
    await vi.waitFor(() => expect(row(id!)).toMatchObject({ plan: 'Max 5x', team: 'Northwind' }), {
      timeout: 45_000,
    });
  });
});

describe('computer login', () => {
  it('keeps the last answer when a read fails', async () => {
    control('broken', '');
    expect((await service.checkComputer('claude')).status).toBe('new');
    control('broken');
    control('computer-claude', JSON.stringify({ email: 'me@example.com', org: 'org1' }));
    expect((await service.checkComputer('claude')).status).toBe('ready');
    control('broken', '');
    expect(await service.checkComputer('claude')).toMatchObject({
      status: 'ready',
      email: 'me@example.com',
      reason: 'Could not check the Claude login.',
    });
    // Its identity is still known, so the same login is still refused.
    const id = await claude('Copy', 'me@example.com');
    expect(row(id).reason).toContain('"This computer"');
  });
});

describe('pick', () => {
  it('starts with the first that is signed in, skips avoided ones and takes one by name', async () => {
    const a = await claude('A', 'a@example.com');
    const b = await claude('B', 'b@example.com');
    const unready = service.add('claude');
    expect(unready.label).toBe('Account 2');
    expect(service.pick('claude')).toBeNull();
    expect(service.pick('claude', { pinned: b })).toBe(b);
    control('computer-claude', JSON.stringify({ email: 'me@example.com', org: 'o' }));
    await service.checkComputer('claude');
    service.setPool('claude', true);
    expect(service.inTurn('claude')).toEqual([null, a, b]);
    expect(service.pick('claude', { avoid: (id) => id === null || id === a })).toBe(b);
    expect(service.pick('claude', { avoid: () => true })).toBeNull();
    expect(service.pick('claude', { pinned: 'computer' })).toBeNull();
  });

  it('fills one login until it is nearly full, then the one that starts anew first', async () => {
    const a = await claude('A', 'a@example.com');
    const b = await claude('B', 'b@example.com');
    const c = await claude('C', 'c@example.com');
    control('computer-claude', JSON.stringify({ email: 'me@example.com', org: 'o' }));
    await service.checkComputer('claude');
    service.setPool('claude', true);
    const reading = (id: number | null, usedPercent: number, days: number) =>
      service.usage.report(id, {
        providerId: 'claude',
        asOf: new Date().toISOString(),
        source: 'test',
        windows: [
          {
            label: 'Weekly',
            usedPercent,
            windowMinutes: 10_080,
            resetsAt: new Date(Date.now() + days * 86_400_000).toISOString(),
          },
        ],
      });
    reading(null, 60, 6);
    reading(a, 10, 5);
    reading(b, 30, 2);
    // C is not known, so it comes after those that are.
    expect(service.inTurn('claude')).toEqual([null, b, a, c]);
    reading(null, 94, 6);
    expect(service.pick('claude')).toBeNull();
    reading(null, 95, 6);
    expect(service.inTurn('claude')).toEqual([b, a, c, null]);
    // It stays there, whoever starts anew meanwhile.
    reading(null, 0, 7);
    reading(a, 10, 1);
    expect(service.inTurn('claude')).toEqual([b, a, null, c]);
    const [listed] = await service.list('claude');
    expect(listed!.accounts.filter((x) => x.inUse).map((x) => x.id)).toEqual([b]);

    service.use('claude', null);
    expect(service.pick('claude')).toBeNull();
    reading(a, 97, 1);
    expect(() => service.use('claude', a)).toThrow('nearly at its limit');
    // Nothing has room: the most room first, and none is chosen for later.
    for (const [id, used] of [
      [null, 99],
      [b, 96],
      [c, 100],
    ] as const)
      reading(id, used, 3);
    expect(service.inTurn('claude')).toEqual([b, a, null, c]);
    reading(null, 0, 7);
    expect(service.pick('claude')).toBeNull();
    service.setPoolMode('claude', 'spread');
    expect(() => service.use('claude', b)).toThrow('Fill first');
  });

  it('spreads work by room left when poolMode is spread and ignores expired windows', async () => {
    const a = await claude('A', 'a@example.com');
    const b = await claude('B', 'b@example.com');
    control('computer-claude', JSON.stringify({ email: 'me@example.com', org: 'o' }));
    await service.checkComputer('claude');
    service.setPool('claude', true);
    service.setPoolMode('claude', 'spread');

    const future = new Date(Date.now() + 3600_000).toISOString();
    const past = new Date(Date.now() - 3600_000).toISOString();
    const nowIso = new Date().toISOString();
    const setReading = (id: number | null, usedPercent: number, resetsAt: string) =>
      service.usage.report(id, {
        providerId: 'claude',
        asOf: nowIso,
        source: 'test',
        windows: [{ label: '5-hour', usedPercent, windowMinutes: 300, resetsAt }],
      });
    setReading(null, 80, future); // 20% left
    setReading(a, 10, future); // 90% left
    setReading(b, 95, past); // expired -> treated as 100% left

    expect(service.inTurn('claude')).toEqual([b, a, null]);
    expect(service.pick('claude')).toBe(b);
    expect(service.pick('claude', { avoid: (id) => id === b })).toBe(a);
    expect(() => service.setPoolMode('antigravity', 'spread')).toThrow();
    const [listed] = await service.list('claude');
    expect(listed!.poolMode).toBe('spread');
  });
});

describe('routes', () => {
  it('answers signing in, codes and removal on this computer only', async () => {
    const app = new Hono().basePath('/api');
    registerAccountRoutes(app as unknown as Hono, service);
    const id = service.add('claude', 'Work').id!;
    const send = (method: string, url: string, body?: unknown, headers = {}) =>
      app.request(`/api${url}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...headers },
        body: body ? JSON.stringify(body) : undefined,
      });
    for (const header of [LAN_HEADER, REMOTE_HEADER]) {
      for (const [method, url, body] of [
        ['POST', '/accounts', { providerId: 'claude', label: 'x' }],
        ['POST', `/accounts/${id}/sign-in`, { method: 'browser' }],
        ['GET', `/accounts/${id}/sign-in`, undefined],
        ['POST', `/accounts/${id}/sign-in/code`, { code: PASTED }],
        ['DELETE', `/accounts/${id}/sign-in`, undefined],
        ['POST', `/accounts/${id}/check`, {}],
        ['DELETE', `/accounts/${id}`, undefined],
      ] as const)
        expect((await send(method, url, body, { [header]: '1' })).status).toBe(403);
    }
    expect(row(id)).toBeDefined();
    expect((await send('GET', '/accounts', undefined, { [LAN_HEADER]: '1' })).status).toBe(200);
    const bad = await send('POST', `/accounts/${id}/sign-in/code`, { code: 'a\nb' });
    expect(bad.status).toBe(400);
    expect((await send('POST', `/accounts/${id}/sign-in/code`, { code: PASTED })).status).toBe(409);
    expect((await send('DELETE', '/accounts/999')).status).toBe(404);
    expect((await send('PUT', '/accounts/pool/claude', { on: true })).status).toBe(204);
    expect((await send('PUT', '/accounts/pool-mode/claude', { mode: 'spread' })).status).toBe(204);
    expect(
      (await send('PUT', '/accounts/pool-mode/claude', { mode: 'spread' }, { [LAN_HEADER]: '1' }))
        .status,
    ).toBe(403);
    expect(
      (
        await send(
          'PUT',
          '/accounts/pool-mode/claude',
          { mode: 'spread' },
          { [REMOTE_HEADER]: '1' },
        )
      ).status,
    ).toBe(403);
    expect((await send('DELETE', `/accounts/${id}`)).status).toBe(204);
  });
});
