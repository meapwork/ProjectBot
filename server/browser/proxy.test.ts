import http from 'node:http';
import { once } from 'node:events';
import net, { type AddressInfo } from 'node:net';
import { afterEach, expect, it } from 'vitest';
import { isPublic, startProxy, type EgressProxy } from './proxy.js';

let closers: (() => void)[] = [];
afterEach(() => {
  for (const close of closers) close();
  closers = [];
});
const site = async (body: string) => {
  const hits: string[] = [];
  const server = http.createServer((req, res) => {
    hits.push(req.url!);
    res.end(body);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  closers.push(() => server.close());
  return { port: (server.address() as AddressInfo).port, hits };
};
const proxy = async (...args: Parameters<typeof startProxy>): Promise<EgressProxy> => {
  const p = await startProxy(...args);
  closers.push(() => p.close());
  return p;
};
const get = (p: EgressProxy, url: string) =>
  new Promise<{ status: number; body: string }>((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port: p.port, path: url, agent: false }, (res) => {
        let body = '';
        res
          .on('data', (d) => (body += d))
          .on('end', () => resolve({ status: res.statusCode!, body }));
      })
      .on('error', reject);
  });
const tunnel = (p: EgressProxy, target: string) =>
  new Promise<string>((resolve) => {
    const s = net.connect(p.port, '127.0.0.1', () => s.write(`CONNECT ${target} HTTP/1.1\r\n\r\n`));
    s.once('data', (d) => {
      resolve(String(d).split('\r\n')[0]!);
      s.destroy();
    });
  });

it.each([
  '127.0.0.1',
  '0.0.0.0',
  '10.1.2.3',
  '172.31.0.1',
  '192.168.1.1',
  '169.254.169.254',
  '100.100.1.1',
  '198.18.0.1',
  '224.0.0.1',
  '255.255.255.255',
  '::1',
  '::',
  '::ffff:127.0.0.1',
  '64:ff9b::7f00:1',
  '2002:7f00:1::',
  'fe80::1%eth0',
  'fd00::1',
  'not an address',
])('keeps %s out of reach', (address) => expect(isPublic(address, new Set())).toBe(false));

it('knows the internet, but not this computer on it', () => {
  expect(isPublic('93.184.216.34', new Set())).toBe(true);
  expect(isPublic('2606:2800:220:1::1', new Set())).toBe(true);
  expect(isPublic('2606:2800:220:1::1', new Set(['2606:2800:220:1::1']))).toBe(false);
});

it('refuses this computer by address, by name and through a tunnel', async () => {
  const local = await site('secret');
  const lookups: Record<string, string[]> = {
    'evil.example': ['127.0.0.1'],
    'mixed.example': ['93.184.216.34', '192.168.1.1'],
  };
  const p = await proxy({ lookup: async (host) => lookups[host] ?? [] });
  for (const host of ['127.0.0.1', '[::1]', 'evil.example', 'mixed.example'])
    expect((await get(p, `http://${host}:${local.port}/`)).status).toBe(403);
  expect(await tunnel(p, `evil.example:${local.port}`)).toContain('403');
  expect(await tunnel(p, `127.0.0.1:${local.port}`)).toContain('403');
  expect(await tunnel(p, 'nowhere.example:443')).toContain('502');
  expect(local.hits).toEqual([]);
});

it('connects to the address it checked, and passes the page on', async () => {
  const local = await site('hello');
  let asked = 0;
  const p = await proxy({
    lookup: async () => (asked++, ['127.0.0.1']),
    allow: (address, port) => address === '127.0.0.1' && port === local.port,
  });
  expect(await get(p, `http://shop.example:${local.port}/a?b=1`)).toEqual({
    status: 200,
    body: 'hello',
  });
  expect(await tunnel(p, `shop.example:${local.port}`)).toContain('200');
  expect(asked).toBe(2);
  expect(local.hits).toEqual(['/a?b=1']);
});

it('does not start a tunnel if the browser closed during the lookup', async () => {
  const reached: net.Socket[] = [];
  const server = net.createServer((socket) => {
    reached.push(socket);
    socket.destroy();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  closers.push(() => server.close());
  const { port } = server.address() as AddressInfo;
  const asked = Promise.withResolvers<void>();
  const reply = Promise.withResolvers<string[]>();
  const p = await proxy({
    lookup: () => {
      asked.resolve();
      return reply.promise;
    },
    allow: () => true,
  });
  const client = net.connect(p.port, '127.0.0.1');
  client.write(`CONNECT shop.test:${port} HTTP/1.1\r\n\r\n`);
  await asked.promise;
  p.close();
  reply.resolve(['127.0.0.1']);
  await once(client, 'close');
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(reached).toHaveLength(0);
});
