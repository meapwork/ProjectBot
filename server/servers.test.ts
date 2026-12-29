import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { openDb } from './db.js';
import { LAN_HEADER } from './fromOutside.js';
import { candidates } from './localPorts.js';
import { TUNNEL_PORTS } from './ownPorts.js';
import { parsePreviewPort } from './preview.js';
import { namesIn, registerServerRoutes, ServerError, Servers, sshProblem } from './servers.js';

/** Stands in for ssh: takes the same arguments and passes the port on, or fails as the host's name says. */
const SSH = `
const net = require('net'), a = process.argv.slice(2), host = a.at(-1);
if (a.at(-2) !== '--' || !a.includes('BatchMode=yes')) { console.error('wrong arguments'); process.exit(1); }
if (host === 'stranger') { console.error('Host key verification failed.'); process.exit(255); }
const [ip, from, to, port] = a[a.indexOf('-L') + 1].split(':');
net.createServer((s) => { const o = net.connect(+port, to); s.pipe(o).pipe(s); s.on('error', () => 0); o.on('error', () => s.destroy()); }).listen(+from, ip);
`;
let folder: string;
let db: ReturnType<typeof openDb>;
let there: Server;
let servers: Servers;
let port: number;
beforeEach(async () => {
  folder = mkdtempSync(path.join(os.tmpdir(), 'pb-servers-'));
  writeFileSync(path.join(folder, 'ssh.cjs'), SSH);
  writeFileSync(path.join(folder, 'config'), 'Host box\n  HostName 203.0.113.7\n');
  db = openDb(':memory:');
  there = createServer((_, res) => res.end('{"ok":true,"since":1}'));
  await new Promise<void>((r) => there.listen(0, '127.0.0.1', r));
  port = (there.address() as AddressInfo).port;
  servers = new Servers(db, {
    ssh: [process.execPath, path.join(folder, 'ssh.cjs')],
    config: path.join(folder, 'config'),
    readyMs: 40_000,
    againMs: [50],
  });
});
afterEach(async () => {
  servers.stop();
  there.closeAllConnections();
  await new Promise((r) => there.close(r));
  db.close();
  rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

it('opens the way to a server, keeps it out of every preview, and closes it', async () => {
  expect((await servers.list()).known).toEqual(['box']);
  const { id } = servers.add({ name: 'My box', host: 'box', port });
  expect((await servers.list()).known).toEqual([]);
  const on = await servers.connect(id);
  expect(on).toMatchObject({ state: 'on', problem: null });
  const url = new URL(on.url!);
  expect(url.searchParams.get('server')).toBe('My box');
  const local = Number(url.port);
  expect(await (await fetch(`http://127.0.0.1:${local}/api/health`)).json()).toMatchObject({
    ok: true,
  });
  expect(() => parsePreviewPort(String(local), new Set())).toThrow('own');
  // A low one, since those from the system are left out anyway.
  const low = [{ port: 3123, pid: 1, address: '127.0.0.1' } as never];
  expect(candidates(low, new Set())).toHaveLength(1);
  TUNNEL_PORTS.add(3123);
  expect(candidates(low, new Set())).toEqual([]);
  TUNNEL_PORTS.delete(3123);

  servers.disconnect(id);
  // Still guarded, and after a start as well: an ssh may have outlived ProjectBot.
  TUNNEL_PORTS.clear();
  new Servers(db);
  expect(TUNNEL_PORTS.has(local)).toBe(true);
  await vi.waitFor(() => expect(fetch(`http://127.0.0.1:${local}/`)).rejects.toThrow());
  // The same address the next time.
  expect(new URL((await servers.connect(id)).url!).port).toBe(String(local));
  servers.remove(id);
  expect(TUNNEL_PORTS.has(local)).toBe(false);
});

it('connects again by itself after the connection was lost', async () => {
  const { id } = servers.add({ name: 'Box', host: 'box', port });
  await servers.connect(id);
  const live = (servers as unknown as { live: Map<number, { child: { kill(): void } }> }).live;
  live.get(id)!.child.kill();
  await vi.waitFor(
    async () => expect((await servers.list()).servers[0]!.state).not.toBe('on'),
    40_000,
  );
  await vi.waitFor(async () => expect((await servers.list()).servers[0]!.state).toBe('on'), 40_000);
});

it('says what is wrong in plain words, and does not go on trying', async () => {
  const { id } = servers.add({ name: 'New', host: 'stranger', port });
  await expect(servers.connect(id)).rejects.toThrow('does not know the server yet');
  expect((await servers.list()).servers[0]).toMatchObject({ state: 'off', url: null });
  const changed = 'WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!\nHost key verification failed.';
  expect(sshProblem(changed, 'x')).toContain('another identity');
  expect(sshProblem('me@x: Permission denied (publickey).', 'x')).toContain('your SSH key');
  // About the port behind the connection, not about SSH.
  expect(
    sshProblem('channel 2: open failed: connect failed: Connection refused\nClosed by peer', 'x'),
  ).toBe('SSH ended: Closed by peer');
  expect(sshProblem('ssh: connect to host x port 22: Connection refused', 'x')).toContain(
    'SSH is not open',
  );
  expect(namesIn('Host a b *.lan\nhost=c\nHost !d -oProxyCommand=x\nMatch all')).toEqual([
    'a',
    'b',
    'c',
  ]);
});

it('is for this computer only, and takes no address that ssh reads as an option', async () => {
  const app = new Hono();
  app.onError((e, c) => c.json({ error: e.message }, e instanceof ServerError ? e.status : 500));
  registerServerRoutes(app, servers);
  const post = (host: string, headers = {}) =>
    app.request('/servers', {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'X', host }),
    });
  for (const host of ['-oProxyCommand=calc', 'a b', 'me@-x', '', 'a;b'])
    expect((await post(host)).status, host).toBe(400);
  expect((await post('me@box', { [LAN_HEADER]: '1' })).status).toBe(403);
  expect((await app.request('/servers', { headers: { [LAN_HEADER]: '1' } })).status).toBe(403);
  expect((await post('me@203.0.113.7')).status).toBe(201);
});
