import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { Backup } from '../../shared/backup.js';
import { openDb, type Db } from '../db.js';
import { getSetting, insertProject, setSetting } from '../store.js';
import { TeamStore } from '../team/store.js';
import { serveBroken } from './brokenPage.js';
import { outdated } from './files.js';
import { checkDb, isDamage } from './copy.js';
import { putBack, wantBack } from './restore.js';
import { PUT_BACK } from './settings.js';
import { Backups } from './service.js';

const FILE = '11111111-2222-3333-4444-555555555555__plan.png';
const DAY = 86_400_000;
let root: string;
let data: string;
let other: string;
let now: number;
let db: Db;
let store: TeamStore;
let backups: Backups;
let thread: number;

const say = (body: string, at = '2026-12-01T10:00:00.000Z', more = {}) => {
  const { id } = store.insertMessage(
    { kind: 'request', from_thread: null, from_name: null, to_thread: thread, body },
    at,
  );
  store.patchMessage(id, { status: 'completed', answer: `Noted: ${body}`, ended_at: at, ...more });
  return id;
};
/** Everything below a folder, as raw bytes. */
const bytes = (dir: string): string =>
  readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .map((f) => path.join(dir, f))
    .filter((f) => statSync(f).isFile())
    .map((f) => readFileSync(f, 'latin1'))
    .join('\n');
