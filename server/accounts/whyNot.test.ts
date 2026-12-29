import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { openDb } from '../db.js';
import { migrateTeam } from '../team/schema.js';
import { AccountService } from './service.js';
import { UsageBook } from './usage.js';
import { claudeWhy } from './whyNot.js';

const ends: (() => void)[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const end of ends.splice(0).reverse()) end();
});

const LIMITED = `[DEBUG] fetchUtilization: GET /api/oauth/usage (attempt 1)
[DEBUG] fetchUtilization: 429 remembered for this bearer; not asking again for 3493s
[ERROR] Failed to load usage data: Request failed with status code 429`;

it('knows why Claude Code has no usage, by the kind of error alone', () => {
  const failed = (reason: string) =>
    claudeWhy(`x\n[ERROR] Failed to load usage data: ${reason}\ny`);
  expect(claudeWhy(LIMITED)).toEqual({
    error: expect.stringContaining('too often') as string,
    waitMs: 3_493_000,
  });
  expect(failed('Request failed with status code 401')!.error).toContain('did not want');
  expect(failed('Request failed with status code 503')!.error).toContain('trouble');
  expect(failed('connect ECONNREFUSED 127.0.0.1:9')!.error).toContain('No connection');
  expect(failed('getaddrinfo ENOTFOUND api.anthropic.com')!.error).toContain('No connection');
  // An error of something else in the same log is no reason.
  expect(claudeWhy('[ERROR] Failed to fetch MCP registry: connect ECONNREFUSED')).toBeNull();
  expect(failed('something new at S:/private/folder')).toBeNull();
});

it('does not ask again before Claude would, and never waits longer than an hour', async () => {
  let now = 1_000_000;
  const wait = async (waitMs: number) => {
    const book = new UsageBook(
      async () => ({ error: 'Too often', waitMs }),
      { load: () => ({}), save: () => undefined },
      () => now,
    );
    now += 1;
    return ((await book.refresh('claude', null)).nextAt - now) / 60_000;
  };
  expect(await wait(0)).toBe(5);
  expect(await wait(20 * 60_000)).toBe(20);
  expect(await wait(9 * 3_600_000)).toBe(60);
});

it('reads the log of the one run that asks, and leaves none behind', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'projectbot-why-'));
  const db = openDb(':memory:');
  migrateTeam(db);
  const script = path.join(dir, 'fake.cjs');
  writeFileSync(
    script,
    `const fs = require('node:fs');
const args = process.argv.slice(2);
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true, email: 'one@example.com' })); process.exit(0); }
const log = args[args.indexOf('--debug-file') + 1];
fs.writeFileSync(${JSON.stringify(path.join(dir, 'where'))}, log);
fs.writeFileSync(log, ${JSON.stringify(LIMITED)});
require('node:readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l);
  console.log(JSON.stringify({ type: 'control_response', response: {
    subtype: 'success', request_id: m.request_id, response: { rate_limits: null } } }));
});`,
  );
  const service = new AccountService(db, path.join(dir, 'data'), {
    commands: { claude: [process.execPath, script] },
  });
  ends.push(() => {
    service.stop();
    db.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  const account = await service.refreshUsage('claude', null);
  expect(account.usageError).toContain('too often');
  expect(account.status).toBe('ready');
  const log = readFileSync(path.join(dir, 'where'), 'utf8');
  expect(existsSync(path.dirname(log))).toBe(false);
});
