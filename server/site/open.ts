import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { constants as zlib, createGzip } from 'node:zlib';
import {
  SITE_OPEN_DEVICES_MAX,
  type SiteBrowser,
  type SiteOpenStatus,
} from '../../shared/siteLink.js';
import type { Db } from '../db.js';
import { LAN_HEADER, REMOTE_HEADER } from '../fromOutside.js';
import { getSetting, setSetting } from '../store.js';
import type { SiteLink } from './link.js';
import {
  answerHello,
  fingerprint,
  MOST_FRAME,
  piece,
  read,
  words,
  type Channel,
  type Words,
} from './wire.js';

// Opening this computer from the owner's account at projectbot.me (docs/WEB-APP.md, "Opening a computer").
// Off until the owner turns it on here. Then this computer keeps one connection out to the site, and a browser
// that is signed in there reaches the app through it. The site only passes bytes on (wire.ts). It says who is
// signed in, and that is enough (the owner's decision, docs/DECISIONS.md, 21). So this computer tells the owner of each
// new browser, and can shut one out. What comes through is treated as another device, never as this computer.

/** Marks a request that came through the site. It carries the two of fromOutside.ts too. */
export const SITE_HEADER = 'x-pb-site';
export const SITE_OPEN_KEY = 'site_open';
const OPEN = 1;
const DATA = 2;
const CLOSE = 3;
const HOOK = 4;
const HOOKED = 5;
/** Webhooks that are looked at together. The site passes no more on either. */
const MOST_CALLS = 16;
const MOST_BROWSERS = 8;
const MOST_LIVE = 64;
const MOST_BODY = 32 * 1024 * 1024;
const MOST_PATH = 4096;
const PIECE = 48 * 1024;
const MOST_SIGNED_OUT = 200;
const SESSION = /^[\w-]{6,60}$/;
const BEAT_MS = 30_000;
const QUIET_MS = 75_000;
/** A dial that has not opened in this long is taken down and made again. Without a bound, one stalled
 * handshake wedges every later sync: the socket exists, so sync does nothing, until the owner toggles. */
const HANDSHAKE_MS = 15_000;
/** How often the connection is checked against what is set, whatever last tried to bring it up. */
const WATCH_MS = 20_000;
const RETRY_MS = 2_000;
const RETRY_MOST_MS = 60_000;
const REPLACED_MS = 5 * 60_000;
const FULL_BUFFER = 1024 * 1024;
/**
 * Answers that get smaller when packed: the app's pages, scripts and data. Pictures, sound and most fonts are
 * packed already. The way through the site is the slow part, and a script shrinks to a quarter.
 */
const PACKS =
  /^(text\/|application\/(javascript|json|xml|wasm|x-ndjson|manifest\+json)|image\/svg\+xml|[^;]*\+(json|xml))/;
/** Below this, packing saves nothing worth the work. */
const PACK_FROM = 1024;

function packs(res: { status: number; headers: [string, string][]; size: number | null }): boolean {
  if (res.status === 204 || res.status === 304) return false;
  if (res.size !== null && res.size < PACK_FROM) return false;
  const type = res.headers.find(([name]) => name === 'content-type')?.[1] ?? '';
  return PACKS.test(type.trim().toLowerCase());
}
const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']);
/** What a browser may say about its request. Nothing else is passed on, cookies least of all. */
const ASKED = new Set([
  'accept',
  'accept-language',
  'cache-control',
  'content-type',
  'if-match',
  'if-modified-since',
  'if-none-match',
  'if-range',
  'last-event-id',
  'pragma',
  'range',
]);
/** What is not passed back: it belongs to the connection on this computer, or would set a cookie. */
const KEPT_HERE = new Set([
  'connection',
  'content-encoding',
  'content-length',
  'keep-alive',
  'proxy-authenticate',
  'set-cookie',
  'transfer-encoding',
  'upgrade',
]);

/** What takes webhooks from the internet (server/routines/hooks.ts). They reach that and nothing else of the app. */
export interface HookTaker {
  /** Whether any routine may be called from the internet. */
  wanted(): boolean;
  receive(
    address: string,
    header: (name: string) => string | undefined,
    raw: Buffer,
  ): Promise<{ status: number; said: unknown }>;
}

