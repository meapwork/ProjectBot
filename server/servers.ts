import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { open, readFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { Context, Hono } from 'hono';
import { z } from 'zod';
import { type RemoteServer, type RemoteServers, SERVER_NAME_MAX } from '../shared/servers.js';
import { PIECE } from './backup/bring.js';
import { type Backups, VERSIONS } from './backup/service.js';
import type { Db } from './db.js';
import { LAN_HEADER, REMOTE_HEADER } from './fromOutside.js';
import { TUNNEL_PORTS } from './ownPorts.js';
import { getSetting, setSetting } from './store.js';

// A ProjectBot on a server listens on that server only (docs/SERVER.md). This opens the way to it with the owner's
// own ssh, keys and SSH settings, and keeps it open: `ssh -N -L`. Nothing is stored but the name and the address.

const KEY = 'remote-servers';
const MAX_SERVERS = 20;
/** Until a ProjectBot answers at the other end. */
const READY_MS = 25_000;
/** A connection that was lost is made again, each time a little later. */
const AGAIN_MS = [2_000, 5_000, 15_000, 30_000, 60_000];

interface Stored {
  id: number;
  name: string;
  host: string;
  port: number;
  /** The same each time, so that a bookmark and what the page keeps go on working. */
  localPort: number | null;
}
interface Live {
  child: ChildProcess | null;
  on: boolean;
  problem: string | null;
  tries: number;
  timer?: ReturnType<typeof setTimeout>;
  localPort: number;
  /** How much of a copy is there, 0 to 1, while one is on its way. */
  sent?: number;
}
export class ServerError extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 409 | 502,
    message: string,
  ) {
    super(message);
  }
}

/** Never one that ssh would read as an option. */
const HOST = /^(?:[A-Za-z0-9._][A-Za-z0-9._-]*@)?[A-Za-z0-9_][A-Za-z0-9._:-]*$/;

/** What went wrong, for somebody who does not read ssh's messages every day. */
export function sshProblem(said: string, host: string): string {
  if (/IDENTIFICATION HAS CHANGED/i.test(said))
    return 'The server shows another identity than before. Do not connect until you know why: it was set up anew, or somebody stands between you and it.';
  if (/host key verification failed/i.test(said))
    return `This computer does not know the server yet. Run "ssh ${host}" once in a terminal, compare what it shows, and confirm it.`;
  if (/permission denied|too many authentication/i.test(said))
    return `The server did not accept your SSH key. "ssh ${host}" has to work in a terminal without asking for a password. A key with a passphrase needs the SSH agent.`;
  if (/could not resolve/i.test(said)) return 'There is no server with that address.';
  if (/connect to host .*timed out|connection timed out during/i.test(said))
    return 'The server does not answer. Is it on, and is SSH open?';
  if (/connect to host .*connection refused/i.test(said))
    return 'The server is there, but SSH is not open on it.';
  const last = said.trim().split('\n').at(-1)?.trim().slice(0, 200);
  return last ? `SSH ended: ${last}` : 'SSH ended without saying why.';
}

/** The names in ~/.ssh/config, without patterns. Only names are read, never keys. */
export function namesIn(config: string): string[] {
  const names = config
    .split(/\r?\n/)
    .flatMap((line) => /^\s*Host(?:\s+|\s*=\s*)(.+)$/i.exec(line)?.[1]?.trim().split(/\s+/) ?? []);
  return [...new Set(names)].filter((n) => !/[*?!"]/.test(n) && HOST.test(n));
}

const listens = (port: number, host: string) =>
  new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen({ port, host, exclusive: true }, () => {
      const got = (server.address() as net.AddressInfo).port;
      server.close(() => resolve(got));
    });
  });

