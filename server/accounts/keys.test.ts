import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CliAccount } from '../../shared/accounts.js';
import { openDb, type Db } from '../db.js';
import { ModelChooser } from '../team/models.js';
import { VaultKey } from '../vault/key.js';
import type { GoAnswer } from './openCodeKey.js';
import { registerAccountRoutes } from './routes.js';
import { AccountService } from './service.js';

const KEY = 'fake-go-key-one';
const windows = (usedPercent: number) => [
  {
    label: 'Weekly',
    windowMinutes: 10_080,
    usedPercent,
    resetsAt: new Date(Date.now() + 3600_000).toISOString(),
  },
];
const at = { providerId: 'opencode', label: 'Work' };

let dir: string;
let db: Db;
let service: AccountService;
let app: Hono;
let answers: Record<string, GoAnswer>;
let asked: string[];

const make = () =>
  new AccountService(db, dir, {
    key: new VaultKey(dir, false),
    foundFolder: path.join(dir, 'none'),
    commands: { opencode: [process.execPath, '-e', 'console.log("0 credentials")'] },
    askGo: async (key) => {
      asked.push(key);
      return answers[key] ?? { error: 'OpenCode does not accept this key', refused: true };
    },
  });

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'pb-keys-'));
  db = openDb(dir);
  answers = { [KEY]: { windows: windows(20) }, 'fake-go-key-two': { windows: windows(50) } };
  asked = [];
  service = make();
  app = new Hono();
  registerAccountRoutes(app, service);
});
afterEach(() => {
  service.stop();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const send = (method: string, url: string, body: unknown, headers = {}) =>
  app.request(url, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
const config = async (id: number, env: Record<string, string> = {}) =>
  JSON.parse((await service.withKey(id, env)).OPENCODE_CONFIG_CONTENT!) as {
    provider: Record<string, { options: { apiKey: string } }>;
  };
const keyOf = async (id: number) => (await config(id)).provider['opencode-go']!.options.apiKey;

describe('OpenCode logins by key', () => {
  it('keeps an accepted key where nobody can read it', async () => {
    const res = await send('POST', '/accounts/key', { ...at, key: KEY });
    expect(res.status).toBe(201);
    const text = await res.text();
    const account = JSON.parse(text) as CliAccount;
    expect(account).toMatchObject({ label: 'Work', status: 'ready', plan: 'Go' });
    expect(account.usage?.windows[0]?.usedPercent).toBe(20);
    const listed = JSON.stringify(await service.list('opencode'));
    // What a session saves with itself.
    expect(service.env(account.id)).toEqual({});
    expect(service.homeEnv(account.id!)).toEqual({});
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    const files = readdirSync(dir, { withFileTypes: true }).flatMap((f) =>
      f.isFile() ? [f.name] : [],
    );
    expect(files).toContain('projectbot.db');
    const saved = files.map((f) => readFileSync(path.join(dir, f), 'latin1')).join();
    for (const place of [text, listed, saved]) expect(place).not.toContain(KEY);
    expect(await keyOf(account.id!)).toBe(KEY);
  });

  it('counts added keys toward the cap, but allows replacing a key at the cap', async () => {
    const { id } = await service.saveKey(at, KEY);
    const add = db.prepare(
      "INSERT INTO cli_accounts(provider_id,label,created_at) VALUES ('opencode',?,?)",
    );
    for (let i = 2; i < 100; i++) add.run(String(i), new Date().toISOString());
    await expect(service.saveKey(at, 'fake-go-key-two')).rejects.toThrow('up to 100 accounts');
    expect(await keyOf(id!)).toBe(KEY);
    await service.saveKey(id!, 'fake-go-key-two');
    expect(await keyOf(id!)).toBe('fake-go-key-two');
  });

  it('saves nothing of a key that was refused or could not be checked', async () => {
    answers['fake-offline'] = { error: 'OpenCode could not be reached' };
    for (const key of ['fake-wrong', 'fake-offline', 'two words', '']) {
      const res = await send('POST', '/accounts/key', { ...at, key });
      expect(res.status).toBe(400);
      if (key) expect(await res.text()).not.toContain(key);
    }
    expect(asked).toEqual(['fake-wrong', 'fake-offline']);
    expect(db.prepare('SELECT COUNT(*) AS n FROM cli_accounts').get()).toEqual({ n: 0 });
  });

  it('takes a key only on this computer', async () => {
    const res = await send('POST', '/accounts/key', { ...at, key: KEY }, { 'x-pm-lan': '1' });
    const remote = await send('POST', '/accounts/key', { ...at, key: KEY }, { 'x-pm-remote': '1' });
    expect([res.status, remote.status]).toEqual([403, 403]);
    expect(asked).toEqual([]);
  });

  it('does not keep one key twice, not even at once', async () => {
    const both = await Promise.allSettled([
      service.saveKey(at, KEY),
      service.saveKey({ ...at, label: 'Again' }, KEY),
    ]);
    expect(both.map((b) => b.status).sort()).toEqual(['fulfilled', 'rejected']);
  });

  it('uses the saved Go login outside a pool and respects explicit pins and other models', async () => {
    const one = await service.saveKey(at, KEY);
    const two = await service.saveKey({ ...at, label: 'Home' }, 'fake-go-key-two');
    const go = { model: 'opencode-go/glm' };
    expect(service.inTurn('opencode', go)).toEqual([one.id]);
    expect(service.pick('opencode', { ...go, pinned: 'computer' })).toBeNull();
    expect(service.pick('opencode', { ...go, pinned: two.id })).toBe(two.id);
    expect(service.pick('opencode', { ...go, avoid: () => true })).toBeUndefined();
    expect(service.pick('opencode', { model: 'other/model' })).toBeNull();
    expect(
      (await service.list('opencode'))[0]!.accounts.filter((a) => a.inUse).map((a) => a.id),
    ).toEqual([one.id]);
  });

  it('gives each login its own key, and takes turns when one is used up', async () => {
    const one = await service.saveKey(at, KEY);
    const two = await service.saveKey({ ...at, label: 'Home' }, 'fake-go-key-two');
    expect(await keyOf(one.id!)).toBe(KEY);
    expect(await keyOf(two.id!)).toBe('fake-go-key-two');
    await service.checkComputer('opencode');
    service.setPool('opencode', true);
    // OpenCode itself has no Go key, so it is not in the turn.
    expect(service.inTurn('opencode')).toEqual([one.id, two.id]);
    expect(service.pick('opencode', { avoid: (id) => id === one.id })).toBe(two.id);
  });

  it('ends a login only when OpenCode refuses the key', async () => {
    const { id } = await service.saveKey(at, KEY);
    answers[KEY] = { error: 'OpenCode could not answer (500)' };
    expect(await service.check(id!)).toMatchObject({ status: 'ready' });
    // A model of another provider failed, and the key is still good.
    answers[KEY] = { windows: windows(30) };
    service.refused(id!);
    await expect.poll(() => asked.length).toBe(3);
    expect((await service.check(id!)).status).toBe('ready');
    answers[KEY] = { error: 'This key has no OpenCode Go plan', refused: true };
    expect(await service.check(id!)).toMatchObject({
      status: 'signed-out',
      reason: 'This key has no OpenCode Go plan.',
    });
    expect(() => service.env(id)).toThrow('is not signed in');
  });

  it('puts a new key in place of an old one, and forgets it when removed', async () => {
    const { id } = await service.saveKey(at, KEY);
    const renewed: unknown[] = [];
    service.renewed = (...login) => void renewed.push(login);
    expect(service.mark(id)).toBe('');
    const res = await send('PUT', `/accounts/${id}/key`, { key: 'fake-go-key-two' });
    // Bots that run still have the old one: they start anew, and what was held against it is over.
    expect(renewed).toEqual([['opencode', id]]);
    expect(service.mark(id)).toMatch(/^login:/);
    expect(await res.json()).toMatchObject({ id, label: 'Work', status: 'ready' });
    expect(await keyOf(id!)).toBe('fake-go-key-two');
    await service.remove(id!);
    expect(db.prepare('SELECT COUNT(*) AS n FROM cli_accounts').get()).toEqual({ n: 0 });
  });

  it('does not open a key that was moved to another login', async () => {
    const one = await service.saveKey(at, KEY);
    const two = await service.saveKey({ ...at, label: 'Home' }, 'fake-go-key-two');
    db.prepare(
      'UPDATE cli_accounts SET secret = (SELECT secret FROM cli_accounts WHERE id = ?) WHERE id = ?',
    ).run(one.id, two.id);
    await expect(service.withKey(two.id!, {})).rejects.toThrow('cannot be opened');
  });

  it('counts the plan only for models of the plan', async () => {
    const limits = { providerId: 'opencode', windows: windows(100), asOf: '', source: '' };
    const chooser = new ModelChooser(() => limits);
    const target = { providerId: 'opencode', accountId: 1, reasoningEffort: null };
    expect(chooser.held({ ...target, model: 'opencode-go/glm' })).not.toBeNull();
    expect(chooser.held({ ...target, model: 'ollama/mine' })).toBeNull();
    expect(chooser.held({ ...target, model: null })).toBeNull();
  });
});