interface Device {
  id: string;
  /** Its sign-in at the site: a name for it, which opens nothing by itself. */
  session: string;
  label: string;
  createdAt: string;
  seenAt: string;
  isNew: boolean;
}
interface Stored {
  on: boolean;
  devices: Device[];
  /** Sign-ins that the owner shut out here. They stay out, whatever the site says. */
  signedOut: string[];
  /** Of those, the ones that the site has not heard of yet. */
  toEnd: string[];
  /** It was on while a code from an authenticator app stood in front. The owner has to turn it on anew without. */
  older?: boolean;
}
const EMPTY: Stored = { on: false, devices: [], signedOut: [], toEnd: [] };

/** As the owner sees it, without its sign-in. */
const shown = ({ id, label, createdAt, seenAt, isNew }: Device): SiteBrowser => ({
  id,
  label,
  createdAt,
  seenAt,
  isNew,
});

/** The part of a socket this needs. Node's own WebSocket has it. */
export interface RelaySocket {
  binaryType: string;
  readonly bufferedAmount: number;
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number }) => void) | null;
  onerror: (() => void) | null;
  send(data: string | Uint8Array): void;
  close(code?: number, reason?: string): void;
}

export class SiteOpenError extends Error {
  constructor(
    readonly status: 400 | 403 | 409,
    message: string,
  ) {
    super(message);
  }
}

function framed(kind: number, conn: number, payload: Uint8Array = new Uint8Array(0)): Buffer {
  const head = Buffer.alloc(5);
  head[0] = kind;
  head.writeUInt32BE(conn, 1);
  return Buffer.concat([head, payload]);
}
const tidy = (value: unknown, most: number) =>
  typeof value === 'string'
    ? [...value]
        .filter((ch) => ch.charCodeAt(0) >= 32 && ch.charCodeAt(0) !== 127)
        .join('')
        .trim()
        .slice(0, most)
    : '';

interface Live {
  abort: AbortController;
  /** The pieces of a body that is still arriving, or null once the request runs. */
  parts: Buffer[] | null;
  size: number;
  run: (body: Buffer | null) => void;
}

/** One browser, from its hello to its end. */
class Browser {
  private channel: Channel | null = null;
  private entered = false;
  private readonly live = new Map<number, Live>();
  ended = false;

  constructor(
    private readonly owner: SiteOpen,
    private readonly conn: number,
    private readonly identity: string,
    readonly session: string,
  ) {}

  private put(plain: Buffer): void {
    if (this.ended || !this.channel) return;
    this.owner.out(framed(DATA, this.conn, this.channel.seal(plain)));
  }
  private say(value: Words): void {
    this.put(words(value));
  }

  /** One frame of this browser. Anything that is not as agreed ends it. */
  take(payload: Buffer): void {
    try {
      if (!this.channel) {
        const { answer, channel } = answerHello(payload, this.identity);
        this.owner.out(framed(DATA, this.conn, answer));
        this.channel = channel;
        return;
      }
      const said = read(this.channel.open(payload));
      if (!said) throw new Error('Not understood');
      if ('piece' in said) this.more(said.piece.id, said.piece.bytes);
      else this.heard(said.words);
    } catch {
      this.owner.drop(this.conn);
    }
  }

  private heard(said: Words): void {
    if (said.t === 'auth') {
      const answer = this.owner.enter(said, this.session);
      if (answer.t === 'ok') this.entered = true;
      return this.say(answer);
    }
    // Before it was let in, nothing but that question is heard.
    if (!this.entered) throw new Error('Not let in');
    if (said.t === 'leave') return this.owner.leave(this.session);
    const id = said.id;
    if (typeof id !== 'number' || !Number.isInteger(id) || id < 1 || id > 0xffffffff)
      throw new Error('Not a request');
    if (said.t === 'req') return this.request(id, said);
    const one = this.live.get(id);
    if (!one) return;
    if (said.t === 'end' && one.parts) {
      const body = Buffer.concat(one.parts);
      one.parts = null;
      one.run(body);
    } else if (said.t === 'stop') {
      this.live.delete(id);
      one.abort.abort();
    }
  }