/** Free on both loopbacks: "localhost" may lead to either, and another program must not pass for the server. */
async function freePort(wanted: number | null): Promise<number> {
  for (let i = 0; i < 20; i++) {
    try {
      const port = await listens((i === 0 && wanted) || 0, '127.0.0.1');
      await listens(port, '::1').catch((e: NodeJS.ErrnoException) => {
        // A computer without IPv6 has nobody there.
        if (e.code !== 'EADDRNOTAVAIL' && e.code !== 'EAFNOSUPPORT') throw e;
      });
      return port;
    } catch {
      // Taken. The next one is any that is free.
    }
  }
  throw new ServerError(502, 'There is no free port on this computer');
}

/** Windows has its own, which knows the Windows key agent. Another one may come first in PATH. */
function sshProgram(): string {
  const own = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'OpenSSH', 'ssh.exe');
  return process.platform === 'win32' && existsSync(own) ? own : 'ssh';
}

export class Servers {
  private readonly live = new Map<number, Live>();
  private stopped = false;
  constructor(
    private readonly db: Db,
    private readonly options: {
      /** The program and what comes before its arguments. */
      ssh?: string[];
      /** Instead of the owner's SSH settings. */
      config?: string;
      readyMs?: number;
      againMs?: number[];
    } = {},
  ) {
    // From the start: an ssh that outlived a killed ProjectBot may still hold one open.
    for (const { localPort } of this.all()) if (localPort) TUNNEL_PORTS.add(localPort);
  }

  private all(): Stored[] {
    return getSetting<Stored[]>(this.db, KEY) ?? [];
  }
  private stored(id: number): Stored {
    const found = this.all().find((s) => s.id === id);
    if (!found) throw new ServerError(404, 'Server not found');
    return found;
  }
  private view({ id, name, host, port }: Stored): RemoteServer {
    const live = this.live.get(id);
    return {
      id,
      name,
      host,
      port,
      state: live?.on ? 'on' : live && (live.child || live.timer) ? 'connecting' : 'off',
      url: live?.on
        ? `http://localhost:${live.localPort}/?server=${encodeURIComponent(name)}`
        : null,
      problem: live?.problem ?? null,
      sent: live?.sent ?? null,
    };
  }

  /** Puts a new backup of this ProjectBot into the list of the one there. Nothing changes there until it is put back. */
  async send(id: number, backups: Pick<Backups, 'make' | 'partsOf'>): Promise<void> {
    const live = this.live.get(id);
    this.stored(id);
    if (!live?.on) throw new ServerError(409, 'Connect to it first');
    if (live.sent !== undefined) throw new ServerError(409, 'It is being copied already');
    live.sent = 0;
    try {
      const call = async <T>(method: string, at: string, body: unknown): Promise<T> => {
        if (this.live.get(id) !== live) throw new ServerError(409, 'It was closed');
        const r = await fetch(`http://127.0.0.1:${live.localPort}/api/backups/bring${at}`, {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          redirect: 'error',
          signal: AbortSignal.timeout(120_000),
        }).catch(() => {
          throw new ServerError(502, 'The connection was lost. Nothing changed there.');
        });
        const answer = (await r.json().catch(() => null)) as (T & { error?: string }) | null;
        if (r.status === 404)
          throw new ServerError(409, 'The ProjectBot there is older than yours. Update it first.');
        if (!r.ok || !answer)
          throw new ServerError(502, answer?.error ?? 'It did not take the copy');
        return answer;
      };
      const made = await backups.make('hand').catch((e: Error) => {
        throw new ServerError(409, `No backup was made. ${e.message}`);
      });
      const parts = backups
        .partsOf(made)
        .filter((p) => existsSync(p.file))
        .map((p) => ({ ...p, bytes: statSync(p.file).size }));
      const bytes = parts.reduce((sum, p) => sum + p.bytes, 0);
      const { id: copy } = await call<{ id: string }>('POST', '', {
        versions: VERSIONS,
        bytes,
        files: parts.slice(1).map((p) => p.name),
      });
      let sent = 0;
      for (const part of parts) {
        const handle = await open(part.file);
        try {
          const room = Buffer.alloc(PIECE);
          // Once also for an empty file.
          for (let at = 0; at === 0 || at < part.bytes;) {
            const { bytesRead } = await handle.read(room, 0, PIECE, at);
            const data = room.subarray(0, bytesRead).toString('base64');
            await call('PUT', `/${copy}`, { file: part.name, at, data });
            at += bytesRead;
            sent += bytesRead;
            live.sent = bytes && sent / bytes;
            if (!bytesRead) break;
          }
        } finally {
          await handle.close();
        }
      }
      await call('POST', `/${copy}/done`, {});
    } finally {
      live.sent = undefined;
    }
  }