const said = () => db.prepare('SELECT body FROM team_messages ORDER BY id').all();
const open = () => {
  db = openDb(data);
  store = new TeamStore(db);
};
/** As a start of the app does it. */
const startWith = async (b: Backup, saved = true) => {
  wantBack(data, b, saved, new Date(now));
  db.close();
  const why = await putBack(data);
  open();
  return why;
};

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'pb-backup-'));
  data = path.join(root, 'data');
  other = path.join(root, 'other disk');
  mkdirSync(path.join(data, 'attachments', 'chat'), { recursive: true });
  mkdirSync(other);
  now = Date.parse('2026-12-26T12:00:00Z');
  open();
  const shop = insertProject(db, 'Shop', path.join(root, 'shop'));
  const bot = Number(
    db
      .prepare(
        `INSERT INTO team_agents (project_id, name, title, instructions, targets_json, created_at)
         VALUES (?, 'Atlas', '', '', '[]', '')`,
      )
      .run(shop).lastInsertRowid,
  );
  thread = store.insertThread(bot, 'Main', true, '2026-12-01').id;
  backups = new Backups(data, () => now);
});
afterEach(async () => {
  await backups.stop();
  if (db.isOpen) db.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

it('puts back what was there, with its files, and saves nothing that lets somebody in', async () => {
  say('The gate is green');
  writeFileSync(path.join(data, 'attachments', 'chat', FILE), 'PICTURE');
  writeFileSync(path.join(data, 'vault.key'), 'THE-KEY');
  setSetting(db, 'theme', 'dark');
  setSetting(db, 'lan_access', { enabled: true, devices: ['OLD-DEVICE'] });
  setSetting(db, 'remote_access', { totp: 'TOTP-SECRET' });
  setSetting(db, 'board-mcp-owner:session:1:x', 'BOARD-TOKEN');
  db.prepare(
    `INSERT INTO team_apps (project_id, name, key_hash, bots_json, created_at) VALUES (1, 'Old app', 'HASH-OLD', '[]', '')`,
  ).run();
  backups.setFolder(other);
  const made = await backups.make('hand');
  expect(made).toMatchObject({ why: 'hand', folder: other, tooNew: false });
  const raw = bytes(other);
  expect(raw).toContain('The gate is green');
  expect(raw).toContain('PICTURE');
  for (const secret of ['THE-KEY', 'OLD-DEVICE', 'TOTP-SECRET', 'BOARD-TOKEN', 'HASH-OLD'])
    expect(raw).not.toContain(secret);

  // The device and the app are turned away, and the talk goes on.
  setSetting(db, 'lan_access', { enabled: true, devices: ['NEW-DEVICE'] });
  setSetting(db, 'card_id_high_water', 40);
  db.exec('DELETE FROM team_apps');
  say('Said later');
  rmSync(path.join(data, 'attachments', 'chat', FILE));
  expect(await startWith(made)).toBeNull();

  expect(said()).toEqual([{ body: 'The gate is green' }]);
  expect(readFileSync(path.join(data, 'attachments', 'chat', FILE), 'utf8')).toBe('PICTURE');
  expect(getSetting(db, 'theme')).toBe('dark');
  expect(getSetting(db, 'lan_access')).toEqual({ enabled: true, devices: ['NEW-DEVICE'] });
  expect(getSetting(db, 'card_id_high_water')).toBe(40);
  expect(db.prepare('SELECT * FROM team_apps').all()).toEqual([]);
  expect(existsSync(path.join(data, 'put-back.json'))).toBe(false);
  // It has the old secrets, and there is a backup of it.
  expect(backups.state(false).damaged).toEqual([]);
});

it('lets nothing start by itself after one was put back', async () => {
  const session = Number(
    db
      .prepare(
        `INSERT INTO agent_sessions (project_id, name, command_json, cwd, created_at, started_at, log_path)
         VALUES (1, 'Atlas', '[]', '', '', '', '')`,
      )
      .run().lastInsertRowid,
  );
  store.patchThread(thread, { session_id: session, briefed_session: session });
  say('Order it now', undefined, { status: 'queued', answer: null, ended_at: null });
  const routine = (schedule: object) =>
    db
      .prepare(
        `INSERT INTO routines (project_id, agent_id, title, task, schedule_json, active, next_at, created_at, catch_up)
         VALUES (1, 1, 'R', 'T', ?, 1, '2026-12-26T12:01:00Z', '', 1)`,
      )
      .run(JSON.stringify(schedule));
  routine({ kind: 'every', minutes: 60 });
  routine({ kind: 'once', at: '2026-12-26T12:01:00Z' });
  const made = await backups.make('hand');
  now += 3 * DAY;
  expect(await startWith(made)).toBeNull();

  expect(db.prepare('SELECT desired_state FROM agent_sessions').all()).toEqual([
    { desired_state: 'stopped' },
  ]);
  expect(db.prepare('SELECT status FROM team_messages').all()).toEqual([{ status: 'interrupted' }]);
  expect(store.thread(thread)).toMatchObject({ session_id: null, briefed_session: null });
  expect(getSetting(db, PUT_BACK)).toBe(true);
  const [every, once] = db.prepare('SELECT active, next_at FROM routines ORDER BY id').all();
  expect(every!.active).toBe(1);
  expect(Date.parse(every!.next_at as string)).toBeGreaterThan(Date.now());
  // Its time is in the past for this app, or it is still to come for the clock of this test.
  expect(once!.active).toBe(Date.parse('2026-12-26T12:01:00Z') > Date.now() ? 1 : 0);
});

it('takes a deleted message out of every backup, also of one that was out of reach', async () => {
  const secret = say('The code is 48213');
  say('Water the roses', '2026-12-02T10:00:00.000Z', {
    from_thread: thread,
    from_name: 'Atlas',
    context: 'They said 48213',
  });
  store.patchThread(thread, { handoff: 'Extract with 48213' });
  await backups.make('hand');
  backups.setFolder(other);
  now += DAY;
  await backups.make('hand');
  expect(bytes(path.join(data, 'backups'))).toContain('48213');

  // The other disk is away.
  renameSync(other, `${other} away`);
  const row = store.message(secret)!;
  backups.forget([{ id: secret, at: row.created_at }], row.created_at);
  await backups.settle();
  expect(bytes(path.join(data, 'backups')).includes('48213')).toBe(false);
  expect(bytes(path.join(data, 'backups'))).toContain('Water the roses');
  expect(bytes(`${other} away`)).toContain('48213');

  renameSync(`${other} away`, other);
  await backups.settle();
  expect(bytes(other).includes('48213')).toBe(false);
  expect(bytes(other)).toContain('Water the roses');
  expect(backups.state(false).backups).toHaveLength(2);
});

it('keeps a backup that cannot be cleaned now, and never puts back what was deleted', async () => {
  const bot = store.thread(thread)!.agent_id;
  const side = store.insertThread(bot, 'The code is 48213', false, '2026-12-01').id;
  thread = side;
  const secret = say('The code is 48213');
  const made = await backups.make('hand');
  // Something is in the way, as on a full disk.
  writeFileSync(path.join(data, 'backup-clean'), '');
  const blocked = path.join(made.folder, made.id, 'projectbot.db.new');
  mkdirSync(blocked);
  const at = store.message(secret)!.created_at;
  backups.forget([{ id: secret, at }], at);
  await backups.settle();
  expect(backups.state(false).backups).toHaveLength(1);
  expect(backups.state(false).failed).toContain('still in the backup');
  expect(bytes(made.folder)).toContain('48213');

  // The page for a damaged database puts it back without asking whether anything waits.
  expect(await startWith(made)).toBeNull();
  expect(said()).toEqual([]);
  expect(store.thread(side)!.title).toMatch(/^New thread/);
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  expect(readFileSync(path.join(data, 'projectbot.db'), 'latin1').includes('48213')).toBe(false);

  rmSync(blocked, { recursive: true });
  await backups.settle();
  expect(bytes(made.folder).includes('48213')).toBe(false);
});

it('finds a bad page in the middle, which opening does not', async () => {
  for (let n = 0; n < 400; n++) say(`Line ${n} ${'x'.repeat(200)}`);
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  db.close();
  const file = path.join(data, 'projectbot.db');
  const raw = readFileSync(file);
  const at = Math.floor(raw.indexOf('Line 200 ') / 4096) * 4096;
  raw.fill(0xff, at, at + 4096);
  writeFileSync(file, raw);
  open();
  db.close();
  await expect(checkDb(file)).rejects.toThrow('damaged');
});

it('gives access of now to nothing else that has the same number', async () => {
  const made = await backups.make('hand');
  const routine = (at: string) =>
    db
      .prepare(
        `INSERT INTO routines (project_id, agent_id, title, task, schedule_json, active, created_at)
         VALUES (1, 1, 'R', 'T', '{"kind":"web"}', 1, ?)`,
      )
      .run(at);
  routine('2026-12-20');
  const older = await backups.make('hand');
  db.exec('DELETE FROM routines; DELETE FROM sqlite_sequence');
  routine('2026-12-25');
  db.exec(`INSERT INTO routine_hooks (routine_id, address, secret) VALUES (1, 'address', x'00')`);
  db.prepare(
    `INSERT INTO team_apps (project_id, name, key_hash, bots_json, created_at) VALUES (1, 'App', 'H', '[1,2]', '')`,
  ).run();
  expect(await startWith(older)).toBeNull();
  expect(db.prepare('SELECT * FROM routine_hooks').all()).toEqual([]);
  expect(db.prepare('SELECT bots_json FROM team_apps').all()).toEqual([{ bots_json: '[1]' }]);
  expect(await startWith(made)).toBeNull();
});

it('does not take out another message that has the number of a deleted one', async () => {
  const id = say('Keep me');
  await backups.make('hand');
  backups.forget([{ id, at: '2020-01-01T00:00:00.000Z' }], '2020-01-01T00:00:00.000Z');
  await backups.settle();
  expect(bytes(path.join(data, 'backups'))).toContain('Keep me');
});

it('puts one back over a damaged database with an old log beside it, and nobody gets in', async () => {
  say('Still here');
  setSetting(db, 'lan_access', { enabled: true });
  const made = await backups.make('day');
  db.close();
  const file = path.join(data, 'projectbot.db');
  writeFileSync(file, Buffer.alloc(8192, 'broken'));
  writeFileSync(`${file}-wal`, 'an old log');
  let error: unknown;
  try {
    openDb(data);
  } catch (e) {
    error = e;
  }
  expect(isDamage(error)).toBe(true);
  // A copy of it is no backup, and the good one stays.
  await expect(backups.make('hand')).rejects.toThrow('damaged');
  expect(backups.state(false)).toMatchObject({ backups: [{ id: made.id }] });
  expect(backups.state(false).failed).toContain('damaged');

  wantBack(data, made, false);
  expect(await putBack(data)).toBeNull();
  open();
  expect(said()).toEqual([{ body: 'Still here' }]);
  expect(getSetting(db, 'lan_access')).toBeNull();
  // The damaged one stays, for whoever can still read it.
  expect(backups.state(false).damaged).toHaveLength(1);
});

it('goes on after a stop halfway, and leaves all as it was when the backup is no good', async () => {
  say('First');
  setSetting(db, 'lan_access', { enabled: false, devices: ['MINE'] });
  const made = await backups.make('hand');
  say('Second');
  // Stopped after the database was moved aside.
  wantBack(data, made, true, new Date(now));
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  db.close();
  const aside = path.join(
    data,
    (JSON.parse(readFileSync(path.join(data, 'put-back.json'), 'utf8')) as { aside: string }).aside,
  );
  mkdirSync(aside);
  renameSync(path.join(data, 'projectbot.db'), path.join(aside, 'projectbot.db'));
  expect(await putBack(data)).toBeNull();
  open();
  expect(said()).toEqual([{ body: 'First' }]);
  expect(getSetting(db, 'lan_access')).toEqual({ enabled: false, devices: ['MINE'] });

  now += 1000;
  writeFileSync(path.join(made.folder, made.id, 'projectbot.db'), Buffer.alloc(8192, 'x'));
  expect(await startWith(made)).toContain('was not put back');
  expect(said()).toEqual([{ body: 'First' }]);
});

it('keeps the newest five, seven days and four weeks', async () => {
  const at = (hours: number): Backup => ({
    id: `${hours}`,
    folder: '',
    madeAt: new Date(now - hours * 3_600_000).toISOString(),
    bytes: 0,
    why: 'day',
    tooNew: false,
  });
  const today = [0, 1, 2, 3, 4, 5].map(at);
  expect(outdated(today).map((b) => b.id)).toEqual(['5']);
  const daily = Array.from({ length: 90 }, (_, d) => at(d * 24));
  const left = daily.filter((b) => !outdated(daily).includes(b));
  expect(left).toHaveLength(11);
  expect(left.slice(0, 7)).toEqual(daily.slice(0, 7));
});

it('makes one a day, and says so when the chosen folder is gone', async () => {
  await backups.tick();
  await backups.tick();
  expect(backups.state(false).backups).toHaveLength(1);
  now += DAY;
  backups.setFolder(other);
  rmSync(other, { recursive: true });
  await backups.tick();
  expect(backups.state(false)).toMatchObject({ backups: [{ why: 'day' }] });
  expect(backups.state(false).failed).toContain('not there');
  expect(existsSync(other)).toBe(false);
  backups.setDaily(false);
  backups.setFolder(null);
  await backups.tick();
  expect(backups.state(false).backups).toHaveLength(1);
});

it('tells the owner when there was none for two days because it fails, and of nothing else', async () => {
  await backups.make('day');
  now += 5 * DAY;
  // The app was off, and nothing failed.
  expect(backups.trouble()).toBeNull();
  await backups.make('day');
  backups.setFolder(other);
  rmSync(other, { recursive: true });
  now += DAY;
  await backups.tick();
  expect(backups.trouble()).toBeNull();
  now += 2 * DAY;
  await backups.tick();
  expect(backups.trouble()).toContain('The last backup is 3 days old. The folder is not there');
  backups.setDaily(false);
  expect(backups.trouble()).toBeNull();
  // Whatever the owner chose: they were told it is gone.
  backups.forget([{ id: 1, at: '2026-12-26T10:00:00Z' }], '2026-12-26T10:00:00Z');
  await backups.settle();
  expect(backups.trouble()).toContain('A message you deleted is still in a backup');
  mkdirSync(other);
  await backups.settle();
  expect(backups.trouble()).toBeNull();
});

it('offers the backups on a page of its own, to nobody but this computer', async () => {
  const made = await backups.make('hand');
  const probe = createServer().listen(0, '127.0.0.1');
  await new Promise((r) => probe.once('listening', r));
  const { port } = probe.address() as AddressInfo;
  await new Promise((r) => probe.close(r));
  let wanted = 0;
  await new Promise<void>((resolve, reject) =>
    serveBroken({
      dataDir: data,
      port,
      hosts: ['127.0.0.1'],
      restarts: true,
      onListening: resolve,
      onError: reject,
      onWanted: () => wanted++,
    }),
  );
  const ask = (method: string, url: string, headers: Record<string, string>, body = '') =>
    new Promise<{ status: number; text: string }>((resolve, reject) => {
      const req = request({ port, host: '127.0.0.1', method, path: url, headers }, (res) => {
        let text = '';
        res.on('data', (d: Buffer) => (text += d));
        res.on('end', () => resolve({ status: res.statusCode!, text }));
      });
      req.on('error', reject);
      req.end(body);
    });
  const host = `localhost:${port}`;
  const good = { host, origin: `http://${host}`, 'content-type': 'application/json' };
  const page = await ask('GET', '/', { host });
  expect(page.text).toContain(made.id);
  const id = JSON.stringify({ id: made.id });
  expect((await ask('GET', '/', { host: 'evil.example' })).status).toBe(403);
  expect((await ask('GET', '/', { host, 'cf-ray': '1' })).status).toBe(403);
  expect(
    (await ask('POST', '/put-back', { ...good, origin: 'http://evil.example' }, id)).status,
  ).toBe(403);
  expect(
    (await ask('POST', '/put-back', { ...good, 'content-type': 'text/plain' }, id)).status,
  ).toBe(403);
  expect((await ask('POST', '/put-back', good, '{"id":"../../x"}')).status).toBe(404);
  expect(existsSync(path.join(data, 'put-back.json'))).toBe(false);
  expect(await ask('POST', '/put-back', good, id)).toEqual({
    status: 200,
    text: '{"restarts":true}',
  });
  expect(wanted).toBe(1);
  expect(existsSync(path.join(data, 'put-back.json'))).toBe(true);
});
