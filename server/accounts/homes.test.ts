import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { parseGrokAuth } from '../agents/grokAccounts.js';
import { structuredCommand } from '../agents/structured/proc.js';
import type { LoginReading } from './drivers.js';
import { ACCOUNT_SOURCE_SCHEMA, ACCOUNTS_SCHEMA, LINKED_ACCOUNTS_SCHEMA } from './schema.js';
import { AccountService } from './service.js';

// Every login here is made up. The CLIs are one script that notes how it was called.
const FAKE = `
const fs = require('node:fs'), path = require('node:path');
const [provider, dir, ...args] = process.argv.slice(2);
const at = args.indexOf('--gemini-dir');
const home = { grok: process.env.GROK_HOME, codex: process.env.CODEX_HOME, antigravity: args[at + 1] }[provider] || '';
fs.appendFileSync(path.join(dir, 'calls'), JSON.stringify({ provider, args, home,
  user: process.env.USERPROFILE, file: process.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE }) + '\\n');
const mode = fs.existsSync(path.join(dir, 'mode')) ? fs.readFileSync(path.join(dir, 'mode'), 'utf8') : '';
const jwt = (email) => 'x.' + Buffer.from(JSON.stringify({ email })).toString('base64url') + '.y';
const command = args.join(' ');
if (command.includes('login status')) process.exit(fs.existsSync(path.join(home, 'auth.json')) ? 0 : 1);
if (mode === 'fail') process.exit(3);
if (command.endsWith('--login')) {
  console.log('Open https://accounts.example/o ');
  process.stdin.once('data', () => {
    if (mode === 'bad-code') {
      console.log('couldn\\'t log in: token exchange failed: oauth2: "invalid_grant" "Malformed auth code."');
      process.exit(1);
    }
    const payload =
      mode === 'jwt-only'
        ? { token: { refresh_token: 'r' }, id_token: jwt('jwt@example.com') }
        : { token: { refresh_token: 'r' }, id_token_email: 'new@example.com' };
    fs.writeFileSync(path.join(home, 'antigravity-acp', 'antigravity-oauth-token'),
      JSON.stringify(payload));
    process.exit(0);
  });
} else if (command.includes('login') && provider === 'codex')
  fs.writeFileSync(path.join(home, 'auth.json'), JSON.stringify({ tokens: { id_token: jwt('ann@example.com'), account_id: 'w' } }));
else if (command === 'login --device-auth')
  fs.writeFileSync(path.join(home, 'auth.json'), JSON.stringify({ 'https://auth.x.ai': {
    key: 'own', refresh_token: 'own', email: 'bea@example.com', user_id: 'bea',
    expires_at: new Date(Date.now() + 3600e3).toISOString() } }));
else if (command === 'usage --json') {
  const file = path.join(process.env.USERPROFILE, '.gemini/antigravity-cli/antigravity-oauth-token');
  fs.writeFileSync(path.join(dir, 'usage-read'), fs.readFileSync(file));
  if (mode === 'verify') console.error('Eligibility check failed. Verify your account to continue.');
  if (mode === 'eligible') console.log(JSON.stringify({status: 'SUCCESS', command: {name: 'usage', data: {
    groups: [{name: 'Gemini Models', buckets: [{window: '5h', remaining_fraction: 1, description: 'x'}]}]
  }}}));
}
`;

let dir: string;
let db: DatabaseSync;
let service: AccountService;
let key: Buffer;
let computer: Record<'grok' | 'antigravity', LoginReading>;
const theirs = () => path.join(dir, 'theirs');
const data = () => path.join(dir, 'data');
const home = (tool: string, id: number) => path.join(data(), 'accounts', tool, String(id));
const calls = () =>
  existsSync(path.join(dir, 'calls'))
    ? readFileSync(path.join(dir, 'calls'), 'utf8')
        .trim()
        .split('\n')
        .map(
          (l) =>
            JSON.parse(l) as Record<'provider' | 'home' | 'user' | 'file', string> & {
              args: string[];
            },
        )
    : [];
