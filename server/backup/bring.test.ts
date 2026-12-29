import { createServer, type Server } from 'node:http';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { getRequestListener } from '@hono/node-server';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { openDb } from '../db.js';
import { LAN_HEADER } from '../fromOutside.js';
import { Servers } from '../servers.js';
import { insertProject } from '../store.js';
import { DB } from './files.js';
import { putBack, wantBack } from './restore.js';
import { Backups, VERSIONS } from './service.js';

const FILE = 'chat/11111111-1111-4111-8111-111111111111__plan.txt';
let root: string;
let far: ReturnType<typeof createApp>;
let farDb: ReturnType<typeof openDb>;
let web: Server;
let port: number;
beforeEach(async () => {
  root = mkdtempSync(path.join(os.tmpdir(), 'pb-bring-'));
  farDb = openDb(path.join(root, 'far'));
  const backups = new Backups(path.join(root, 'far'));
  far = createApp(farDb, {
    dataDir: path.join(root, 'far'),
    backup: { backups, restarts: true, restart: () => undefined },
  });
  web = createServer(getRequestListener(far.fetch));
  await new Promise<void>((r) => web.listen(0, '127.0.0.1', r));
  port = (web.address() as AddressInfo).port;
});
afterEach(async () => {
  web.closeAllConnections();
  await new Promise((r) => web.close(r));
  await far.supervisor.shutdown();
  farDb.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});
const ask = async (method: string, url: string, body: unknown = {}, headers = {}) => {
  const r = await fetch(`http://127.0.0.1:${port}/api${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: method === 'GET' ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: (await r.json()) as never as Record<string, never> };
};

it('takes the bots of another computer into its list, and puts them back', async () => {
  const home = path.join(root, 'home');
  const db = openDb(home);
  insertProject(db, 'Shop', path.join(root, 'gone'));
  mkdirSync(path.join(home, 'attachments/chat'), { recursive: true });
  // More than one piece.
  writeFileSync(path.join(home, 'attachments', FILE), Buffer.alloc(3 * 1024 * 1024 + 5, 'x'));
  const servers = new Servers(db);
  const { id } = servers.add({ name: 'Far', host: 'far', port });
  // As if connected: the way there is not what this is about.
  (servers as unknown as { live: Map<number, object> }).live.set(id, { on: true, localPort: port });
  await servers.send(id, new Backups(home));
  db.close();

  const { body } = await ask('GET', '/backups');
  const [came] = body.backups as { id: string; why: string; folder: string }[];
  expect(came).toMatchObject({ why: 'came' });
  expect(existsSync(path.join(root, 'far/coming'))).toBe(false);

  const there = path.join(root, 'other');
  openDb(there).close();
  wantBack(there, came!, true);
  expect(await putBack(there)).toBeNull();
  const now = openDb(there);
  expect(now.prepare('SELECT name FROM projects').all()).toEqual([{ name: 'Shop' }]);
  // The list of servers stays at home.
  expect(now.prepare("SELECT 1 FROM settings WHERE key = 'remote-servers'").all()).toEqual([]);
  now.close();
  expect(readFileSync(path.join(there, 'attachments', FILE))).toHaveLength(3 * 1024 * 1024 + 5);
});

it('takes nothing half, nothing newer, and nothing from another device', async () => {
  const start = { versions: VERSIONS, bytes: 4, files: [] as string[] };
  const newer = { ...start, versions: [VERSIONS[0], VERSIONS[1] + 1] };
  expect((await ask('POST', '/backups/bring', newer)).body.error).toContain('older than yours');
  expect((await ask('POST', '/backups/bring', start, { [LAN_HEADER]: '1' })).status).toBe(403);
  const odd = { ...start, files: ['../../x'] };
  expect((await ask('POST', '/backups/bring', odd)).status).toBe(400);

  const { id } = (await ask('POST', '/backups/bring', start)).body;
  const data = Buffer.from('nope').toString('base64');
  expect((await ask('PUT', `/backups/bring/${id}`, { file: '../x', at: 0, data })).status).toBe(
    400,
  );
  expect((await ask('POST', `/backups/bring/${id}/done`)).status).toBe(409);

  // Whole, but no database.
  const next = (await ask('POST', '/backups/bring', start)).body.id;
  expect((await ask('PUT', `/backups/bring/${next}`, { file: DB, at: 0, data })).status).toBe(200);
  expect((await ask('POST', `/backups/bring/${next}/done`)).status).toBe(409);
  expect((await ask('GET', '/backups')).body.backups).toEqual([]);
});

it('lets a project whose folder is gone have another one', async () => {
  for (const d of ['old', 'taken', 'new']) mkdirSync(path.join(root, d));
  const id = insertProject(farDb, 'Shop', path.join(root, 'old'));
  insertProject(farDb, 'Other', path.join(root, 'taken'));
  const move = (to: string, headers = {}) =>
    ask('PATCH', `/projects/${id}`, { path: path.join(root, to) }, headers);
  expect((await move('new')).status).toBe(409);
  renameSync(path.join(root, 'old'), path.join(root, 'older'));
  expect((await move('taken')).body.error).toContain('Other');
  expect((await move('nowhere')).status).toBe(400);
  expect((await move('new', { [LAN_HEADER]: '1' })).status).toBe(403);
  expect((await move('new')).body).toMatchObject({ missing: false });
});
