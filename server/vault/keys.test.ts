import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { VaultKeyInput } from '../../shared/vault.js';
import { openDb, type Db } from '../db.js';
import { LAN_HEADER, REMOTE_HEADER } from '../fromOutside.js';
import { insertProject } from '../store.js';
import { VaultKey } from './key.js';
import { VaultKeys } from './keys.js';
import { registerVaultRoutes } from './routes.js';
import { VaultService } from './service.js';

const VALUE = 'made-up-value-123';
let dir: string;
let db: Db;
let keys: VaultKeys;
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'pb-keys-'));
  db = openDb(dir);
  for (const id of [1, 2]) insertProject(db, `p${id}`, path.join(dir, `p${id}`));
  keys = new VaultKeys(db, new VaultKey(dir, false));
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
const input = (more: Partial<VaultKeyInput> = {}): VaultKeyInput => ({
  name: 'Weather',
  variable: 'WEATHER_API_KEY',
  value: VALUE,
  usedBy: [7],
  ...more,
});

it('gives a key to the chosen bots of its project only', async () => {
  await keys.save(1, null, input());
  expect(await keys.env(1, 7)).toEqual({ WEATHER_API_KEY: VALUE });
  expect(keys.names(1, 7)).toEqual(['WEATHER_API_KEY (Weather)']);
  for (const [project, bot] of [
    [1, 8],
    [2, 7],
  ] as const) {
    expect(await keys.env(project, bot)).toEqual({});
    expect(keys.mark(project, bot)).toBe('');
  }
});

it('never tells the value, and keeps it unreadable on disk', async () => {
  const saved = await keys.save(1, null, input());
  expect(JSON.stringify([saved, keys.list(1), keys.names(1, 7), keys.mark(1, 7)])).not.toContain(
    VALUE,
  );
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  expect(readFileSync(path.join(dir, 'projectbot.db')).includes(VALUE)).toBe(false);
});

it('marks a change of the value and of who has it, and not a new name', async () => {
  const saved = await keys.save(1, null, input());
  const mark = keys.mark(1, 7);
  await keys.save(1, saved.id, input({ name: 'Rain', value: undefined }));
  expect(keys.mark(1, 7)).toBe(mark);
  await keys.save(1, saved.id, input({ value: 'another-value' }));
  expect(keys.mark(1, 7)).not.toBe(mark);
  keys.remove(saved.id);
  expect(keys.mark(1, 7)).toBe('');
});

it('refuses names that steer the computer, the app or the tool that runs the bot', async () => {
  for (const variable of [
    'PATH',
    'NODE_OPTIONS',
    'ANTHROPIC_API_KEY',
    'OPENAI_API_KEY',
    'CODEX_HOME',
    'GH_TOKEN',
    'PM_BOARD_TOKEN',
    'LD_PRELOAD',
  ])
    await expect(keys.save(1, null, input({ variable }))).rejects.toThrow('Choose another name');
});

it('wants the key again for another variable, and one key per variable', async () => {
  const saved = await keys.save(1, null, input());
  await expect(
    keys.save(1, saved.id, input({ variable: 'RAIN_KEY', value: undefined })),
  ).rejects.toThrow('paste the key again');
  await expect(keys.save(1, null, input({ name: 'Two' }))).rejects.toThrow('saved already');
  await expect(keys.save(2, saved.id, input())).rejects.toThrow('Not found');
});

it('answers on this computer only', async () => {
  const app = new Hono();
  app.onError((e, c) => c.json({ error: e.message }, (e as { status?: 403 }).status ?? 500));
  registerVaultRoutes(app, db, new VaultService(db, new VaultKey(dir, false)), keys);
  const post = (headers: Record<string, string> = {}) =>
    app.request('/projects/1/vault/keys', {
      method: 'POST',
      headers,
      body: JSON.stringify(input()),
    });
  for (const header of [LAN_HEADER, REMOTE_HEADER])
    expect((await post({ [header]: '1' })).status).toBe(403);
  const made = await post();
  expect(made.status).toBe(201);
  expect(await made.text()).not.toContain(VALUE);
});

it('tells a bot when to use a key, and again when that changes, but never the key', async () => {
  const saved = await keys.save(1, null, input({ hint: 'For the test shop only' }));
  expect(keys.names(1, 7)).toEqual(['WEATHER_API_KEY (Weather: For the test shop only)']);
  const before = keys.mark(1, 7);
  const rest = input({ value: undefined });
  // Left out it stays.
  expect((await keys.save(1, saved.id, rest)).hint).toBe('For the test shop only');
  expect(keys.mark(1, 7)).toBe(before);
  await keys.save(1, saved.id, { ...rest, hint: '' });
  expect(keys.names(1, 7)).toEqual(['WEATHER_API_KEY (Weather)']);
  expect(keys.mark(1, 7)).not.toBe(before);
  // Typed now or saved before.
  for (const again of [input(), rest])
    await expect(keys.save(1, saved.id, { ...again, hint: `It is ${VALUE}` })).rejects.toThrow(
      'Take the secret out of it',
    );
});