/** Every file of a folder, so that a change anywhere shows. */
const print = (folder: string): string =>
  createHash('sha256')
    .update(
      readdirSync(folder, { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile())
        .map((e) => path.join(e.parentPath, e.name))
        .sort()
        .map((f) => `${f}\n${readFileSync(f, 'latin1')}`)
        .join('\n'),
    )
    .digest('hex');

const grokLogin = (user: string, hours: number) =>
  JSON.stringify({
    'https://auth.x.ai': {
      key: `k-${user}`,
      refresh_token: `RENEWAL-${user}`,
      email: `${user}@example.com`,
      user_id: user,
      expires_at: new Date(Date.now() + hours * 3_600_000).toISOString(),
    },
  });
const agyLogin = (user: string) =>
  JSON.stringify({
    token: { access_token: 'a', refresh_token: `r-${user}`, expiry: '2020-01-01T00:00:00Z' },
    id_token_email: `${user}@example.com`,
  });
function keep(root: string, tool: 'grok' | 'antigravity', raw: string, id = '') {
  const folder = path.join(root, `${tool}-accounts`);
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, 'encryption.key'), key);
  const name =
    id ||
    (tool === 'grok'
      ? parseGrokAuth(raw).id
      : `acct_${createHash('sha256').update(raw).digest('hex').slice(0, 24)}`);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const bytes = Buffer.concat([cipher.update(raw, 'utf8'), cipher.final()]);
  writeFileSync(path.join(folder, `${name}.enc`), Buffer.concat([iv, cipher.getAuthTag(), bytes]));
  return name;
}
const added = async (tool: string) =>
  (await service.list(tool))[0]!.accounts.filter((a) => a.id !== null);