  private more(id: number, bytes: Buffer): void {
    if (!this.entered) throw new Error('Not let in');
    const one = this.live.get(id);
    if (!one?.parts) return;
    one.size += bytes.length;
    if (one.size > MOST_BODY) {
      this.live.delete(id);
      return this.say({ t: 'fail', id, error: 'That is too much to send at once' });
    }
    one.parts.push(Buffer.from(bytes));
  }

  private request(id: number, said: Words): void {
    const refuse = (error: string) => this.say({ t: 'fail', id, error });
    if (this.live.has(id)) throw new Error('A request twice');
    if (this.live.size >= MOST_LIVE) return refuse('Too much is open at once');
    const method = typeof said.method === 'string' ? said.method.toUpperCase() : '';
    const where = said.path;
    if (!METHODS.has(method)) return refuse('Not a way to ask');
    if (
      typeof where !== 'string' ||
      !where.startsWith('/') ||
      where.startsWith('//') ||
      where.length > MOST_PATH
    )
      return refuse('Not an address of the app');
    const headers = new Headers();
    if (Array.isArray(said.headers))
      for (const pair of said.headers.slice(0, 40)) {
        if (!Array.isArray(pair)) continue;
        const [name, value] = pair as unknown[];
        if (typeof name === 'string' && typeof value === 'string' && ASKED.has(name.toLowerCase()))
          try {
            headers.set(name, value.slice(0, 2000));
          } catch {
            // Not a header: left out.
          }
      }
    const abort = new AbortController();
    const one: Live = {
      abort,
      parts: said.body === true ? [] : null,
      size: 0,
      run: (body) => void this.answer(id, method, where, headers, body, abort, said.z === true),
    };
    this.live.set(id, one);
    if (!one.parts) one.run(null);
  }

  private async answer(
    id: number,
    method: string,
    where: string,
    headers: Headers,
    body: Buffer | null,
    abort: AbortController,
    unpacks: boolean,
  ): Promise<void> {
    // A browser that can unpack gets text packed (gzip). Every piece the app writes is flushed at once, so a
    // stream such as a terminal's arrives as it is written.
    let pack: ReturnType<typeof createGzip> | null = null;
    try {
      const res = await this.owner.ask(where, method, headers, body, abort.signal);
      if (!res) throw new Error('Not an address of the app');
      const send = (bytes: Uint8Array) => {
        for (let at = 0; at < bytes.length; at += PIECE)
          this.put(piece(id, bytes.subarray(at, at + PIECE)));
      };
      if (unpacks && res.body && packs(res)) {
        pack = createGzip({ flush: zlib.Z_SYNC_FLUSH });
        pack.on('data', send);
        // An error is heard where the write or the end is waited for.
        pack.on('error', () => {});
      }
      this.say({
        t: 'res',
        id,
        status: res.status,
        headers: res.headers,
        ...(pack ? { z: 'gzip' } : {}),
      });
      if (res.body) {
        // A stream such as a terminal's never ends by itself: stopping it lets go of it at the app too.
        const reader = res.body.getReader();
        const stop = () => void reader.cancel().catch(() => {});
        abort.signal.addEventListener('abort', stop);
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done || abort.signal.aborted || this.ended) break;
            if (pack) {
              const packing = pack;
              await new Promise<void>((resolve, reject) =>
                packing.write(value, (e) => (e ? reject(e) : resolve())),
              );
            } else send(value);
            await this.owner.room();
          }
          if (pack && !abort.signal.aborted && !this.ended) {
            const ended = once(pack, 'end');
            pack.end();
            await ended;
          }
        } finally {
          abort.signal.removeEventListener('abort', stop);
        }
      }
      if (!abort.signal.aborted) this.say({ t: 'done', id });
    } catch (e) {
      if (!abort.signal.aborted)
        this.say({
          t: 'fail',
          id,
          error: e instanceof Error && e.message ? e.message.slice(0, 200) : 'No answer',
        });
    } finally {
      pack?.destroy();
      this.live.delete(id);
    }
  }

  end(): void {
    this.ended = true;
    for (const one of this.live.values()) one.abort.abort();
    this.live.clear();
  }
}

