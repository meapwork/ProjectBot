// The only way out for the bots' browser. Chrome sends every request through this proxy, also those to
// localhost, and the proxy connects to the address it has checked itself. A website therefore cannot
// reach this computer's own services (this app and the CLIs' among them) or the network at home, whatever
// name it uses and whatever that name resolves to a moment later.

import { lookup as dnsLookup } from 'node:dns/promises';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import net, { type AddressInfo, type Socket } from 'node:net';
import os from 'node:os';

const refused = new net.BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // Carrier NAT, and Tailscale.
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3], // Multicast, reserved and broadcast.
] as const)
  refused.addSubnet(address, prefix, 'ipv4');
const world = new net.BlockList();
world.addSubnet('2000::', 3, 'ipv6');
const wrapped = new net.BlockList(); // Addresses that carry an IPv4 one inside, and examples.
for (const [address, prefix] of [
  ['2001::', 32],
  ['2001:db8::', 32],
  ['2002::', 16],
] as const)
  wrapped.addSubnet(address, prefix, 'ipv6');

/** An address on the public internet, and not one of this computer's own. */
export function isPublic(address: string, own: ReadonlySet<string> = ownAddresses()): boolean {
  const plain = address.split('%')[0]!.toLowerCase();
  if (own.has(plain)) return false;
  if (net.isIPv4(plain)) return !refused.check(plain, 'ipv4');
  return net.isIPv6(plain) && world.check(plain, 'ipv6') && !wrapped.check(plain, 'ipv6');
}

const ownAddresses = (): Set<string> =>
  new Set(
    Object.values(os.networkInterfaces()).flatMap((all) =>
      (all ?? []).map((a) => a.address.split('%')[0]!.toLowerCase()),
    ),
  );

export type Lookup = (host: string) => Promise<string[]>;
const systemLookup: Lookup = async (host) =>
  (await dnsLookup(host, { all: true })).map((a) => a.address);

export class Refused extends Error {}

export interface EgressProxy {
  port: number;
  close(): void;
}

/** `allow` is for tests, whose websites live on this computer. */
export async function startProxy(
  options: { lookup?: Lookup; allow?: (address: string, port: number) => boolean } = {},
): Promise<EgressProxy> {
  const find = options.lookup ?? systemLookup;
  const allow = options.allow ?? ((address) => isPublic(address));
  const sockets = new Set<Socket>();
  let closed = false;

  /** The checked address to connect to. One bad address refuses the name as a whole. */
  const resolve = async (host: string, port: number): Promise<string> => {
    const name = host.replace(/^\[|\]$/g, '');
    if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Refused('Not a port');
    const addresses = net.isIP(name) ? [name] : await find(name);
    if (!addresses.length) throw new Error(`${name} was not found`);
    if (!addresses.every((a) => allow(a, port)))
      throw new Refused(
        `${name} is on this computer or its network, which bots' browsers cannot use`,
      );
    return addresses[0]!;
  };

  const onRequest = async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const url = new URL(req.url ?? '');
      if (url.protocol !== 'http:') throw new Refused('Only web pages');
      const port = Number(url.port || 80);
      const host = await resolve(url.hostname, port);
      if (closed || res.destroyed || req.socket.destroyed) return;
      const headers = { ...req.headers };
      delete headers['proxy-connection'];
      delete headers['proxy-authorization'];
      const upstream = http.request(
        { host, port, method: req.method, path: url.pathname + url.search, headers },
        (answer) => {
          res.writeHead(answer.statusCode ?? 502, answer.headers);
          answer.pipe(res);
          answer.on('error', () => res.destroy());
        },
      );
      upstream.on('error', (e) => fail(res, e));
      res.on('close', () => upstream.destroy());
      req.pipe(upstream);
    } catch (e) {
      fail(res, e as Error);
    }
  };
  const fail = (res: ServerResponse, e: Error) => {
    if (res.headersSent) return void res.destroy();
    res.writeHead(e instanceof Refused ? 403 : 502, {
      'content-type': 'text/plain; charset=utf-8',
    });
    res.end(e.message);
  };

  const server = http.createServer((req, res) => void onRequest(req, res));
  // An upgrade over plain http would skip the checks above: browsers tunnel those with CONNECT.
  server.on('upgrade', (_req, socket) => socket.destroy());
  server.on('connect', (req: IncomingMessage, client: Socket, head: Buffer) => {
    client.on('error', () => undefined);
    const [, host, port] = /^(.+):(\d+)$/.exec(req.url ?? '') ?? [];
    void resolve(host ?? '', Number(port))
      .then((address) => {
        // DNS may finish after the tab or the whole browser has closed. A new
        // tunnel then misses both close handlers and outlives its profile.
        if (closed || client.destroyed) return;
        const upstream = net.connect(Number(port), address, () => {
          client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
          if (head.length) upstream.write(head);
          upstream.pipe(client);
          client.pipe(upstream);
        });
        sockets.add(upstream);
        upstream.on('close', () => {
          sockets.delete(upstream);
          client.destroy();
        });
        upstream.on('error', () => client.destroy());
        client.on('close', () => upstream.destroy());
      })
      .catch((e: Error) =>
        client.end(
          `HTTP/1.1 ${e instanceof Refused ? '403 Forbidden' : '502 Bad Gateway'}\r\n\r\n`,
        ),
      );
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>((done, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', done);
  });
  return {
    port: (server.address() as AddressInfo).port,
    close() {
      closed = true;
      server.close();
      for (const socket of sockets) socket.destroy();
    },
  };
}