const make = () => {
  const cli = (p: string) => [process.execPath, path.join(dir, 'fake.cjs'), p, dir];
  return new AccountService(db, data(), {
    commands: Object.fromEntries(
      ['claude', 'codex', 'grok', 'antigravity', 'opencode'].map((p) => [p, cli(p)]),
    ),
    foundFolder: theirs(),
    look: { grok: () => computer.grok, antigravity: () => computer.antigravity },
  });
};
const ended = (id: number) =>
  vi.waitFor(() => expect(service.signInState(id).ended).toBe(true), {
    timeout: 20_000,
    interval: 20,
  });

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'pb-homes-'));
  mkdirSync(theirs());
  key = randomBytes(32);
  computer = { grok: { signedIn: false }, antigravity: { signedIn: false } };
  writeFileSync(path.join(dir, 'fake.cjs'), FAKE);
  db = new DatabaseSync(':memory:');
  db.exec(
    `CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);${ACCOUNTS_SCHEMA}${LINKED_ACCOUNTS_SCHEMA}${ACCOUNT_SOURCE_SCHEMA}`,
  );
  service = make();
});
afterEach(() => {
  service.stop();
  db.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

it('gives each saved Grok and Antigravity login a home, and leaves ProjectManager as it was', async () => {
  const bea = grokLogin('bea', 2);
  keep(theirs(), 'grok', bea);
  keep(theirs(), 'grok', grokLogin('me', 2));
  keep(theirs(), 'antigravity', agyLogin('cid'));
  computer.grok = {
    signedIn: true,
    email: 'me@example.com',
    org: parseGrokAuth(grokLogin('me', 2)).id,
  };
  const before = print(theirs());
  expect(await service.found()).toEqual({ count: 2, names: ['Antigravity', 'Grok'] });
  await service.linkFound();
  const [grok] = await added('grok');
  const [agy] = await added('antigravity');
  expect(grok).toMatchObject({
    label: 'bea',
    email: 'bea@example.com',
    status: 'ready',
    copied: true,
  });
  expect(agy).toMatchObject({
    label: 'cid',
    email: 'cid@example.com',
    status: 'ready',
    copied: false,
  });
  // It could sign ProjectManager out, so it is left behind.
  const auth = readFileSync(path.join(home('grok', grok!.id!), 'auth.json'), 'utf8');
  expect(auth).toContain('k-bea');
  expect(auth).not.toContain('RENEWAL');
  expect(service.env(grok!.id!)).toEqual({ GROK_HOME: home('grok', grok!.id!) });
  expect(service.inTurn('grok')).toEqual([null, grok!.id]);
  expect(service.inTurn('antigravity')).toEqual([agy!.id]);
  service.setPoolMode('antigravity', 'spread');
  expect((await service.list('antigravity'))[0]).toMatchObject({
    pool: true,
    poolMode: 'spread',
    noPool: null,
  });
  service.setPool('antigravity', false);
  expect(service.inTurn('antigravity')).toEqual([null]);
  service.setPool('antigravity', true);
  expect(service.inTurn('antigravity')).toEqual([agy!.id]);
  expect((await service.found()).count).toBe(0);
  await service.remove(grok!.id!);
  await service.remove(agy!.id!);
  expect(existsSync(home('grok', grok!.id!))).toBe(false);
  expect(existsSync(home('antigravity', agy!.id!))).toBe(false);
  expect(print(theirs())).toBe(before);
  expect(calls().flatMap((c) => c.args)).not.toContain('logout');
  expect((await service.found()).count).toBe(2);
});

it("follows ProjectManager's newer copy of a Grok login until it is signed in to here", async () => {
  keep(theirs(), 'grok', grokLogin('bea', -1));
  await service.linkFound();
  const row = (await added('grok'))[0]!;
  expect(row).toMatchObject({ status: 'signed-out', email: 'bea@example.com' });
  expect(row.reason).toContain('has run out');
  expect(() => service.env(row.id!)).toThrow('not signed in');
  keep(theirs(), 'grok', grokLogin('bea', 3));
  expect((await added('grok'))[0]).toMatchObject({ status: 'ready', reason: null });
  await service.startSignIn(row.id!, 'code');
  await ended(row.id!);
  expect((await added('grok'))[0]).toMatchObject({ status: 'ready', copied: false });
  keep(theirs(), 'grok', grokLogin('bea', 9));
  await service.list();
  expect(readFileSync(path.join(home('grok', row.id!), 'auth.json'), 'utf8')).toContain('"own"');
});

it('turns the copies this app made before into homes, once', async () => {
  const id = keep(data(), 'antigravity', agyLogin('cid'));
  const file = path.join(data(), 'antigravity-accounts', `${id}.enc`);
  const [row] = await added('antigravity');
  expect(row).toMatchObject({ label: 'cid', status: 'ready' });
  await service.remove(row!.id!);
  expect(existsSync(file)).toBe(false);
  keep(data(), 'antigravity', agyLogin('dee'));
  service = make();
  expect(await added('antigravity')).toEqual([]);
});

it('runs Antigravity in the folder of its login, for a chat, a sign-in and its usage', async () => {
  const { id } = service.add('antigravity', 'Mine');
  await expect(service.startSignIn(id!, 'browser')).rejects.toThrow('that way');
  await service.startSignIn(id!, 'code');
  await vi.waitFor(() => expect(service.signInState(id!).url).toBe('https://accounts.example/o'), {
    timeout: 20_000,
  });
  service.submitCode(id!, 'code');
  await ended(id!);
  expect((await added('antigravity'))[0]).toMatchObject({
    status: 'ready',
    email: 'new@example.com',
  });
  const own = home('antigravity', id!);
  const folder = ['--gemini-dir', own, '--app-data-dir', 'antigravity-acp'];
  expect(calls()[0]).toMatchObject({ args: ['acp', ...folder, '--login'], file: '1' });
  expect(structuredCommand('antigravity', ['agy'], own).argv).toEqual(['agy', 'acp', ...folder]);
  expect(structuredCommand('antigravity', ['agy']).argv).toEqual(['agy', 'acp']);
  await service.refreshUsage('antigravity', id);
  const usage = calls().at(-1)!;
  expect(usage.args).toEqual(['usage', '--json']);
  expect(path.dirname(usage.user)).toBe(own);
  expect(readFileSync(path.join(dir, 'usage-read'), 'utf8')).toContain('new@example.com');
  expect(readdirSync(own)).toEqual(['antigravity-acp']);
});

it('distinguishes missing usage from Google verification and restores the same login after a check', async () => {
  const { id } = service.add('antigravity', 'Mine');
  await service.startSignIn(id!, 'code');
  await vi.waitFor(() => expect(service.signInState(id!).url).toBeTruthy(), { timeout: 20_000 });
  service.submitCode(id!, 'code');
  await ended(id!);
  service.setPool('antigravity', true);
  const read = () => service.refreshUsage('antigravity', id);
  expect(await read()).toMatchObject({
    status: 'ready',
    usage: null,
    usageError: expect.any(String),
  });
  expect(service.inTurn('antigravity')).toContain(id);
  service.usage.reset('antigravity', id);
  writeFileSync(path.join(dir, 'mode'), 'verify');
  expect(await read()).toMatchObject({
    status: 'signed-out',
    verificationRequired: true,
    usage: null,
  });
  expect(service.inTurn('antigravity')).not.toContain(id);
  expect(() => service.env(id)).toThrow(/Verify/);
  // A cached refusal cannot be cleared by just finding the login in its home again.
  expect(await service.check(id!)).toMatchObject({ verificationRequired: true });
  service.usage.note('antigravity', id).triedAt -= 61_000;
  writeFileSync(path.join(dir, 'mode'), 'eligible');
  expect(await service.check(id!)).toMatchObject({
    id,
    status: 'ready',
    usage: { windows: [{ usedPercent: 0 }] },
    usageError: null,
  });
  expect(service.inTurn('antigravity')).toContain(id);
});

it('reads Antigravity email from id_token JWT, allows re-sign-in, and reports invalid codes clearly', async () => {
  writeFileSync(path.join(dir, 'mode'), 'jwt-only');
  const { id } = service.add('antigravity', 'Jwt');
  await service.startSignIn(id!, 'code');
  await vi.waitFor(() => expect(service.signInState(id!).url).toBe('https://accounts.example/o'), {
    timeout: 20_000,
  });
  service.submitCode(id!, 'code-1\r\n');
  await ended(id!);
  expect((await added('antigravity'))[0]).toMatchObject({
    status: 'ready',
    email: 'jwt@example.com',
  });
  // Re-sign-in when antigravity-acp already exists, with a bad code, reports an actionable error.
  writeFileSync(path.join(dir, 'mode'), 'bad-code');
  await service.startSignIn(id!, 'code');
  await vi.waitFor(() => expect(service.signInState(id!).url).toBe('https://accounts.example/o'), {
    timeout: 20_000,
  });
  service.submitCode(id!, 'bad');
  await ended(id!);
  expect(service.signInState(id!).error).toMatch(/invalid or expired/i);
});

it('signs in here to a login of ProjectManager without touching its folder', async () => {
  const linked = path.join(theirs(), 'codex-accounts', 'ann');
  mkdirSync(linked, { recursive: true });
  const jwt = `x.${Buffer.from('{"email":"ann@example.com"}').toString('base64url')}.y`;
  writeFileSync(
    path.join(linked, 'auth.json'),
    JSON.stringify({ tokens: { id_token: jwt, account_id: 'w' } }),
  );
  writeFileSync(
    path.join(theirs(), 'codex-accounts.json'),
    JSON.stringify({ accounts: [{ id: 'ann', email: 'ann@example.com' }] }),
  );
  await service.linkFound();
  const before = print(theirs());
  const { id } = (await added('codex'))[0]!;
  const signIns = () => calls().filter((c) => c.args.at(-1) === 'login');

  writeFileSync(path.join(dir, 'mode'), 'fail');
  await service.startSignIn(id!, 'browser');
  await ended(id!);
  expect((await added('codex'))[0]).toMatchObject({ status: 'ready', linked: true });
  expect(existsSync(home('codex', id!))).toBe(false);

  writeFileSync(path.join(dir, 'mode'), '');
  await service.startSignIn(id!, 'browser');
  await ended(id!);
  expect((await added('codex'))[0]).toMatchObject({ id, status: 'ready', linked: false });
  expect(service.homeEnv(id!)).toEqual({ CODEX_HOME: home('codex', id!) });
  expect(signIns().map((c) => c.home)).toEqual([home('codex', id!), home('codex', id!)]);
  await service.remove(id!);
  expect(print(theirs())).toBe(before);
});