export class SiteOpen {
  private identity: string | null = null;
  private print: string | null = null;
  private socket: RelaySocket | null = null;
  private connected = false;
  private heardAt = 0;
  /** When the present socket was dialled, for a handshake that never answers. */
  private dialedAt = 0;
  private tries = 0;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private beatTimer?: ReturnType<typeof setInterval>;
  private watchTimer?: ReturnType<typeof setInterval>;
  /** One sync at a time: a second caller joins the first instead of dialling twice. */
  private syncing: Promise<void> | null = null;
  private readonly browsers = new Map<number, Browser>();
  private local: string | null = null;
  private stopped = false;
  private problem: string | null = null;
  /** This computer's name in the address of a webhook, while it is linked. */
  private computer: string | null = null;
  private calls = 0;
  hooks: HookTaker | null = null;
  private readonly fetchFn: typeof fetch;
  private readonly socketFn: (url: string, protocols: string[]) => RelaySocket;
  private readonly clock: () => number;
  private readonly retryMs: number;

  constructor(
    private readonly db: Db,
    private readonly link: SiteLink,
    options: {
      fetchFn?: typeof fetch;
      socketFn?: (url: string, protocols: string[]) => RelaySocket;
      clock?: () => number;
      retryMs?: number;
    } = {},
  ) {
    this.fetchFn = options.fetchFn ?? fetch;
    this.socketFn =
      options.socketFn ??
      ((url, protocols) => new WebSocket(url, protocols) as unknown as RelaySocket);
    this.clock = options.clock ?? Date.now;
    this.retryMs = options.retryMs ?? RETRY_MS;
    link.opens = () => this.load().on;
    link.changed = () => void this.sync().catch(() => {});
    // The connection heals itself: whatever wedged the last attempt (a stalled handshake, a lost retry,
    // a dial that threw), this asks again on a short cadence until the socket is there and answering.
    this.watchTimer = setInterval(() => {
      if (!this.stopped) void this.sync().catch(() => {});
    }, WATCH_MS);
    this.watchTimer.unref?.();
  }

  private load(): Stored {
    const kept = getSetting<Partial<Stored> & { codeSealed?: string }>(this.db, SITE_OPEN_KEY);
    if (kept?.codeSealed) return { ...EMPTY, older: true };
    return { ...EMPTY, ...(kept ?? {}) };
  }
  private save(next: Stored): void {
    setSetting(this.db, SITE_OPEN_KEY, next);
  }

  async status(): Promise<SiteOpenStatus> {
    const s = this.load();
    // Asking how things stand is also a chance to put them right: opening Settings used to appear to
    // reconnect the computer, and now it really does, for the same reason (sync is a no-op while a
    // healthy socket is there).
    if (s.on && this.local && !this.connected && !this.socket) void this.sync().catch(() => {});
    const secrets = await this.link.secrets().catch(() => null);
    if (secrets && !this.print) this.print = fingerprint(secrets.identity);
    if (!secrets) this.print = null;
    return {
      state: s.on ? 'on' : 'off',
      connected: s.on && this.connected,
      fingerprint: this.print,
      devices: s.devices.map(shown),
      problem:
        this.problem ??
        (s.older
          ? 'A new browser is no longer asked for a code from an authenticator app, so this was turned off. Turn it on again if signing in at the site is enough for you.'
          : null),
    };
  }

  /** For the inbox on this computer: those that the owner has not said are theirs. */
  newBrowsers(): SiteBrowser[] {
    const s = this.load();
    return s.on ? s.devices.filter((d) => d.isNew).map(shown) : [];
  }

  /** Where the site takes webhooks for this computer. Null while it cannot. */
  hookBase(): string | null {
    return this.computer && this.link.hooks ? `${this.link.site}/hooks/${this.computer}` : null;
  }

  async turnOn(): Promise<SiteOpenStatus> {
    if (this.link.status().state !== 'linked')
      throw new SiteOpenError(409, 'Link this computer to your account first');
    const { on, signedOut, toEnd } = this.load();
    if (!on) this.save({ ...EMPTY, on: true, signedOut, toEnd });
    this.problem = null;
    await this.sync();
    void this.link.ping();
    return this.status();
  }

