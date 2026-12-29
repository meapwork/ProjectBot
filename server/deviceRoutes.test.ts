import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { Backups } from './backup/service.js';
import { openDb } from './db.js';
import { LAN_HEADER, REMOTE_HEADER } from './fromOutside.js';

const dir = mkdtempSync(path.join(os.tmpdir(), 'pb-devices-'));
const db = openDb(':memory:');
const app = createApp(db, {
  dataDir: dir,
  backup: { backups: new Backups(dir), restarts: false, restart: () => undefined },
});
afterAll(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const lists: Record<string, string[]> = {};
let part = '';
for (const line of readFileSync(new URL('./deviceRoutes.txt', import.meta.url), 'utf8').split(
  /\r?\n/,
))
  if (line.startsWith('## ')) lists[(part = line.slice(3))] = [];
  else if (line && !line.startsWith('#')) lists[part]!.push(line);
const here = lists['this computer']!;
const remote = lists['this computer and a remote session']!;
const open = lists['every signed-in device']!;

const ask = async (route: string, headers: Record<string, string>) => {
  const [method, where] = route.split(' ') as [string, string];
  const res = await app.request(`http://localhost${where.replace(/:\w+/g, '999999')}`, {
    method,
    headers: { host: 'localhost', 'content-type': 'application/json', ...headers },
    ...(['GET', 'DELETE'].includes(method) ? {} : { body: '{}' }),
  });
  return res.status;
};
const lan = { [LAN_HEADER]: '1' };

describe('who may use a route', () => {
  it('is decided for every one (server/deviceRoutes.txt)', () => {
    // "ALL" is what looks at several routes first.
    const routes = app.routes.filter((r) => r.method !== 'ALL').map((r) => `${r.method} ${r.path}`);
    expect([...new Set(routes)].sort()).toEqual([...here, ...remote, ...open].sort());
  });

  it.each(here)('refuses every other device: %s', async (route) => {
    expect(await ask(route, lan)).toBe(403);
    expect(await ask(route, { ...lan, [REMOTE_HEADER]: '1' })).toBe(403);
  });

  it.each(remote)('refuses a device on the network: %s', async (route) => {
    expect(await ask(route, lan)).toBe(403);
  });
});
