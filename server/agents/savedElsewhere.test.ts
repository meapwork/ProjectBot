import { createCipheriv, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { GrokAccounts } from './grokAccounts.js';
import { idsElsewhere, readElsewhere } from './savedElsewhere.js';

// Every login here is made up.
let dir: string;
let theirs: string;
let key: Buffer;

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'pb-elsewhere-'));
  theirs = path.join(dir, 'theirs');
  key = randomBytes(32);
  mkdirSync(path.join(theirs, 'grok-accounts'), { recursive: true });
  writeFileSync(path.join(theirs, 'grok-accounts', 'encryption.key'), key);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const login = (user: string, token: string, hours: number) =>
  JSON.stringify({
    'https://auth.x.ai': {
      key: token,
      refresh_token: `r-${token}`,
      email: `${user}@example.com`,
      user_id: user,
      expires_at: new Date(Date.now() + hours * 3_600_000).toISOString(),
    },
  });

function keep(id: string, raw: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const bytes = Buffer.concat([cipher.update(raw, 'utf8'), cipher.final()]);
  writeFileSync(
    path.join(theirs, 'grok-accounts', `${id}.enc`),
    Buffer.concat([iv, cipher.getAuthTag(), bytes]),
  );
}

/** The id Grok's store gives a login. */
async function idOf(raw: string) {
  const store = new GrokAccounts(mkdtempSync(path.join(dir, 'probe-')), dir, fetch, null);
  return (await store.import(raw)).accounts[0]!.id;
}

const mine = (from: string | null = theirs) =>
  new GrokAccounts(path.join(dir, 'mine'), path.join(dir, 'home'), fetch, null, from);

it('brings over a saved login and leaves the original alone', async () => {
  const raw = login('ann', 'one', 5);
  const id = await idOf(raw);
  keep(id, raw);
  const store = mine();
  expect(store.unsaved()).toEqual([id]);
  const state = await store.bring();
  expect(state.accounts.map((a) => a.email)).toEqual(['ann@example.com']);
  expect(store.unsaved()).toEqual([]);
  expect(readElsewhere(theirs, 'grok', id)).toBe(raw);
});

it('uses the newer copy after the other app renewed it, and never an older one', async () => {
  const old = login('ann', 'one', -1);
  const id = await idOf(old);
  keep(id, old);
  const store = mine();
  await store.bring();
  expect(store.state().accounts[0]!.usageStatus).toBe('expired');
  keep(id, login('ann', 'two', 5));
  expect(store.state().accounts[0]!.usageStatus).not.toBe('expired');
  keep(id, old);
  expect(store.state().accounts[0]!.usageStatus).not.toBe('expired');
});

it('brings the readable logins when one is damaged', async () => {
  const good = login('ann', 'one', 5);
  keep(await idOf(good), good);
  keep('grok_' + '0'.repeat(32), 'not a login');
  writeFileSync(path.join(theirs, 'grok-accounts', `grok_${'1'.repeat(32)}.enc`), 'junk');
  expect((await mine().bring()).accounts).toHaveLength(1);
});

it('has nothing to offer without the other app, and refuses a made-up name', () => {
  expect(mine(null).unsaved()).toEqual([]);
  expect(idsElsewhere(path.join(dir, 'nowhere'), 'grok')).toEqual([]);
  expect(readElsewhere(theirs, 'grok', '../../secret')).toBeNull();
});