  /**
   * Turns it off: every browser is sent away and forgotten. Webhooks may keep the connection. Those that were shut
   * out stay so when it is turned on again: the site may not have heard that their sign-in is over.
   */
  async off(): Promise<SiteOpenStatus> {
    const { signedOut, toEnd } = this.load();
    this.save({ ...EMPTY, signedOut, toEnd });
    this.problem = null;
    this.dropAll();
    await this.sync();
    void this.link.ping();
    return this.status();
  }

  /** The owner says that this browser is theirs. */
  async known(id: string): Promise<SiteOpenStatus> {
    const s = this.load();
    this.save({ ...s, devices: s.devices.map((d) => (d.id === id ? { ...d, isNew: false } : d)) });
    return this.status();
  }

  /** The owner shuts a browser out: here at once and for good, and its sign-in at the site ends too. */
  async signOut(id: string): Promise<SiteOpenStatus> {
    const s = this.load();
    const gone = s.devices.find((d) => d.id === id);
    if (gone) {
      this.save({
        ...s,
        devices: s.devices.filter((d) => d !== gone),
        signedOut: [gone.session, ...s.signedOut].slice(0, MOST_SIGNED_OUT),
        toEnd: [gone.session, ...s.toEnd].slice(0, MOST_SIGNED_OUT),
      });
      this.dropSession(gone.session);
      await this.endAtSite();
    }
    return this.status();
  }

  /** Until the site has heard it, a sign-in that was ended here still opens the account and its other computers. */
  private async endAtSite(): Promise<void> {
    for (const session of this.load().toEnd) {
      if (!(await this.link.endSignIn(session))) return;
      const s = this.load();
      this.save({ ...s, toEnd: s.toEnd.filter((one) => one !== session) });
    }
  }

  /** A browser leaves by itself: it goes off the list, and what it has open here ends. Others stay. */
  leave(session: string): void {
    const s = this.load();
    // One that the owner has not answered for yet stays in the inbox: a stranger could take the notice away otherwise.
    this.save({ ...s, devices: s.devices.filter((d) => d.isNew || d.session !== session) });
    this.dropSession(session);
  }

  private dropSession(session: string): void {
    for (const [conn, browser] of [...this.browsers])
      if (browser.session === session) this.drop(conn);
  }

  /** A browser asks to be let in, inside the sealed connection. The site said who it is when it connected. */
  enter(said: Words, session: string): Words {
    const s = this.load();
    const now = this.clock();
    if (!s.on) return { t: 'no', why: 'off' };
    if (s.signedOut.includes(session)) return { t: 'no', why: 'out' };
    const name = this.link.status().name ?? '';
    const at = new Date(now).toISOString();
    const known = s.devices.find((d) => d.session === session);
    if (!known)
      this.save({
        ...s,
        devices: [
          {
            id: randomBytes(9).toString('base64url'),
            session,
            label: tidy(said.label, 60) || 'A browser',
            createdAt: at,
            seenAt: at,
            isNew: true,
          },
          ...s.devices,
        ].slice(0, SITE_OPEN_DEVICES_MAX),
      });
    // One write an hour is enough to know when it was last here.
    else if (now - Date.parse(known.seenAt) > 60 * 60_000)
      this.save({ ...s, devices: s.devices.map((d) => (d === known ? { ...d, seenAt: at } : d)) });
    return { t: 'ok', name };
  }

