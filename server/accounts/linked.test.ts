import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ProviderLimits, UsageWindow } from '../../shared/limits.js';
import { ACCOUNT_SOURCE_SCHEMA, ACCOUNTS_SCHEMA, LINKED_ACCOUNTS_SCHEMA } from './schema.js';
import type { LoginReading } from './drivers.js';
import { AccountService } from './service.js';
import { FRESH_MS, UsageBook, type UsageNote } from './usage.js';

// Signed in unless the folder holds "expired"; answers usage as the real CLIs do.
const FAKE = `
const fs = require('node:fs'), path = require('node:path');
const [provider, log, ...args] = process.argv.slice(2);
const home = process.env[provider === 'claude' ? 'CLAUDE_CONFIG_DIR' : 'CODEX_HOME'] || '';
const command = args.filter((a) => a !== '-c' && !a.startsWith('cli_auth')).join(' ');
fs.appendFileSync(log, command + '|' + home + '\\n');
const say = (m) => console.log(JSON.stringify(m));
if (command === 'auth status') say({ loggedIn: !!home });
else if (command === 'login status') process.exit(home ? 0 : 1);
else if (command === 'app-server' || command.startsWith('-p')) {
  require('node:readline').createInterface({ input: process.stdin }).on('line', (l) => {
    const m = JSON.parse(l);
    if (m.method === 'initialize') say({ id: 1, result: {} });
    if (m.method === 'account/rateLimits/read')
      say(fs.existsSync(path.join(home, 'expired'))
        ? { id: 2, error: { message: 'Your access token could not be refreshed. Please log in again.' } }
        : { id: 2, result: { rateLimits: { primary: { usedPercent: 12, windowDurationMins: 300, resetsAt: 1798194179 } } } });
    if (m.request && m.request.subtype === 'get_usage')
      say({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id,
        response: { rate_limits: { five_hour: { utilization: 30, resets_at: '2026-12-25T15:00:00Z' } } } } });
  });
}`;

let dir: string;
let db: DatabaseSync;
let service: AccountService;
const other = () => path.join(dir, 'other');
const jwt = (email: string) =>
  `x.${Buffer.from(JSON.stringify({ email })).toString('base64url')}.y`;

function save(provider: 'claude' | 'codex', ids: string[], active: string | null = null) {
  for (const id of ids) {
    const home = path.join(other(), `${provider}-accounts`, id);
    mkdirSync(home, { recursive: true });
    if (provider === 'claude') writeFileSync(path.join(home, '.credentials.json'), '{}');
    else
      writeFileSync(
        path.join(home, 'auth.json'),
        JSON.stringify({ tokens: { id_token: jwt(`${id}@example.com`), account_id: 'w' } }),
      );
  }
  writeFileSync(
    path.join(other(), `${provider}-accounts.json`),
    JSON.stringify({
      activeProfileId: active,
      accounts: ids.map((id) => ({ id, email: `${id}@example.com`, plan: 'team' })),
    }),
  );
}
/** Who this computer is signed in as. */
let computer: Record<'grok' | 'antigravity', LoginReading>;
const calls = () => readFileSync(path.join(dir, 'log'), 'utf8');