  async list(): Promise<RemoteServers> {
    const servers = this.all();
    const file = this.options.config ?? path.join(os.homedir(), '.ssh', 'config');
    const text = await readFile(file, 'utf8').catch(() => '');
    return {
      servers: servers.map((s) => this.view(s)),
      known: namesIn(text).filter((n) => !servers.some((s) => s.host === n)),
    };
  }

  add(input: { name: string; host: string; port: number }): RemoteServer {
    const all = this.all();
    if (all.length >= MAX_SERVERS)
      throw new ServerError(409, `${MAX_SERVERS} servers are the most`);
    if (all.some((s) => s.name.toLowerCase() === input.name.toLowerCase()))
      throw new ServerError(409, `There is a server “${input.name}” already`);
    const id = Math.max(0, ...all.map((s) => s.id)) + 1;
    const server = { id, ...input, localPort: null };
    setSetting(this.db, KEY, [...all, server]);
    return this.view(server);
  }

  remove(id: number): void {
    const { localPort } = this.stored(id);
    this.disconnect(id);
    if (localPort) TUNNEL_PORTS.delete(localPort);
    setSetting(
      this.db,
      KEY,
      this.all().filter((s) => s.id !== id),
    );
  }

  /** Answers when a ProjectBot answers there, or with the reason why not. */
  async connect(id: number): Promise<RemoteServer> {
    const server = this.stored(id);
    const before = this.live.get(id);
    if (before?.on) return this.view(server);
    if (before) this.disconnect(id);
    const live: Live = { child: null, on: false, problem: null, tries: 0, localPort: 0 };
    this.live.set(id, live);
    await this.open(server, live);
    if (this.live.get(id) !== live) throw new ServerError(409, 'It was closed');
    if (!live.on) throw new ServerError(502, live.problem ?? 'It did not connect');
    return this.view(server);
  }

  disconnect(id: number): void {
    const live = this.live.get(id);
    if (!live) return;
    this.live.delete(id);
    clearTimeout(live.timer);
    live.child?.kill();
  }

  stop(): void {
    this.stopped = true;
    for (const id of [...this.live.keys()]) this.disconnect(id);
  }

  private async open(server: Stored, live: Live): Promise<void> {
    live.localPort = await freePort(live.localPort || server.localPort);
    if (this.live.get(server.id) !== live) return;
    if (live.localPort !== server.localPort)
      setSetting(
        this.db,
        KEY,
        this.all().map((s) => (s.id === server.id ? { ...s, localPort: live.localPort } : s)),
      );
    TUNNEL_PORTS.add(live.localPort);
    const [file, ...first] = this.options.ssh ?? [sshProgram()];
    const child = spawn(
      file!,
      [
        ...first,
        ...(this.options.config ? ['-F', this.options.config] : []),
        '-N',
        '-T',
        // It must not ask: nobody would see the question. An unknown server is refused, not trusted.
        ...['BatchMode=yes', 'ExitOnForwardFailure=yes', 'ConnectTimeout=15'].flatMap((o) => [
          '-o',
          o,
        ]),
        ...['ServerAliveInterval=15', 'ServerAliveCountMax=3'].flatMap((o) => ['-o', o]),
        // A connection of its own, so that ending this program ends it.
        ...['ControlMaster=no', 'ControlPath=none'].flatMap((o) => ['-o', o]),
        '-L',
        `127.0.0.1:${live.localPort}:127.0.0.1:${server.port}`,
        '--',
        server.host,
      ],
      { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true },
    );
    live.child = child;
    let said = '';
    child.stderr!.on('data', (chunk: Buffer) => (said = (said + chunk.toString()).slice(-4000)));
    const ended = new Promise<string>((resolve) => {
      child.once('error', (e: NodeJS.ErrnoException) =>
        resolve(
          e.code === 'ENOENT'
            ? 'SSH is not installed on this computer. On Windows it is an optional feature called OpenSSH Client.'
            : e.message,
        ),
      );
      // Not "exit": what it said last may still be on its way.
      child.once('close', () => resolve(sshProblem(said, server.host)));
    });
    void ended.then((why) => this.lost(server, live, child, why));
    await Promise.race([ended, this.answers(server, live, child)]);
  }