  /**
   * Asks the app on this computer, as the owner signed in from afar: the request carries the markers that keep
   * it away from everything that answers on this computer only. Null when the address is not the app's.
   */
  async ask(
    where: string,
    method: string,
    asked: Headers,
    body: Buffer | null,
    signal: AbortSignal,
  ): Promise<{
    status: number;
    headers: [string, string][];
    /** How long the app says its answer is, when it says so. */
    size: number | null;
    body: Response['body'];
  } | null> {
    if (!this.local) return null;
    const url = new URL(where, this.local);
    if (url.origin !== this.local) return null;
    const headers = new Headers(asked);
    // As the owner signed in from afar (the owner's decision of 2026-12-28: the site is the way in from
    // other devices, with everything a remote session has). This browser is signed in to the
    // owner's account, and its connection is sealed to this computer. Never as this computer itself.
    headers.set(LAN_HEADER, '1');
    headers.set(REMOTE_HEADER, '1');
    headers.set(SITE_HEADER, '1');
    headers.set('accept-encoding', 'identity');
    const res = await this.fetchFn(url, {
      method,
      headers,
      body: body && method !== 'GET' && method !== 'HEAD' ? new Uint8Array(body) : undefined,
      redirect: 'manual',
      signal,
    });
    const out: [string, string][] = [];
    res.headers.forEach((value, name) => {
      if (KEPT_HERE.has(name)) return;
      // The app names itself by its address on this computer. In the browser it lives at the root.
      out.push([
        name,
        name === 'location' && value.startsWith(`${this.local}/`)
          ? value.slice(this.local!.length)
          : value,
      ]);
    });
    const length = res.headers.get('content-length');
    return {
      status: res.status,
      headers: out,
      size: length !== null && /^\d+$/.test(length) ? Number(length) : null,
      body: res.body,
    };
  }

  /** Puts one frame on the connection to the site. */
  out(frame: Buffer): void {
    if (frame.length > MOST_FRAME + 5) return;
    try {
      this.socket?.send(frame);
    } catch {
      // The socket is closing. Its end is heard below.
    }
  }
  /** Waits while the site takes what was sent, so that a long answer does not pile up here. */
  async room(): Promise<void> {
    while (this.socket && this.socket.bufferedAmount > FULL_BUFFER)
      await new Promise((resolve) => setTimeout(resolve, 20));
  }
  /** Ends one browser, here and at the site. */
  drop(conn: number): void {
    const browser = this.browsers.get(conn);
    if (!browser) return;
    this.browsers.delete(conn);
    browser.end();
    this.out(framed(CLOSE, conn));
  }

  private dropAll(): void {
    for (const conn of [...this.browsers.keys()]) this.drop(conn);
  }

  /** A webhook, as the site passed it on: how long its head is, the head, and the exact body. */
  private async called(id: number, payload: Buffer): Promise<void> {
    const sock = this.socket;
    let answer: { status: number; said: unknown } = {
      status: 503,
      said: { error: 'This computer takes no webhooks now' },
    };
    if (this.hooks?.wanted() && this.calls < MOST_CALLS) {
      this.calls += 1;
      try {
        const length = payload.readUInt16BE(0);
        const { address, headers } = JSON.parse(payload.toString('utf8', 2, 2 + length)) as {
          address: string;
          headers: Record<string, string>;
        };
        const told = new Map(Object.entries(headers).map(([k, v]) => [k, String(v)]));
        answer = await this.hooks.receive(
          String(address),
          (name) => told.get(name),
          payload.subarray(2 + length),
        );
      } catch (e) {
        console.error('[site]', (e as Error).message);
        answer = { status: 500, said: { error: 'This did not work' } };
      } finally {
        this.calls -= 1;
      }
    }
    // The number means nothing on another connection.
    if (sock && this.socket === sock)
      this.out(framed(HOOKED, id, Buffer.from(JSON.stringify(answer), 'utf8')));
  }

  private heard(data: unknown): void {
    this.heardAt = this.clock();
    if (typeof data === 'string') return;
    const bytes = Buffer.from(data as ArrayBuffer);
    if (bytes.length < 5 || !this.identity) return;
    const kind = bytes[0];
    const conn = bytes.readUInt32BE(1);
    if (kind === OPEN) {
      const session = bytes.toString('utf8', 5);
      if (!SESSION.test(session)) {
        this.problem = 'The site is older than this ProjectBot, so nothing can be opened yet.';
        return this.out(framed(CLOSE, conn));
      }
      // The connection may be there for webhooks alone.
      if (!this.load().on || this.browsers.has(conn) || this.browsers.size >= MOST_BROWSERS)
        return this.out(framed(CLOSE, conn));
      this.browsers.set(conn, new Browser(this, conn, this.identity, session));
    } else if (kind === HOOK) void this.called(conn, bytes.subarray(5));
    else if (kind === DATA) this.browsers.get(conn)?.take(bytes.subarray(5));
    else if (kind === CLOSE) {
      this.browsers.get(conn)?.end();
      this.browsers.delete(conn);
    }
  }

