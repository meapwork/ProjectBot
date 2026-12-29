import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { BackupState } from '../../shared/backup.js';
import { createApp } from '../app.js';
import { openDb } from '../db.js';
import { insertProject } from '../store.js';
import { Backups } from './service.js';

let root: string;
let db: ReturnType<typeof openDb>;
let app: ReturnType<typeof createApp>;
let restarted = 0;
const ask = async (method: string, url: string, body?: unknown, headers = {}) => {
  const res = await app.request(`/api${url}`, {
    method,
    headers: { host: 'localhost', 'Content-Type': 'application/json', ...headers },
    body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
  });
  return { status: res.status, body: (await res.json()) as BackupState & { error: string } };
};

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'pb-backup-routes-'));
  const data = path.join(root, 'data');
  for (const d of ['shop/sub', 'copies']) mkdirSync(path.join(root, d), { recursive: true });
  db = openDb(data);
  insertProject(db, 'Shop', path.join(root, 'shop'));
  restarted = 0;
  const backups = new Backups(data);
  app = createApp(db, {
    dataDir: data,
    backup: { backups, restarts: true, restart: () => restarted++ },
  });
});
afterEach(async () => {
  await app.supervisor.shutdown();
  db.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

it('makes one, keeps it out of projects, and asks for a new start to put it back', async () => {
  expect((await ask('POST', '/backups')).body.backups).toHaveLength(1);
  for (const folder of ['shop', 'shop/sub'])
    expect(await ask('PUT', '/backups', { folder: path.join(root, folder) })).toMatchObject({
      status: 400,
      body: { error: expect.stringContaining('folder of Shop') },
    });
  const { body } = await ask('PUT', '/backups', { folder: path.join(root, 'copies') });
  expect(body.backups).toHaveLength(1);
  const { id } = body.backups[0]!;
  expect((await ask('POST', '/backups/..%2F..%2Fx/put-back')).status).toBe(404);
  expect(await ask('POST', `/backups/${id}/put-back`)).toMatchObject({
    status: 200,
    body: { restarts: true },
  });
  // What was there is saved first, in the folder of now.
  expect(readdirSync(path.join(root, 'copies')).some((f) => f.startsWith('projectbot-'))).toBe(
    true,
  );
  expect(readdirSync(path.join(root, 'data'))).toContain('put-back.json');
  await new Promise((r) => setTimeout(r, 500));
  expect(restarted).toBe(1);
  writeFileSync(path.join(root, 'data', 'put-back.json'), '');
});

it('says in the bell that they fail, on this computer only', async () => {
  const waiting = async (headers = {}) =>
    (await ask('GET', '/team/waiting', undefined, headers)).body as unknown as {
      backups?: string | null;
    };
  expect((await waiting()).backups).toBeNull();
  const copies = path.join(root, 'copies');
  await ask('PUT', '/backups', { folder: copies });
  rmSync(copies, { recursive: true });
  expect((await ask('POST', '/backups')).status).toBe(409);
  expect((await waiting()).backups).toContain('There is no backup. The folder is not there');
  for (const headers of [{ 'x-pm-lan': '1' }, { 'x-pm-remote': '1' }])
    expect(await waiting(headers)).not.toHaveProperty('backups');
});

it('answers on this computer only', async () => {
  for (const headers of [{ 'x-pm-lan': '1' }, { 'x-pm-lan': '1', 'x-pm-remote': '1' }]) {
    expect((await ask('GET', '/backups', undefined, headers)).status).toBe(403);
    expect((await ask('POST', '/backups', {}, headers)).status).toBe(403);
    expect((await ask('POST', '/backups/x/put-back', {}, headers)).status).toBe(403);
  }
});