beforeEach(() => {
  computer = { grok: { signedIn: false }, antigravity: { signedIn: false } };
  dir = mkdtempSync(path.join(os.tmpdir(), 'pb-linked-'));
  mkdirSync(other());
  writeFileSync(path.join(dir, 'fake.cjs'), FAKE);
  db = new DatabaseSync(':memory:');
  db.exec(
    `CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);${ACCOUNTS_SCHEMA}${LINKED_ACCOUNTS_SCHEMA}${ACCOUNT_SOURCE_SCHEMA}`,
  );
  const cli = (p: string) => [
    process.execPath,
    path.join(dir, 'fake.cjs'),
    p,
    path.join(dir, 'log'),
  ];
  vi.stubEnv('CODEX_HOME', path.join(dir, 'none'));
  vi.stubEnv('CLAUDE_CONFIG_DIR', undefined);
  service = new AccountService(db, path.join(dir, 'data'), {
    commands: {
      claude: cli('claude'),
      codex: cli('codex'),
      opencode: cli('opencode'),
      grok: [process.execPath, path.join(dir, 'grok.cjs')],
      antigravity: ['pb-no-such-program'],
      muse: ['pb-no-such-program'],
    },
    foundFolder: other(),
    look: { grok: () => computer.grok, antigravity: () => computer.antigravity },
    readCodexWorkspace: async () => null,
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  service.stop();
  db.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

it('uses saved logins from their own folders, once each', async () => {
  save('codex', ['ann', 'bob']);
  save('claude', ['cat']);
  expect(await service.found()).toEqual({ count: 3, names: ['Claude', 'Codex'] });
  const all = (await service.linkFound()).flatMap((p) => p.accounts).filter((a) => a.id !== null);
  expect(all.map((a) => [a.label, a.status, a.email, a.linked])).toEqual([
    ['cat', 'ready', 'cat@example.com', true],
    ['ann', 'ready', 'ann@example.com', true],
    ['bob', 'ready', 'bob@example.com', true],
  ]);
  const ann = all[1]!.id!;
  expect(service.env(ann)).toEqual({ CODEX_HOME: path.join(other(), 'codex-accounts', 'ann') });
  expect((await service.found()).count).toBe(0);
});

it('never signs a linked login out or deletes it', async () => {
  save('codex', ['ann']);
  await service.linkFound();
  const id = service['rows']('codex')[0]!.id;
  await service.remove(id);
  expect(existsSync(path.join(other(), 'codex-accounts', 'ann', 'auth.json'))).toBe(true);
  expect(calls()).not.toContain('logout');
  expect((await service.found()).count).toBe(1);
});

it('leaves alone the Claude login that this computer uses now', async () => {
  save('claude', ['cat', 'dan'], 'cat');
  await service.linkFound();
  const [cat, dan] = service['rows']('claude').map((r) => r.id);
  expect(() => service.env(cat!)).toThrow("shares this computer's CLI login");
  await service.refreshUsage('claude', cat!);
  expect(calls()).not.toMatch(/^-p/m); // A temp folder's random name may hold it.
  expect(service.inTurn('claude')).toEqual([dan]);
});

it('reads the plan usage of a login, and says when the provider refuses it', async () => {
  save('codex', ['ann', 'bob']);
  save('claude', ['cat']);
  writeFileSync(path.join(other(), 'codex-accounts', 'bob', 'expired'), '');
  await service.linkFound();
  const [ann, bob] = service['rows']('codex').map((r) => r.id);
  const cat = service['rows']('claude')[0]!.id;
  const read = (p: string, id: number) => service.refreshUsage(p, id);
  expect((await read('codex', ann!)).usage!.windows).toMatchObject([
    { label: '5-hour', usedPercent: 12 },
  ]);
  expect((await read('claude', cat)).usage!.windows).toMatchObject([
    { label: '5-hour', usedPercent: 30 },
  ]);
  const refused = await read('codex', bob!);
  expect(refused).toMatchObject({ status: 'signed-out', usage: null });
  expect(refused.usageError).toContain('log in again');
});

it('asks about the login of this computer, and tells why there is no answer', async () => {
  const grok = (answer: string) =>
    writeFileSync(
      path.join(dir, 'grok.cjs'),
      `require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
        const { id, method } = JSON.parse(l);
        const answer = method === 'initialize' ? { result: {} } : ${answer};
        console.log(JSON.stringify({ id, ...answer }));
      });`,
    );
  const seen = async (providerId: string) => {
    const { status, usage, usageError } = await service.refreshUsage(providerId, null);
    return [status, usage?.windows[0]?.usedPercent ?? null, usageError];
  };
  computer.grok = { signedIn: true, email: 'me@example.com' };
  grok('{ result: { config: { creditUsagePercent: 54 } } }');
  expect(await seen('grok')).toEqual(['ready', 54, null]);
  expect(await seen('antigravity')).toEqual(['signed-out', null, 'Antigravity is not installed']);
  const own = service.plans().filter((p) => p.accountId === null);
  expect(own.map((p) => p.providerId)).toEqual(['claude', 'codex', 'grok', 'muse']);
  grok('{ error: { message: "Not signed in" } }');
  service.usage['notes'].clear();
  expect(await seen('grok')).toEqual(['signed-out', null, 'Not signed in']);
});

const window = (usedPercent: number): UsageWindow => ({
  label: '5-hour',
  windowMinutes: 300,
  usedPercent,
  resetsAt: null,
});

it('asks one login at a time, not again while fresh, and waits longer after each failure', async () => {
  let now = 1_000_000_000;
  let open = 0;
  let most = 0;
  let fail = false;
  const asked: string[] = [];
  let saved: Record<string, UsageNote> = {};
  const book = new UsageBook(
    async (_p, id) => {
      asked.push(String(id));
      most = Math.max(most, ++open);
      await new Promise((r) => setTimeout(r, 1));
      open--;
      return fail ? { error: 'down' } : { windows: [window(10)] };
    },
    { load: () => saved, save: (n) => (saved = n) },
    () => now,
  );
  const settle = () => new Promise((r) => setTimeout(r, 30));
  book.get('codex', 1);
  await settle();
  expect(asked).toEqual([]); // Not before the app has started.
  book.start();
  for (const id of [1, 2, 1, 3]) book.get('codex', id);
  await settle();
  expect([asked, most]).toEqual([['1', '2', '3'], 1]);
  now += FRESH_MS - 1;
  book.get('codex', 1);
  await settle();
  expect(asked).toHaveLength(3);
  fail = true;
  const waits: number[] = [];
  for (let i = 0; i < 5; i++) {
    now = Math.max(now, book.note('codex', 1).nextAt);
    book.get('codex', 1);
    await settle();
    waits.push((book.note('codex', 1).nextAt - now) / 60_000);
  }
  expect(waits).toEqual([5, 10, 20, 40, 60]);
  // The last good reading stays, and what a CLI at work says ends the wait.
  expect(book.get('codex', 1)!.windows[0]!.usedPercent).toBe(10);
  book.report(1, {
    providerId: 'codex',
    windows: [window(50)],
    asOf: '',
    source: '',
  } as ProviderLimits);
  expect(book.note('codex', 1)).toMatchObject({ failures: 0, error: null });
  expect(saved['codex#1']!.limits!.windows[0]!.usedPercent).toBe(50);
});