  private close(): void {
    clearTimeout(this.retryTimer);
    clearInterval(this.beatTimer);
    const sock = this.socket;
    this.socket = null;
    this.connected = false;
    for (const browser of this.browsers.values()) browser.end();
    this.browsers.clear();
    if (sock) {
      sock.onopen = sock.onmessage = sock.onclose = sock.onerror = null;
      try {
        sock.close(1000);
      } catch {
        // Closed already.
      }
    }
  }

  private later(ms: number): void {
    clearTimeout(this.retryTimer);
    if (this.stopped) return;
    this.retryTimer = setTimeout(() => void this.sync(), ms * (0.8 + Math.random() * 0.4));
    this.retryTimer.unref?.();
  }

  /**
   * Brings the connection in line with what is set: there while this computer is linked and may be opened, or
   * while a routine may be called from the internet. Gone otherwise.
   */
  sync(): Promise<void> {
    this.syncing ??= this.syncInner().finally(() => {
      this.syncing = null;
    });
    return this.syncing;
  }

  private async syncInner(): Promise<void> {
    const s = this.load();
    const secrets = this.stopped ? null : await this.link.secrets().catch(() => null);
    if (!secrets) {
      // Not linked any more: nothing of it is kept.
      if (!this.stopped && (s.on || s.older || s.devices.length || s.signedOut.length))
        this.save(EMPTY);
      this.print = null;
      this.computer = null;
      return this.close();
    }
    this.computer = secrets.key.split('.')[0] ?? null;
    // It may have been turned off or on while this waited. Whoever did that called this as well.
    if (this.stopped || this.load().on !== s.on) return;
    if (!s.on) this.dropAll();
    if (!this.local || !(s.on || this.hooks?.wanted())) return this.close();
    if (this.socket) {
      // A dial that never opened is replaced here, not waited on forever.
      if (this.connected || this.clock() - this.dialedAt <= HANDSHAKE_MS) return;
      this.close();
    }
    this.identity = secrets.identity;
    let sock: RelaySocket;
    try {
      sock = this.socketFn(`${this.link.site.replace(/^http/, 'ws')}/api/computer/relay`, [
        'pb-relay',
        secrets.key,
      ]);
    } catch {
      // A dial that throws used to escape and leave nothing retrying. The watchdog would come back
      // anyway; this brings the next try sooner.
      return this.later(this.retryMs);
    }
    this.socket = sock;
    this.dialedAt = this.clock();
    sock.binaryType = 'arraybuffer';
    sock.onopen = () => {
      this.connected = true;
      void this.endAtSite();
      this.tries = 0;
      this.problem = null;
      this.heardAt = this.clock();
      clearInterval(this.beatTimer);
      this.beatTimer = setInterval(() => {
        // A connection that went quiet is taken down and made again.
        if (this.clock() - this.heardAt > QUIET_MS) return this.again(this.retryMs);
        try {
          sock.send('ping');
        } catch {
          // Heard as a close.
        }
      }, BEAT_MS);
      this.beatTimer.unref?.();
    };
    sock.onmessage = (event) => this.heard(event.data);
    sock.onerror = () => {};
    sock.onclose = (event) => {
      if (this.socket !== sock) return;
      // 4006: the site no longer knows this computer. 4000: another program connected with the same link.
      if (event.code === 4006) void this.link.ping();
      this.problem =
        event.code === 4000
          ? 'Another ProjectBot connected with the same link. Only one can be opened from the site.'
          : this.problem;
      this.tries += 1;
      this.again(
        event.code === 4000
          ? REPLACED_MS
          : Math.min(RETRY_MOST_MS, this.retryMs * 2 ** Math.min(this.tries - 1, 8)),
      );
    };
  }
  private again(ms: number): void {
    this.close();
    this.later(ms);
  }

  /** At the start of the app. `local` is the app's own address on this computer. */
  start(local: string): void {
    this.local = new URL(local).origin;
    void this.sync();
  }

  stop(): void {
    this.stopped = true;
    clearInterval(this.watchTimer);
    this.close();
  }
}
