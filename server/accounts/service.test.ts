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
import type { SignInState, SignInTarget } from '../../shared/accounts.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LAN_HEADER, REMOTE_HEADER } from '../fromOutside.js';
import { registerAccountRoutes } from './routes.js';
import { codexIdentity } from './drivers.js';
import { repairTeamSchema } from '../team/schema.js';
import { ACCOUNT_SOURCE_SCHEMA, ACCOUNTS_SCHEMA, LINKED_ACCOUNTS_SCHEMA } from './schema.js';
import { AccountService, type AccountOptions } from './service.js';

const SECRET = 'SECRET-TOKEN-do-not-show';
const PASTED = 'PASTED-CODE-abc123';

// One script stands in for the CLIs. Its behaviour comes from control files in the temp folder.
const FAKE = `
const fs = require('node:fs');
const path = require('node:path');
const [provider, control, ...rest] = process.argv.slice(2);
const args = rest[0] === '-c' ? rest.slice(2) : rest;
const museHome = process.env.HOME?.startsWith(control + path.sep) ? process.env.HOME : null;
const home = provider === 'muse' ? museHome : process.env[provider === 'claude' ? 'CLAUDE_CONFIG_DIR' : 'CODEX_HOME'];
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
if (provider === 'muse' && home && (process.env.META_API_KEY || process.env.MUSE_API_KEY))
  process.exit(1);
if (provider === 'muse' && command === 'usage --json') {
  if (read('no-usage')) process.exit(1);
  console.log(JSON.stringify(login() ? { allowance: { tier: 'team',
    window: { usedPercent: 33 }, weekly: { usedPercent: 41 } } } : { reason: 'not logged in' }));
} else if (provider === 'muse' && args[0] === 'serve') {
  if (read('no-msp')) process.exit(2);
  const profile = path.basename(path.resolve(process.env.XDG_DATA_HOME || control, '..', '..'));
  let experimental = false;
  require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
    const { id, method, params } = JSON.parse(line);
    if (method === 'initialize') {
      experimental = !!params.capabilities?.experimentalApi;
      console.log(JSON.stringify({ id, result: {} }));
    }
    if (method === 'account/read') console.log(JSON.stringify({ id, result: experimental
      ? { state: read('muse-state', login() ? 'accountLogin' : 'loggedOut'), label: login()?.email } : {} }));
    if (method === 'model/list') console.log(JSON.stringify({ id, result: experimental ? {} : {
      providerId: 'meta',
      models: ['muse-common', 'muse-' + profile].map(modelId => ({ providerId: 'meta', modelId })),
    } }));
  });
} else if (args.includes('--no-session-persistence') || command === 'app-server') {
  const name = home ? path.basename(home) : 'own';
  const lines = require('node:readline').createInterface({input:process.stdin});
  lines.on('line', line => {
    const request = JSON.parse(line);
    if (provider === 'claude') {
      console.log(JSON.stringify({ type: 'control_response', response: { request_id: request.request_id,
        response: { models: [{ value: 'shared' }, { value: 'model-' + name }] } } }));
    } else if (request.id === 1) console.log(JSON.stringify({id:1,result:{}}));
    else if (request.id === 2) console.log(JSON.stringify({id:2,result:{data:[
      {model: rest[1] === 'cli_auth_credentials_store="file"' ? 'model-' + name : 'wrong-store'}
    ]}}));
  });
} else if (command === 'auth status' && !home && read('broken') !== undefined) {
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
  if (read('logout-fails') !== undefined) process.exit(1);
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
      muse: [process.execPath, script, 'muse', dir],
      opencode: [process.execPath, '-e', 'console.log("0 credentials")'],
    },
    look: { antigravity: () => ({ signedIn: false }), grok: () => ({ signedIn: false }) },
    foundFolder: path.join(dir, 'none'),
    readCodexWorkspace: async () => null,
    ...options,
  });
}

const ended = (id: SignInTarget) =>
  vi.waitFor(
    () => {
      const state = service.signInState(id);
      expect(state.ended).toBe(true);
      return state;
    },
    { timeout: 45_000, interval: 20 },
  );
const printed = (id: SignInTarget) =>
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
  vi.stubEnv('CLAUDE_CONFIG_DIR', undefined);
  vi.stubEnv('CODEX_HOME', path.join(dir, 'none'));
  service = make();
});

afterEach(async () => {
  await service.cancelSignIn('computer-claude');
  for (const { id } of db.prepare('SELECT id FROM cli_accounts').all() as { id: number }[])
    await service.cancelSignIn(id);
  service.stop();
  db.close();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

describe('models by login', () => {
  it('uses each saved Muse profile for its catalog and chat even with shared XDG folders', async () => {
    vi.stubEnv('META_API_KEY', SECRET);
    vi.stubEnv('MUSE_API_KEY', SECRET);
    for (const name of ['CONFIG', 'DATA', 'CACHE', 'STATE'])
      vi.stubEnv(`XDG_${name}_HOME`, path.join(dir, 'inherited', name));
    control('approve', '');
    const ids = [];
    for (const label of ['First', 'Second']) {
      who(label + '@example.com');
      const id = service.add('muse', label).id!;
      await service.startSignIn(id, 'code');
      expect((await ended(id)).error).toBeNull();
      ids.push(id);
      const profile = home('muse', id);
      const models = await service.modelsFor('muse', id);
      expect(models.models.map((m) => m.id)).toEqual(['muse-common', 'muse-' + id]);
      expect(await service.refreshUsage('muse', id)).toMatchObject({
        status: 'ready',
        plan: 'team',
        usage: {
          windows: [
            { label: '5-hour', usedPercent: 33 },
            { label: 'Weekly', usedPercent: 41 },
          ],
        },
      });
      expect(service.env(id)).toMatchObject({
        HOME: profile,
        XDG_CONFIG_HOME: path.join(profile, '.config'),
        XDG_DATA_HOME: path.join(profile, '.local', 'share'),
        XDG_CACHE_HOME: path.join(profile, '.cache'),
        XDG_STATE_HOME: path.join(profile, '.local', 'state'),
      });
    }
    expect(service.env(null)).toEqual({});
    service.setPool('muse', true);
    expect(service.inTurn('muse', { model: 'muse-' + ids[1] })).toEqual([ids[1]]);
    const duplicate = service.add('muse', 'Again').id!;
    await service.startSignIn(duplicate, 'code');
    expect((await ended(duplicate)).error).toContain('already connected');
    expect(row(duplicate)).toBeUndefined();
  });

  it('does not accept a Muse plan as proof of a named account login', async () => {
    control('approve', '');
    for (const state of ['loggedOut', 'envKey', 'apiKey', 'accountLogin']) {
      control('muse-state', state);
      control('next', state === 'accountLogin' ? '{}' : '{"email":"test@example.com"}');
      const id = service.add('muse', 'One').id!;
      await service.startSignIn(id, 'code');
      expect((await ended(id)).error).toBeTruthy();
      expect(row(id)).toBeUndefined();
    }
  });

  it('uses a verified Muse login when usage is unavailable and rejects a duplicate of the computer', async () => {
    control('approve', 'yes');
    control('no-usage', 'yes');
    control('computer-muse', JSON.stringify({ email: 'Demo' }));
    who(' demo ');
    const duplicate = service.add('muse', 'Duplicate').id!;
    await service.startSignIn(duplicate, 'code');
    expect((await ended(duplicate)).error).toContain('already connected');
    expect(row(duplicate)).toBeUndefined();
    who('Another profile');
    const id = service.add('muse', 'Second').id!;
    await service.startSignIn(id, 'code');
    expect((await ended(id)).error).toBeNull();
    expect(row(id)).toMatchObject({ status: 'ready', email_hint: null, plan: null });
    expect(JSON.stringify(row(id))).not.toContain('Another profile');
    expect((await service.modelsFor('muse', id)).models.map((m) => m.id)).toContain('muse-' + id);
    control('no-msp', 'yes');
    expect((await service.check(id)).status).toBe('ready');
    control('no-msp');
    control('muse-state', 'loggedOut');
    expect((await service.check(id)).status).toBe('signed-out');
  });

  it('keeps an inherited Muse API key out of the plan pool even if usage reports a tier', async () => {
    control('computer-muse', JSON.stringify({ email: 'Sample' }));
    service.setPool('muse', true);
    for (const state of ['envKey', 'apiKey']) {
      control('muse-state', state);
      expect((await service.checkComputer('muse')).status).toBe('signed-out');
      expect(service.inTurn('muse')).toEqual([]);
    }
  });

  it('finds the right member for a scheduled turn before a picker has opened', async () => {
    const a = await claude('A', 'a@example.com');
    const b = await claude('B', 'b@example.com');
    service.setPool('claude', true);
    const target = { providerId: 'claude', model: 'model-' + b };
    await service.prepareModels([
      { ...target, accountId: a },
      { ...target, model: null },
    ]);
    expect(calls().some((c) => c.args.includes('--no-session-persistence'))).toBe(false);
    await Promise.all([service.prepareModels([target]), service.prepareModels([target])]);
    expect(service.pick('claude', target)).toBe(b);
    expect(calls().filter((c) => c.args.includes('--no-session-persistence'))).toHaveLength(2);
  });

  it('lists only eligible accounts and selects a login that offers the model in both strategies', async () => {
    const a = await claude('A', 'a@example.com');
    const b = await claude('B', 'b@example.com');
    service.setPool('claude', true);
    const models = async (pin: number | null = null) =>
      (await service.modelsFor('claude', pin)).models.map((m) => m.id);
    expect(await models(a)).toEqual(['shared', 'model-' + a]);
    expect(await models(b)).toEqual(['shared', 'model-' + b]);
    expect(await models()).toEqual(['shared', 'model-' + a, 'model-' + b]);
    expect(calls().filter((c) => c.args.includes('--no-session-persistence'))).toEqual([
      expect.objectContaining({ home: home('claude', a), board: null, key: null }),
      expect.objectContaining({ home: home('claude', b), board: null, key: null }),
    ]);
    service.use('claude', a);
    const onlyB = { model: 'model-' + b, current: a };
    expect(service.inTurn('claude', onlyB)).toEqual([b]);
    expect(service.pick('claude', { model: 'shared' })).toBe(a);
    expect(service.pick('claude', { ...onlyB, pinned: a })).toBe(a);
    service.setPoolMode('claude', 'spread');
    expect(service.inTurn('claude', onlyB)).toEqual([b]);
    expect(service.inTurn('claude', { model: 'custom' })).toEqual([a, b]);
    service.setPoolMember('claude', b, false);
    expect(await models()).toEqual(['shared', 'model-' + a]);
    expect(service.inTurn('claude', onlyB)).toEqual([]);
    expect(await models(b)).toContain('model-' + b);
    await expect(models(-1)).rejects.toMatchObject({ status: 404 });
    await expect(service.modelsFor('codex', a)).rejects.toMatchObject({ status: 400 });
    await service.remove(b);
    await expect(models(b)).rejects.toMatchObject({ status: 404 });
    expect(service.models.matching('claude', [b], onlyB.model)).toBeNull();
  });

  it('asks Codex through the file store in the selected home', async () => {
    const id = service.add('codex', 'One').id!;
    who('test@example.com');
    control('approve', '');
    await service.startSignIn(id, 'code');
    await ended(id);
    expect((await service.modelsFor('codex', id)).models.map((m) => m.id)).toEqual(['model-' + id]);
  });
});

describe('sign-in', () => {
  it('does not reserve an account for an unsupported method or leave one after a failed launch', async () => {
    await expect(service.addAndSignIn('antigravity', 'browser')).rejects.toMatchObject({
      status: 400,
    });
    service.stop();
    service = make({ commands: { claude: [path.join(dir, 'absent-cli')] } });
    const state = await service.addAndSignIn('claude', 'code');
    expect((await ended(state.accountId!)).error).toBeTruthy();
    expect(db.prepare('SELECT id FROM cli_accounts').all()).toEqual([]);
    expect(existsSync(home('claude', state.accountId!))).toBe(false);
  });

  it('reconnects only a signed-out, idle default and verifies the result in the same home', async () => {
    let busy = true;
    service.stop();
    const inUse = vi.fn(
      (id: number | null, provider: string) => id === null && provider === 'claude' && busy,
    );
    service = make({ inUse });
    const renewed = vi.fn();
    service.renewed = renewed;
    const target = 'computer-claude';
    await expect(service.startSignIn(target, 'browser')).rejects.toMatchObject({ status: 409 });
    expect(inUse).toHaveBeenCalledWith(null, 'claude');
    busy = false;
    control('broken', '');
    await expect(service.startSignIn(target, 'browser')).rejects.toMatchObject({ status: 409 });
    control('broken');
    service.setPool('claude', true);
    const { attempt, accountId } = await service.startSignIn(target, 'browser');
    expect(accountId).toBeNull();
    await printed(target);
    expect((await service.list('claude'))[0]?.accounts[0]?.status).toBe('signing-in');
    expect(service.inTurn('claude')).toEqual([]);
    await expect(service.disconnectComputer('claude')).rejects.toMatchObject({ status: 409 });
    service.submitCode(target, PASTED, attempt);
    expect(() => service.submitCode(target, PASTED, attempt)).toThrow('waiting for a code');
    expect(await ended(target)).toMatchObject({
      error: null,
      url: null,
      code: null,
      submitted: true,
    });
    expect(renewed).toHaveBeenCalledWith('claude', null);
    expect(await service.checkComputer('claude')).toMatchObject({ status: 'ready' });
    await expect(service.startSignIn(target, 'browser')).rejects.toMatchObject({ status: 409 });
    expect(calls().filter((c) => c.args[1] === 'login')).toEqual([
      expect.objectContaining({ home: null }),
    ]);
    expect(service.inTurn('claude')).toEqual([null]);
    expect(db.prepare('SELECT id FROM cli_accounts').all()).toEqual([]);
  });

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

  it('cancels and removes a new account while keeping the error state', async () => {
    control('mode', 'hang');
    const id = service.add('claude', 'Work').id!;
    await service.startSignIn(id, 'browser');
    await printed(id);
    await service.cancelSignIn(id);
    expect(service.signInState(id)).toMatchObject({
      ended: true,
      error: 'The sign-in was cancelled.',
    });
    expect(row(id)).toBeUndefined();
    expect(existsSync(home('claude', id))).toBe(false);
  });

  it('times out and removes a new account', async () => {
    control('mode', 'hang');
    service = make({ signInTimeoutMs: 400 });
    const id = service.add('claude', 'Work').id!;
    await service.startSignIn(id, 'browser');
    expect((await ended(id)).error).toContain('too long');
    expect(row(id)).toBeUndefined();
  });

  it('reports a failed sign-in without the CLI output and removes the new row', async () => {
    control('mode', 'fail');
    const errors = vi.spyOn(console, 'error');
    const id = service.add('claude', 'Work').id!;
    await service.startSignIn(id, 'browser');
    const state = await ended(id);
    expect(state.error).toBe('The sign-in failed (exit code 2).');
    expect(row(id)).toBeUndefined();
    expect(JSON.stringify([state, errors.mock.calls])).not.toContain(SECRET);
    errors.mockRestore();
  });

  it('refuses the same login twice and removes the duplicate new row', async () => {
    const first = await claude('First', 'same@example.com');
    const second = await claude('Second', 'same@example.com');
    expect(row(first).status).toBe('ready');
    expect(row(second)).toBeUndefined();
    expect(service.signInState(second).error).toContain('already connected as "First"');
    expect(existsSync(home('claude', second))).toBe(false);
    expect(calls().some((c) => c.args[1] === 'logout' && c.home === home('claude', second))).toBe(
      true,
    );
  });

  it('directs an expired login to its original row and keeps the old identity on a refused renewal', async () => {
    const first = await claude('First', 'one@example.com');
    const second = await claude('Second', 'two@example.com');
    const identity = row(second).identity_hash;
    service.refused(first);
    const duplicate = await claude('New', 'one@example.com');
    expect(service.signInState(duplicate).error).toContain('belongs to "First"');
    expect(row(duplicate)).toBeUndefined();
    expect(existsSync(home('claude', duplicate))).toBe(false);
    const renew = async (id: number, email: string) => {
      who(email);
      const { attempt } = await service.startSignIn(id, 'code');
      await printed(id);
      service.submitCode(id, PASTED, attempt);
      return ended(id);
    };
    control('logout-fails', '');
    expect((await renew(second, 'one@example.com')).error).toContain('belongs to "First"');
    expect(row(second)).toMatchObject({
      email_hint: 'two@example.com',
      identity_hash: identity,
      status: 'signed-out',
    });
    expect((await service.check(second)).status).toBe('signed-out');
    expect(() => service.env(second)).toThrow('not signed in');
    control('logout-fails');
    expect((await renew(second, 'two@example.com')).error).toBeNull();
    expect((await renew(first, 'one@example.com')).error).toBeNull();
    expect(row(first)).toMatchObject({ status: 'ready', label: 'First' });
    expect(row(second)).toMatchObject({ status: 'ready', label: 'Second' });
  });

  it('saves two new logins concurrently but keeps only one copy of an identical login', async () => {
    const attempts = await Promise.all(
      ['A', 'B'].map((label) => service.addAndSignIn('claude', 'browser', label)),
    );
    await Promise.all(attempts.map((a) => printed(a.accountId!)));
    for (const a of attempts) service.submitCode(a.accountId!, PASTED, a.attempt);
    const results = await Promise.all(attempts.map((a) => ended(a.accountId!)));
    expect(results.filter((a) => !a.error)).toHaveLength(1);
    const refused = results.find((a) => a.error)!;
    expect(refused.error).toContain('already connected');
    expect(row(refused.accountId!)).toBeUndefined();
    expect(db.prepare('SELECT status FROM cli_accounts').all()).toEqual([{ status: 'ready' }]);
  });

  it('refuses a duplicate login without repeating the other row on the default account', async () => {
    control('computer-claude', JSON.stringify({ email: 'mine@example.com', org: 'org1' }));
    const id = await claude('Copy', 'mine@example.com');
    expect(row(id)).toBeUndefined();
    expect(service.signInState(id).error).toContain('already connected on this computer');

    const other = await claude('Other', 'other@example.com');
    control('computer-claude', JSON.stringify({ email: 'other@example.com', org: 'org1' }));
    await service.checkComputer('claude');
    await service.check(other);
    expect(row(other).status).toBe('ready');
    const [listed] = await service.list('claude');
    const def = listed!.accounts.find((a) => a.id === null)!;
    expect(def).toMatchObject({ id: null, label: 'other@example.com' });
    expect(def.reason).toBeNull();
    // Never signed in or out on the default login.
    expect(calls().filter((c) => !c.home && c.args[1] !== 'status')).toEqual([]);
  });

  it('caps each provider at 100 accounts including the default login', () => {
    for (let i = 2; i <= 100; i++) service.add('claude', `Account ${i}`);
    expect(() => service.add('claude', 'Account 101')).toThrow('up to 100 accounts');
  });

  it('disconnects the default account only when idle and clears its usage', async () => {
    let busy = true;
    service = make({ inUse: (id) => id === null && busy });
    control('computer-claude', JSON.stringify({ email: 'me@example.com', org: 'org1' }));
    await service.checkComputer('claude');
    await expect(service.disconnectComputer('claude')).rejects.toMatchObject({ status: 409 });
    busy = false;
    service.usage.report(null, {
      providerId: 'claude',
      asOf: new Date().toISOString(),
      source: 'test',
      windows: [{ label: '5-hour', usedPercent: 50, windowMinutes: 300, resetsAt: null }],
    });
    const after = await service.disconnectComputer('claude');
    expect(after.status).toBe('signed-out');
    expect(service.usage.get('claude', null)).toBeNull();
    expect(calls().some((c) => !c.home && c.args.join(' ') === 'auth logout')).toBe(true);
  });

  it('resets a sign-in that a restart interrupted', () => {
    const id = service.add('claude', 'Work').id!;
    db.prepare("UPDATE cli_accounts SET status = 'signing-in' WHERE id = ?").run(id);
    make();
    expect(row(id).status).toBe('signed-out');
  });
});

describe('remove', () => {
  it('waits for running work, skips the login and releases pins only after it is idle', async () => {
    let busy = false;
    const releaseIdle = vi.fn(async () => {});
    const releasePins = vi.fn();
    service = make({ inUse: (id) => id !== null && busy, releaseIdle, releasePins });
    const id = await claude('Work', 'a@example.com');
    service.setPool('claude', true);
    service.setPoolMember('claude', null, false);
    busy = true;
    expect(await service.removeWhenIdle(id)).toBe(true);
    expect(await service.removeWhenIdle(id)).toBe(true);
    expect(service.inTurn('claude')).toEqual([]);
    expect(service.pick('claude', { pinned: id })).toBeUndefined();
    expect(service.plans().some((p) => p.accountId === id)).toBe(false);
    expect(() => service.env(id)).toThrow('being removed');
    await expect(service.startSignIn(id, 'browser')).rejects.toThrow('being removed');
    expect((await service.list('claude'))[0]!.accounts[1]?.removal).toBe('waiting');
    await vi.waitFor(() => expect(releaseIdle).toHaveBeenCalledWith(id), { timeout: 5000 });
    expect(existsSync(home('claude', id))).toBe(true);
    expect(releasePins).not.toHaveBeenCalled();
    busy = false;
    await vi.waitFor(() => expect(row(id)).toBeUndefined(), { timeout: 7000 });
    expect(releasePins).toHaveBeenCalledExactlyOnceWith(id, 'claude');
    expect(existsSync(home('claude', id))).toBe(false);
    expect(service.leaving(id)).toBe(false);
  });

  it('a cancelled wait and a restart leave the login and its preferences alone', async () => {
    let busy = false;
    let release!: () => void;
    const releaseIdle = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    service = make({ inUse: () => busy, releaseIdle });
    const id = await claude('Work', 'a@example.com');
    service.setPool('claude', true);
    service.use('claude', id);
    busy = true;
    const app = new Hono();
    registerAccountRoutes(app, service);
    const url = `/accounts/${id}`;
    const queue = () => app.request(url + '?whenIdle=1', { method: 'DELETE' });
    expect((await queue()).status).toBe(202);
    expect(service.inTurn('claude')).not.toContain(id);
    expect((await service.list('claude'))[0]!.accounts[1]?.removal).toBe('waiting');
    await vi.waitFor(() => expect(releaseIdle).toHaveBeenCalledTimes(1), { timeout: 5000 });
    const cancel = () => app.request(url + '/cancel-removal', { method: 'POST' });
    expect((await cancel()).status).toBe(204);
    expect((await cancel()).status).toBe(409);
    busy = false;
    release();
    await vi.waitFor(() => expect(service['removalTimer']).toBeUndefined());
    expect(service.pick('claude')).toBe(id);
    expect((await service.list('claude'))[0]!.accounts[1]?.preferred).toBe(true);
    busy = true;
    await queue();
    service.stop();
    service = make();
    expect(service.leaving(id)).toBe(false);
    expect(service.pick('claude')).toBe(id);
    expect(existsSync(home('claude', id))).toBe(true);
  });

  it('keeps the owner’s pin and reports the reason after deferred removal fails', async () => {
    let busy = false;
    service = make({
      inUse: () => busy,
      releaseIdle: async () => {
        throw new Error('sensitive');
      },
    });
    const id = await claude('Work', 'a@example.com');
    service.setPool('claude', true);
    service.use('claude', id);
    busy = true;
    await service.removeWhenIdle(id);
    await vi.waitFor(() => expect(service.leaving(id)).toBe(false), { timeout: 5000 });
    const after = (await service.list('claude'))[0]!.accounts[1]!;
    expect(after.reason).toBe('Could not remove this account. Try again.');
    expect(after.preferred).toBe(true);
    expect(existsSync(home('claude', id))).toBe(true);
  });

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
    // Its identity is still known, so the same login is still refused on a new account.
    const id = await claude('Copy', 'me@example.com');
    expect(row(id)).toBeUndefined();
    expect(service.signInState(id).error).toContain('already connected on this computer');
  });
});

describe('pick', () => {
  it('keeps pool membership across restarts, separate from pins, strategy and manual first choice', async () => {
    const a = await claude('A', 'a@example.com');
    const b = await claude('B', 'b@example.com');
    control('computer-claude', JSON.stringify({ email: 'me@example.com', org: 'o' }));
    await service.checkComputer('claude');
    service.setPool('claude', true);
    service.use('claude', b);
    expect(service.pick('claude')).toBe(b);
    service.use('claude', 'auto');
    expect(service.pick('claude')).toBeNull();
    service.use('claude', a);
    service.setPoolMember('claude', a, false);
    expect(() => service.use('claude', a)).toThrow('not in the pool');
    service.setPoolMember('claude', null, false);
    service.setPoolMode('claude', 'spread');
    service.stop();
    service = make();
    expect(service.inTurn('claude')).toEqual([b]);
    expect(service.pick('claude', { pinned: a })).toBe(a);
    const [group] = await service.list('claude');
    expect(group?.poolMode).toBe('spread');
    expect(group?.accounts.filter((x) => x.leftOut).map((x) => x.id)).toEqual([null, a]);
    service.setPoolMember('claude', b, false);
    expect(service.inTurn('claude')).toEqual([]);
    expect(service.pick('claude')).toBeUndefined();
    await service.remove(b);
    expect(service.inTurn('claude')).toEqual([]);
    service.setPoolMember('claude', a, true);
    expect(service.inTurn('claude')).toEqual([a]);
    service.setPool('claude', false);
    service.setPool('claude', true);
    expect(service.inTurn('claude')).toEqual([null, a]);
    expect((await service.list('claude'))[0]?.poolMode).toBe('order');
  });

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
    expect(service.pick('claude', { avoid: () => true })).toBeUndefined();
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
    // OpenBot Fill first picks the open account whose longest window resets first (b: 2d, a: 5d, null: 6d, c: unread).
    expect(service.inTurn('claude')).toEqual([b, a, null, c]);
    reading(b, 94, 2);
    expect(service.pick('claude')).toBe(b);
    reading(b, 95, 2);
    expect(service.inTurn('claude')).toEqual([a, null, c, b]);
    // A fresh reading changes the first reset. Listing accounts has no lasting effect.
    reading(b, 0, 1);
    reading(null, 0, 7);
    expect(service.inTurn('claude', { current: a })).toEqual([b, a, null, c]);
    const [listed] = await service.list('claude');
    expect(listed!.accounts.filter((x) => x.inUse).map((x) => x.id)).toEqual([b]);

    service.use('claude', null);
    expect(service.pick('claude')).toBeNull();
    reading(a, 96, 1);
    expect(() => service.use('claude', a)).toThrow('nearly at its limit');
    // Nothing is open: least used first, and none is chosen for later.
    for (const [id, used] of [
      [null, 99],
      [b, 96],
      [c, 100],
    ] as const)
      reading(id, used, 3);
    expect(service.inTurn('claude')).toEqual([a, b, null, c]);
    reading(null, 0, 7);
    expect(service.pick('claude')).toBeNull();
    service.setPoolMode('claude', 'spread');
    expect(() => service.use('claude', b)).toThrow('Fill first');
  });

  it('uses OpenBot 85% 5-hour buffer and 1.25x spread stickiness with unread mean room', async () => {
    const a = await claude('A', 'a@example.com');
    const b = await claude('B', 'b@example.com');
    control('computer-claude', JSON.stringify({ email: 'me@example.com', org: 'o' }));
    await service.checkComputer('claude');
    service.setPool('claude', true);
    service.setPoolMode('claude', 'spread');
    const future = new Date(Date.now() + 3600_000).toISOString();
    const nowIso = new Date().toISOString();
    const set5h = (id: number | null, usedPercent: number) =>
      service.usage.report(id, {
        providerId: 'claude',
        asOf: nowIso,
        source: 'test',
        windows: [{ label: '5-hour', usedPercent, windowMinutes: 300, resetsAt: future }],
      });
    // 5-hour buffer is 15% (open threshold 85%).
    set5h(null, 85); // closed (room 0)
    set5h(a, 45); // open room = 40
    set5h(b, 40); // open room = 45
    // Stay on a up to and including a gain of 25 percent.
    expect(service.pick('claude', { current: a })).toBe(a);
    set5h(b, 35);
    expect(service.pick('claude', { current: a })).toBe(a);
    set5h(b, 30);
    expect(service.pick('claude', { current: a })).toBe(b);
  });

  it('spreads work by room left and counts a reset window as unused', async () => {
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
    setReading(null, 80, future); // open room = 5 (85 - 80)
    setReading(a, 10, future); // open room = 75 (85 - 10)
    setReading(b, 95, past);

    expect(service.inTurn('claude')).toEqual([b, a, null]);
    expect(service.pick('claude')).toBe(b);
    expect(service.pick('claude', { avoid: (id) => id === b })).toBe(a);
    expect(() => service.setPoolMode('antigravity', 'spread')).toThrow('Turn on Pool accounts');
    for (const providerId of ['claude', 'codex', 'antigravity', 'grok', 'opencode']) {
      service.setPool(providerId, true);
      service.setPoolMode(providerId, 'spread');
      expect((await service.list(providerId))[0]).toMatchObject({
        providerId,
        pool: true,
        poolMode: 'spread',
        noPool: null,
      });
      service.setPoolMode(providerId, 'order');
    }
    const [listed] = await service.list('claude');
    expect(listed!.poolMode).toBe('order');
    service.setPoolMode('claude', 'spread');
    expect((await service.list('claude'))[0]!.poolMode).toBe('spread');
    service.setPool('claude', true);
    expect((await service.list('claude'))[0]!.poolMode).toBe('spread');
    service.setPool('claude', false);
    expect(() => service.setPoolMode('claude', 'spread')).toThrow('Turn on Pool accounts');
    service.setPool('claude', true);
    expect((await service.list('claude'))[0]!.poolMode).toBe('order');
  });
});

describe('routes', () => {
  it('resumes one attempt and rejects stale codes and cancels on an existing login', async () => {
    const app = new Hono();
    registerAccountRoutes(app, service);
    const post = (url: string, body: unknown) =>
      app.request(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    const response = await post('/accounts', {
      providerId: 'claude',
      method: 'code',
      label: ' Third ',
    });
    expect(response.status).toBe(201);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const first = (await response.json()) as SignInState;
    const id = first.accountId!;
    const url = `/accounts/${id}/sign-in`;
    expect(first.adding).toBe(true);
    expect(row(id).label).toBe('Third');
    await printed(id);
    const reopened = await app.request(url);
    expect(reopened.headers.get('Cache-Control')).toBe('no-store');
    expect(await reopened.json()).toMatchObject({ attempt: first.attempt, method: 'code' });
    expect((await post(url + '/code', { code: PASTED })).status).toBe(409);
    expect((await post(url + '/code?attempt=' + first.attempt, { code: PASTED })).status).toBe(204);
    expect(await ended(id)).toMatchObject({ error: null, url: null, code: null });
    const second = (await (await post(url, { method: 'browser' })).json()) as SignInState;
    await printed(id);
    expect(second.adding).toBe(false);
    expect(second.attempt).not.toBe(first.attempt);
    expect((await app.request(url + '?attempt=' + first.attempt)).status).toBe(409);
    expect((await post(url + '/code?attempt=' + first.attempt, { code: PASTED })).status).toBe(409);
    expect((await app.request(url, { method: 'DELETE' })).status).toBe(409);
    await app.request(url + '?attempt=' + first.attempt, { method: 'DELETE' });
    expect(service.signInState(id)).toMatchObject({ ended: false, submitted: false });
    expect(
      (await app.request(url + '?attempt=' + second.attempt, { method: 'DELETE' })).status,
    ).toBe(204);
    expect(row(id).status).toBe('ready');
  });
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
        ['POST', '/accounts', { providerId: 'claude', method: 'code' }],
        ['POST', '/accounts/computer-claude/sign-in', { method: 'code' }],
        ['GET', '/accounts/computer-claude/sign-in', undefined],
        ['DELETE', '/accounts/computer-claude/sign-in?attempt=old', undefined],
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
    const memberPath = '/accounts/pool-member/claude';
    expect((await send('PUT', memberPath, { id, included: false })).status).toBe(204);
    expect((await send('PUT', memberPath, { id: null, included: true })).status).toBe(204);
    expect((await send('PUT', memberPath, { id, included: 'true' })).status).toBe(400);
    expect((await send('PUT', memberPath, { id: 999, included: false })).status).toBe(404);
    const other = service.add('codex', 'Other').id;
    expect((await send('PUT', memberPath, { id: other, included: true })).status).toBe(400);
    const lanOnly = { [LAN_HEADER]: '1' };
    expect((await send('PUT', memberPath, { id, included: true }, lanOnly)).status).toBe(403);
    expect((await send('PUT', '/accounts/pool/claude', { on: false }, lanOnly)).status).toBe(403);
    expect(
      (await send('PUT', '/accounts/pool-mode/claude', { mode: 'spread' }, lanOnly)).status,
    ).toBe(403);
    expect((await send('PUT', '/accounts/use/claude', { id: 'auto' }, lanOnly)).status).toBe(403);
    const site = { [LAN_HEADER]: '1', [REMOTE_HEADER]: '1' };
    for (const headers of [{}, lanOnly, site]) {
      const response = await send('GET', '/accounts?provider=claude', undefined, headers);
      expect(await response.json()).toMatchObject([
        { providerId: 'claude', canManagePool: headers !== lanOnly },
      ]);
    }
    for (const url of [
      '/accounts',
      '/accounts/key',
      '/accounts/computer-claude/sign-in',
      `/accounts/${id}/sign-in`,
    ]) {
      expect((await send('POST', url, {}, site)).status).toBe(403);
    }
    expect((await send('DELETE', `/accounts/${id}`, undefined, site)).status).toBe(403);
    expect((await send('PUT', '/accounts/pool/claude', { on: true }, site)).status).toBe(204);
    expect((await send('PUT', memberPath, { id, included: false }, site)).status).toBe(204);
    expect((await send('PUT', '/accounts/pool-mode/claude', { mode: 'spread' }, site)).status).toBe(
      204,
    );
    expect((await send('PUT', '/accounts/pool-mode/claude', { mode: 'order' }, site)).status).toBe(
      204,
    );
    expect((await send('PUT', '/accounts/use/claude', { id: 'auto' }, site)).status).toBe(204);
    expect((await send('PUT', '/accounts/pool-mode/claude', { mode: 'spread' })).status).toBe(204);
    expect((await send('DELETE', `/accounts/${id}`)).status).toBe(204);
  });
});

describe('codex workspace names', () => {
  const jwt = (payload: Record<string, unknown>) =>
    `x.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.y`;
  const writeCodexAuth = (
    folder: string,
    email: string,
    org: string,
    plan: string,
    accessToken = 'SECRET-ACCESS-TOKEN',
  ) => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      path.join(folder, 'auth.json'),
      JSON.stringify({
        tokens: {
          id_token: jwt({ email }),
          access_token: jwt({
            'https://api.openai.com/auth': { chatgpt_account_id: org, chatgpt_plan_type: plan },
          }),
          account_id: org,
        },
      }),
    );
    void accessToken;
  };

  it('extracts email and plan from access_token when missing in id_token', () => {
    const folder = path.join(dir, 'codex-meta');
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      path.join(folder, 'auth.json'),
      JSON.stringify({
        tokens: {
          id_token: jwt({}),
          access_token: jwt({
            'https://api.openai.com/profile': { email: 'alex@example.com' },
            'https://api.openai.com/auth': {
              chatgpt_account_id: 'abcd1234',
              chatgpt_plan_type: 'team',
            },
          }),
        },
      }),
    );
    expect(codexIdentity(folder)).toEqual({
      email: 'alex@example.com',
      org: 'abcd1234',
      plan: 'Team',
      team: 'Workspace abcd',
    });
  });

  it('fetches, preserves, falls back, and skips workspace lookups for personal plans', async () => {
    let answer: string | null = 'Northwind';
    const lookup = vi.fn(async () => answer);
    service.stop();
    service = make({ readCodexWorkspace: lookup });

    const teamId = service.add('codex', 'Team A').id!;
    const fallbackId = service.add('codex', 'Team B').id!;
    const plusId = service.add('codex', 'Plus').id!;

    writeCodexAuth(home('codex', teamId), 'a@example.com', 'org-1111', 'team');
    writeFileSync(path.join(home('codex', teamId), 'login.json'), '{}');
    const checkedTeam = await service.check(teamId);
    expect(checkedTeam).toMatchObject({ status: 'ready', plan: 'Team', team: 'Northwind' });
    expect(lookup).toHaveBeenCalledTimes(1);

    // Later failed read keeps the last known real workspace name.
    answer = null;
    expect((await service.check(teamId)).team).toBe('Northwind');

    // Without a previously known real name, falls back to four chars of workspace id.
    writeCodexAuth(home('codex', fallbackId), 'b@example.com', 'wxyz9999', 'team');
    writeFileSync(path.join(home('codex', fallbackId), 'login.json'), '{}');
    expect(await service.check(fallbackId)).toMatchObject({
      status: 'ready',
      plan: 'Team',
      team: 'Workspace wxyz',
    });

    // Personal plans skip workspace lookup.
    const callsBeforePlus = lookup.mock.calls.length;
    writeCodexAuth(home('codex', plusId), 'c@example.com', 'plus-1234', 'plus');
    writeFileSync(path.join(home('codex', plusId), 'login.json'), '{}');
    expect(await service.check(plusId)).toMatchObject({
      status: 'ready',
      plan: 'Plus',
      team: null,
    });
    expect(lookup).toHaveBeenCalledTimes(callsBeforePlus);

    // Tokens never appear in DB rows or list output.
    const dumped = JSON.stringify([row(teamId), await service.list('codex')]);
    expect(dumped).not.toContain('SECRET');
    expect(dumped).not.toContain('eyJ');
  });

  it('backfills existing ready Codex rows with missing or fallback team names', async () => {
    const { createHash } = await import('node:crypto');
    const lookup = vi.fn(async (_token: string, org: string) =>
      org === 'org-acme' ? 'Acme' : 'Beta Corp',
    );
    service.stop();
    service = make({ readCodexWorkspace: lookup });

    const id1 = service.add('codex', 'First').id!;
    const id2 = service.add('codex', 'Second').id!;
    const hash = (email: string, org: string) =>
      createHash('sha256').update(`${email}\n${org}`).digest('hex');

    writeCodexAuth(home('codex', id1), 'u@example.com', 'org-acme', 'team');
    writeCodexAuth(home('codex', id2), 'u@example.com', 'org-beta', 'team');
    db.prepare(
      "UPDATE cli_accounts SET status = 'ready', identity_hash = ?, email_hint = ?, plan = NULL, team = NULL WHERE id = ?",
    ).run(hash('u@example.com', 'org-acme'), 'u@example.com', id1);
    db.prepare(
      "UPDATE cli_accounts SET status = 'ready', identity_hash = ?, email_hint = ?, plan = 'Team', team = 'Workspace org-' WHERE id = ?",
    ).run(hash('u@example.com', 'org-beta'), 'u@example.com', id2);

    await service.list('codex');
    await vi.waitFor(
      () => {
        expect(row(id1).team).toBe('Acme');
        expect(row(id1).plan).toBe('Team');
        expect(row(id2).team).toBe('Beta Corp');
      },
      { timeout: 10_000, interval: 25 },
    );
  });

  it('returns the list while names load, uses current plan readings and retries a later missing workspace', async () => {
    const { createHash } = await import('node:crypto');
    const hash = (org: string) =>
      createHash('sha256').update(`test@example.com\n${org}`).digest('hex');
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    let available = false;
    const lookup = vi.fn(async (_token: string, org: string) => {
      await waiting;
      if (org === 'west' && !available) return null;
      return org === 'north' ? 'North' : 'West';
    });
    service.stop();
    service = make({ readCodexWorkspace: lookup });
    const add = (org: string) => {
      const id = service.add('codex').id!;
      writeCodexAuth(home('codex', id), 'test@example.com', org, '');
      db.prepare(
        "UPDATE cli_accounts SET status='ready', identity_hash=?, plan=NULL, team=NULL WHERE id=?",
      ).run(hash(org), id);
      return id;
    };
    const north = add('north');
    const west = add('west');
    service.usage.report(west, {
      providerId: 'codex',
      accountPlan: 'Team',
      asOf: new Date().toISOString(),
      windows: [],
      source: 'test',
    });
    const list = async () => (await service.list('codex'))[0]!;
    expect((await list()).refreshingWorkspaces).toBe(true);
    const inFlight = Promise.all(service['workspaceChecks'].values());
    expect((await list()).refreshingWorkspaces).toBe(true);
    expect(lookup).toHaveBeenCalledTimes(2);
    release();
    await inFlight;
    expect(row(north).team).toBe('North');
    expect(row(west)).toMatchObject({ team: 'Workspace west', plan: 'Team' });
    expect((await list()).refreshingWorkspaces).toBeFalsy();
    expect(lookup).toHaveBeenCalledTimes(2);
    available = true;
    service['nextWorkspaceCheck'].delete(west);
    expect((await list()).refreshingWorkspaces).toBe(true);
    await Promise.all(service['workspaceChecks'].values());
    expect(lookup).toHaveBeenCalledTimes(3);
    expect((await list()).accounts.map((a) => a.team)).toEqual([null, 'North', 'West']);
    await service['refreshCodexMeta'](north);
    expect(lookup).toHaveBeenCalledTimes(3);
    service.usage.report(west, {
      providerId: 'codex',
      accountPlan: 'Plus',
      asOf: new Date().toISOString(),
      windows: [],
      source: 'test',
    });
    expect((await list()).accounts.find((a) => a.id === west)).toMatchObject({
      team: null,
      plan: 'Plus',
    });
    // A new login need not wait for the other logins' retry timer.
    const later = add('another');
    await list();
    await Promise.all(service['workspaceChecks'].values());
    expect(row(later).team).toBe('West');
  });

  it('shares three workspace checks across list refreshes and simultaneous usage reads', async () => {
    const { createHash } = await import('node:crypto');
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    const lookup = vi.fn(async (_token: string, org: string) => {
      await waiting;
      return org;
    });
    service.stop();
    service = make({ readCodexWorkspace: lookup });
    const ids = Array.from({ length: 8 }, (_, n) => {
      const id = service.add('codex').id!;
      const org = 'office-' + n;
      writeCodexAuth(home('codex', id), 'test@example.com', org, 'team');
      db.prepare("UPDATE cli_accounts SET status='ready', identity_hash=? WHERE id=?").run(
        createHash('sha256')
          .update('test@example.com\n' + org)
          .digest('hex'),
        id,
      );
      return id;
    });
    await service.list('codex');
    const refresh = Promise.all(ids.map((id) => service['refreshCodexMeta'](id)));
    await service.list('codex');
    expect(lookup).toHaveBeenCalledTimes(3);
    release();
    await refresh;
    expect(lookup).toHaveBeenCalledTimes(8);
    expect(ids.map((id) => row(id).team)).toEqual(ids.map((_, n) => 'office-' + n));
    expect((await service.list('codex'))[0]?.refreshingWorkspaces).toBeFalsy();
  });

  it('ignores an old workspace reply if a login has changed before it arrives', async () => {
    let finish!: (name: string) => void;
    const lookup = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          finish = resolve;
        }),
    );
    service.stop();
    service = make({ readCodexWorkspace: lookup });
    const id = service.add('codex').id!;
    const { createHash } = await import('node:crypto');
    const hash = createHash('sha256').update('test@example.com\nwest').digest('hex');
    db.prepare(
      "UPDATE cli_accounts SET status='ready', identity_hash=?, plan='Team' WHERE id=?",
    ).run(hash, id);
    writeCodexAuth(home('codex', id), 'test@example.com', 'east', 'team');
    await service['refreshCodexMeta'](id);
    expect(lookup).not.toHaveBeenCalled();
    writeCodexAuth(home('codex', id), 'test@example.com', 'west', 'team');
    const check = service['refreshCodexMeta'](id);
    expect(lookup).toHaveBeenCalledTimes(1);
    db.prepare("UPDATE cli_accounts SET identity_hash='changed' WHERE id=?").run(id);
    finish('Old workspace');
    await check;
    expect(row(id).team).toBeNull();
  });

  it('keeps a default workspace name through a status refresh and drops it on a changed identity', async () => {
    const lookup = vi.fn(async () => 'North');
    service.stop();
    service = make({ readCodexWorkspace: lookup });
    const folder = path.join(dir, 'none');
    writeCodexAuth(folder, 'test@example.com', 'one', 'team');
    writeFileSync(path.join(folder, 'login.json'), '{}');
    expect((await service.list('codex'))[0]?.refreshingWorkspaces).toBe(true);
    await Promise.all(service['workspaceChecks'].values());
    expect((await service.checkComputer('codex')).team).toBe('North');
    expect(lookup).toHaveBeenCalledTimes(1);
    writeCodexAuth(folder, 'test@example.com', 'two', 'plus');
    expect((await service.checkComputer('codex')).team).toBeNull();
  });

  it('backfills Codex metadata when a usage read succeeds', async () => {
    const { createHash } = await import('node:crypto');
    const lookup = vi.fn(async () => 'Gamma');
    service.stop();
    service = make({ readCodexWorkspace: lookup });

    const id = service.add('codex', 'Gamma Login').id!;
    const hash = createHash('sha256').update('g@example.com\norg-gamma').digest('hex');
    writeCodexAuth(home('codex', id), 'g@example.com', 'org-gamma', 'team');
    db.prepare(
      "UPDATE cli_accounts SET status = 'ready', identity_hash = ?, email_hint = ?, plan = 'Team', team = 'Workspace org-' WHERE id = ?",
    ).run(hash, 'g@example.com', id);

    // Call the metadata helper directly as askUsage invokes on a fresh windows response.
    await service['refreshCodexMeta'](id);
    expect(row(id).team).toBe('Gamma');
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it('repairs missing plan and team columns on legacy cli_accounts tables', async () => {
    const legacy = new DatabaseSync(':memory:');
    try {
      legacy.exec(ACCOUNTS_SCHEMA);
      legacy.exec(LINKED_ACCOUNTS_SCHEMA);
      legacy.exec('ALTER TABLE cli_accounts ADD COLUMN source TEXT;');
      legacy.exec('ALTER TABLE cli_accounts ADD COLUMN secret BLOB;');
      expect(
        (legacy.prepare('PRAGMA table_info(cli_accounts)').all() as { name: string }[]).map(
          (c) => c.name,
        ),
      ).not.toContain('plan');
      repairTeamSchema(legacy);
      repairTeamSchema(legacy);
      const cols = (
        legacy.prepare('PRAGMA table_info(cli_accounts)').all() as { name: string }[]
      ).map((c) => c.name);
      expect(cols).toContain('plan');
      expect(cols).toContain('team');
    } finally {
      legacy.close();
    }
  });

  it('marks a linked account whose folder is missing as signed-out without stale usage or pool membership', async () => {
    const missing = path.join(dir, 'gone-codex-home');
    db.prepare(
      `INSERT INTO cli_accounts (id, provider_id, label, position, status, created_at, linked_home, plan, team)
       VALUES (42, 'codex', 'Gone Team', 1, 'ready', '', ?, 'Team', 'Acme')`,
    ).run(missing);
    service.setPool('codex', true);
    service.usage.report(42, {
      providerId: 'codex',
      asOf: new Date().toISOString(),
      source: 'test',
      windows: [
        {
          label: '5-hour',
          windowMinutes: 300,
          usedPercent: 10,
          resetsAt: new Date(Date.now() + 3_600_000).toISOString(),
        },
      ],
    });
    const list = await service.list('codex');
    const gone = list[0]!.accounts.find((a) => a.id === 42)!;
    expect(gone.status).toBe('signed-out');
    expect(gone.reason).toContain('linked folder is no longer on this computer');
    expect(gone.usage).toBeNull();
    expect(gone.inUse).toBe(false);
    expect(service.inTurn('codex')).not.toContain(42);
    expect(service.plans().some((p) => p.accountId === 42)).toBe(false);
    expect(() => service.env(42)).toThrow('missing its linked folder');
  });
});