  private async answers(server: Stored, live: Live, child: ChildProcess): Promise<void> {
    const until = Date.now() + (this.options.readyMs ?? READY_MS);
    while (Date.now() < until && live.child === child) {
      const answer = await fetch(`http://127.0.0.1:${live.localPort}/api/health`, {
        signal: AbortSignal.timeout(3000),
        redirect: 'error',
      })
        .then((r) => r.json() as Promise<{ ok?: unknown }>)
        .catch(() => null);
      if (live.child !== child) return;
      if (answer?.ok === true) {
        live.on = true;
        live.problem = null;
        live.tries = 0;
        return;
      }
      await new Promise((r) => setTimeout(r, 300));
    }
    if (live.child !== child) return;
    // Only when it never worked: otherwise the server may be starting again, and `lost` goes on trying.
    live.problem = `SSH works, but no ProjectBot answers on port ${server.port} there. "projectbot status" on the server says how it is.`;
    child.kill();
  }

  private lost(server: Stored, live: Live, child: ChildProcess, why: string): void {
    if (live.child !== child) return;
    const worked = live.on || live.tries > 0;
    live.child = null;
    live.on = false;
    live.problem ??= why;
    if (this.stopped || this.live.get(server.id) !== live) return;
    // The first time the owner is there and reads why. Later it is a computer that slept or a network that went.
    const waits = this.options.againMs ?? AGAIN_MS;
    if (!worked) return;
    live.timer = setTimeout(
      () => {
        live.timer = undefined;
        live.tries++;
        live.problem = null;
        void this.open(server, live).catch((e: Error) => {
          live.problem = e.message;
        });
      },
      waits[Math.min(live.tries, waits.length - 1)]!,
    );
    live.timer.unref();
  }
}

const body = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Give it a name')
      .max(SERVER_NAME_MAX)
      .regex(/^[^\p{C}<>]+$/u, 'Use letters and numbers for the name'),
    host: z
      .string()
      .trim()
      .max(200)
      .regex(HOST, 'Write the address as for ssh, such as you@203.0.113.7'),
    port: z.number().int().min(1).max(65535).default(5480),
  })
  .strict();

export function registerServerRoutes(app: Hono, servers: Servers, backups?: Backups): void {
  const id = (c: Context) => Number(c.req.param('id'));
  const here = async (c: Context, next: () => Promise<void>) => {
    if (c.req.header(LAN_HEADER) || c.req.header(REMOTE_HEADER))
      throw new ServerError(403, 'Only on the computer that runs ProjectBot');
    await next();
  };
  app.use('/servers', here);
  app.use('/servers/*', here);
  app.get('/servers', async (c) => c.json(await servers.list()));
  app.post('/servers', async (c) => {
    const parsed = body.safeParse(await c.req.json());
    if (!parsed.success) throw new ServerError(400, parsed.error.issues[0]!.message);
    return c.json(servers.add(parsed.data), 201);
  });
  app.post('/servers/:id/connect', async (c) => c.json(await servers.connect(id(c))));
  app.post('/servers/:id/disconnect', (c) => {
    servers.disconnect(id(c));
    return c.body(null, 204);
  });
  app.post('/servers/:id/send', async (c) => {
    if (!backups) throw new ServerError(409, 'There are no backups in this ProjectBot');
    await servers.send(id(c), backups);
    return c.body(null, 204);
  });
  app.delete('/servers/:id', (c) => {
    servers.remove(id(c));
    return c.body(null, 204);
  });
}
