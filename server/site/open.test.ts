import { createHmac } from 'node:crypto';
import { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalD1 } from '../../deploy/site/localD1.mjs';
import { LocalRelay } from '../../deploy/site/localRelay.mjs';
import { Tunnel, fingerprintOf } from '../../deploy/site/public/tunnel.js';
import { handle } from '../../deploy/site/worker.mjs';
import { ACCESS_SETTINGS } from '../backup/copy.js';
import { openDb } from '../db.js';
import { LAN_HEADER, REMOTE_HEADER } from '../fromOutside.js';
import { getSetting, setSetting } from '../store.js';
import { SiteLink } from './link.js';
import { SITE_HEADER, SITE_OPEN_KEY, SiteOpen, type RelaySocket } from './open.js';
import { registerSiteLinkRoutes } from './routes.js';

// A browser, the site and this computer together: the real code of all three. The site runs on a stand-in
// database and stand-in rooms, and sockets are passed by hand.

const SITE = 'https://projectbot.me';
const LOCAL = 'http://127.0.0.1:5480';

const fakeKey = () => ({
  seal: async (text: string, about: string) => Buffer.from(`sealed:${about}:${text}`, 'utf8'),
  open: async (bytes: Uint8Array, about: string) =>
    Buffer.from(bytes).toString('utf8').slice(`sealed:${about}:`.length),
});

/** What the site answers: a Response, or for a socket the stand-in room's way to put one in. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Answer = any;

interface Joined {
  said(data: unknown): void;
  left(): void;
}
/** One end of a socket to the site. What it sends reaches the room, and the room's frames reach it. */
class End implements RelaySocket {
  binaryType = '';
  bufferedAmount = 0;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;
  code = 0;
  private room: Joined | null = null;
  /** What the room holds of it. */
  readonly far = {
    send: (data: string | Uint8Array) => {
      const copy = typeof data === 'string' ? data : Uint8Array.from(data).buffer;
      setTimeout(() => !this.closed && this.onmessage?.({ data: copy }), 0);
    },
    close: (code = 1000) => this.end(code),
  };
  send(data: string | Uint8Array): void {
    const copy = typeof data === 'string' ? data : Uint8Array.from(data);
    setTimeout(() => !this.closed && this.room?.said(copy), 0);
  }
  close(code = 1000): void {
    this.end(code);
  }
  private end(code: number): void {
    if (this.closed) return;
    this.closed = true;
    this.code = code;
    setTimeout(() => {
      this.room?.left();
      this.onclose?.({ code });
    }, 0);
  }
  join(answer: { status: number; join?: (sock: End['far']) => Joined | null }): void {
    if (answer.status !== 101 || !answer.join) return this.end(1006);
    this.room = answer.join(this.far);
    if (this.room) setTimeout(() => this.onopen?.(), 0);
  }
}

const ends: SiteOpen[] = [];
afterEach(() => {
  for (const open of ends.splice(0)) open.stop();
});

function setup() {
  const env = {
    DB: new LocalD1(),
    RELAY: new LocalRelay(),
    ASSETS: { fetch: async () => new Response('a page') },
    SHOW_CODES: 'yes',
  };
  const site = (request: Request) =>
    handle(request, env, fetch, Date.now() + siteAhead) as Promise<Answer>;
  /** The site's clock, ahead of ours: it sends one code a minute to an address. */
  let siteAhead = 0;
  const toSite: typeof fetch = async (input, init) =>
    site(new Request(String(input), { ...init, signal: undefined }));
  let now = Date.now();
  const asked: Request[] = [];
  /** The app on this computer. */
  let app: (request: Request) => Response | Promise<Response> = () =>
    Response.json({ hello: 'from the app' });
  const db = openDb(':memory:');
  const link = new SiteLink(db, fakeKey(), {
    site: SITE,
    fetchFn: toSite,
    version: '0.1.0',
    pollMs: 10,
  });
  const dials: End[] = [];
  const open = new SiteOpen(db, link, {
    clock: () => now,
    retryMs: 20,
    fetchFn: async (input, init) => {
      const request = new Request(String(input), init);
      asked.push(request.clone());
      return app(request);
    },
    socketFn: (url, protocols) => {
      const end = new End();
      dials.push(end);
      void site(
        new Request(url.replace(/^ws/, 'http'), {
          headers: { Upgrade: 'websocket', 'Sec-WebSocket-Protocol': protocols.join(', ') },
        }),
      ).then((answer) => end.join(answer));
      return end;
    },
  });
  ends.push(open);
  open.start(LOCAL);

  const page = (origin: string, path: string, body: unknown, cookie?: string) =>
    site(
      new Request(origin + path, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: origin,
          'X-ProjectBot': '1',
          ...(cookie ? { Cookie: cookie } : {}),
        },
        body: JSON.stringify(body),
      }),
    ) as Promise<Response>;

  /** Somebody signed in at the site. */
  async function person(email: string) {
    const start = (await (await page(SITE, '/api/sign-in/email', { email })).json()) as object;
    const done = await page(SITE, '/api/sign-in/email/verify', start);
    const cookie = done.headers.getSetCookie()[0]!.split(';')[0]!;
    const me = async () =>
      (await (
        await site(new Request(`${SITE}/api/me`, { headers: { Cookie: cookie } }))
      ).json()) as {
        computers: { id: string; opens: boolean }[];
        sessions: { id: string; current: boolean }[];
      };
    return {
      cookie,
      me,
      post: (path: string, body: unknown = {}) => page(SITE, path, body, cookie),
      remove: (id: string) =>
        site(
          new Request(`${SITE}/api/computers/${id}`, {
            method: 'DELETE',
            headers: { Origin: SITE, 'X-ProjectBot': '1', Cookie: cookie },
          }),
        ) as Promise<Response>,
      /** The way to a computer: its own address and a ticket for it. */
      ticket: async (id: string) =>
        (await page(SITE, `/api/computers/${id}/open`, {}, cookie)) as Response,
    };
  }

  const tokenOf = (url: string | null) => new URL(url!).hash.slice('#connect='.length);

  /** This computer linked to the account of that address, with opening turned on. */
  async function ready(email = 'owner@example.com') {
    const who = await person(email);
    const status = await link.begin('Desk');
    await who.post('/api/link/approve', { token: tokenOf(status.connectUrl) });
    await vi.waitFor(() => expect(link.status().state).toBe('linked'));
    await open.turnOn();
    await link.ping();
    await vi.waitFor(async () => expect((await open.status()).connected).toBe(true));
    const [{ id }] = (await who.me()).computers as [{ id: string }];
    return { who, id };
  }
  /** A browser at the computer's own address, up to the sealed connection. */
  async function arrive(who: { ticket(id: string): Promise<Response> }, id: string) {
    const { address, ticket } = (await (await who.ticket(id)).json()) as {
      address: string;
      ticket: string;
    };
    const origin = new URL(address).origin;
    const entered = await page(origin, '/__pb/enter', { ticket });
    const cookie = entered.headers.getSetCookie()[0]?.split(';')[0] ?? '';
    const said = (await entered.json()) as { key: string; name: string };
    return { origin, cookie, entered, ...said, dial: () => dial(origin, cookie, said.key) };
  }
  async function dial(origin: string, cookie: string, key: string) {
    const end = new End();
    const tunnel = new Tunnel((bytes: Uint8Array) => end.send(bytes), key);
    end.onmessage = (event) => tunnel.got(event.data);
    end.onclose = () => tunnel.gone();
    const opened = new Promise<void>((resolve) => (end.onopen = resolve));
    end.join(
      await site(
        new Request(`${origin}/__pb/socket`, {
          headers: { Upgrade: 'websocket', Origin: origin, Cookie: cookie },
        }),
      ),
    );
    return { end, tunnel, opened };
  }
  /** One request through a tunnel, with its whole answer. */
  function get(
    tunnel: InstanceType<typeof Tunnel>,
    request: { method?: string; path: string; headers?: [string, string][]; body?: Uint8Array },
  ) {
    return new Promise<{ status: number; headers: [string, string][]; text: string }>(
      (resolve, reject) => {
        let head = { status: 0, headers: [] as [string, string][] };
        const parts: Uint8Array[] = [];
        tunnel.request(
          { method: 'GET', headers: [], body: null, ...request },
          {
            head: (status: number, headers: [string, string][]) => (head = { status, headers }),
            chunk: (bytes: Uint8Array) => parts.push(Uint8Array.from(bytes)),
            end: () => resolve({ ...head, text: Buffer.concat(parts).toString('utf8') }),
            fail: (why: string) => reject(new Error(why)),
          },
        );
      },
    );
  }

  return {
    env,
    db,
    link,
    open,
    site,
    page,
    person,
    ready,
    arrive,
    get,
    asked,
    dials,
    later: (ms: number) => (now += ms),
    siteLater: (ms: number) => (siteAhead += ms),
    serve: (next: typeof app) => (app = next),
  };
}

describe('opening a computer from the site', () => {
  it('is off until the owner turns it on', async () => {
    const s = setup();
    const who = await s.person('owner@example.com');
    await expect(s.open.turnOn()).rejects.toThrow(/Link this computer/);
    const status = await s.link.begin('Desk');
    await who.post('/api/link/approve', {
      token: new URL(status.connectUrl!).hash.slice('#connect='.length),
    });
    await vi.waitFor(() => expect(s.link.status().state).toBe('linked'));
    await s.link.ping();
    expect((await s.open.status()).state).toBe('off');
    expect(s.dials).toHaveLength(0);
    const [{ id, opens }] = (await who.me()).computers as [{ id: string; opens: boolean }];
    expect(opens).toBe(false);
    expect((await who.ticket(id)).status).toBe(409);

    const on = await s.open.turnOn();
    expect(on).toMatchObject({ state: 'on', devices: [] });
    expect(on.fingerprint).toMatch(/^[0-9a-f]{4}( [0-9a-f]{4}){3}$/);
    // Kept out of backups like the link itself.
    expect(ACCESS_SETTINGS).toContain("'site_open'");
    await s.link.ping();
    expect((await who.me()).computers[0]!.opens).toBe(true);
  });

  it('shows the app to a browser that is signed in, and tells the owner of it', async () => {
    const s = setup();
    const { who, id } = await s.ready();
    const there = await s.arrive(who, id);
    expect(there.entered.status).toBe(200);
    expect(there.origin).toMatch(/^https:\/\/[a-z2-9]{16}\.projectbot\.me$/);
    expect(there.entered.headers.getSetCookie()[0]).toMatch(
      /^__Host-pbo=.+; Path=\/; Secure; HttpOnly; SameSite=Strict/,
    );
    expect(there.name).toBe('Desk');
    // The browser shows the same letters as the computer.
    expect(await fingerprintOf(there.key)).toBe((await s.open.status()).fingerprint);

    const { tunnel, opened } = await there.dial();
    await opened;
    await tunnel.hello();
    expect(await tunnel.enter({ label: 'Chrome on Windows' })).toEqual({ t: 'ok', name: 'Desk' });
    const [device] = (await s.open.status()).devices;
    expect(device).toMatchObject({ label: 'Chrome on Windows', isNew: true });
    expect(s.open.newBrowsers()).toEqual([device]);
    // The owner sees no sign-in of the site, only what this computer calls it.
    expect(JSON.stringify(device)).not.toContain((await who.me()).sessions[0]!.id);
    await s.open.known(device!.id);
    expect(s.open.newBrowsers()).toEqual([]);

    const answer = await s.get(tunnel, {
      path: '/api/health?x=1',
      headers: [
        ['Accept', 'application/json'],
        ['Cookie', 'pb_lan=stolen'],
        ['X-Pm-Lan', ''],
        ['Host', 'evil.example'],
      ],
    });
    expect(answer).toMatchObject({ status: 200, text: '{"hello":"from the app"}' });
    const asked = s.asked.at(-1)!;
    expect(asked.url).toBe(`${LOCAL}/api/health?x=1`);
    // It reaches the app as the owner signed in from afar: never as this computer.
    expect(asked.headers.get(LAN_HEADER)).toBe('1');
    expect(asked.headers.get(REMOTE_HEADER)).toBe('1');
    expect(asked.headers.get(SITE_HEADER)).toBe('1');
    expect(asked.headers.get('accept')).toBe('application/json');
    expect(asked.headers.get('cookie')).toBeNull();
  });

  it('sends a body, passes a long answer on in pieces, and stops when asked', async () => {
    const s = setup();
    const { who, id } = await s.ready();
    const { tunnel, opened } = await (await s.arrive(who, id)).dial();
    await opened;
    await tunnel.hello();
    await tunnel.enter({ label: 'Chrome on Windows' });

    const big = Buffer.alloc(200_000, 'a');
    s.serve(async (request) =>
      Response.json(
        { got: (await request.text()).length, type: request.headers.get('content-type') },
        { status: 201, headers: { 'Set-Cookie': 'a=b', Location: `${LOCAL}/next?x=1` } },
      ),
    );
    const posted = await s.get(tunnel, {
      method: 'POST',
      path: '/api/things',
      headers: [['Content-Type', 'application/json']],
      body: new Uint8Array(big),
    });
    expect(posted.status).toBe(201);
    expect(JSON.parse(posted.text)).toEqual({ got: 200_000, type: 'application/json' });
    const names = posted.headers.map(([name]) => name);
    expect(names).not.toContain('set-cookie');
    expect(posted.headers).toContainEqual(['location', '/next?x=1']);

    s.serve(() => new Response(big));
    expect((await s.get(tunnel, { path: '/big' })).text).toHaveLength(200_000);

    // A stream that never ends by itself, like the events of a terminal.
    let cancelled = false;
    s.serve(
      () =>
        new Response(
          new ReadableStream({
            start: (c) => c.enqueue(new TextEncoder().encode('data: one\n\n')),
            cancel: () => void (cancelled = true),
          }),
          { headers: { 'Content-Type': 'text/event-stream' } },
        ),
    );
    const heard: string[] = [];
    const stop = tunnel.request(
      { method: 'GET', path: '/api/events', headers: [], body: null },
      {
        head: () => {},
        chunk: (bytes: Uint8Array) => heard.push(Buffer.from(bytes).toString()),
        end: () => {},
        fail: () => {},
      },
    );
    await vi.waitFor(() => expect(heard).toEqual(['data: one\n\n']));
    stop();
    await vi.waitFor(() => expect(cancelled).toBe(true));

    // Nothing but the app's own address is asked.
    await expect(s.get(tunnel, { path: '//evil.example/x' })).rejects.toThrow(/Not an address/);
    await expect(s.get(tunnel, { method: 'CONNECT', path: '/' })).rejects.toThrow(/Not a way/);
  });

  it('packs what shrinks for a browser that can unpack it, and nothing else', async () => {
    const s = setup();
    const { who, id } = await s.ready();
    const { tunnel, opened } = await (await s.arrive(who, id)).dial();
    await opened;
    await tunnel.hello();
    await tunnel.enter({ label: 'Chrome on Windows' });
    // What comes over the connection for the answers, before it is unpacked.
    let came = 0;
    const heard = tunnel.heard.bind(tunnel);
    tunnel.heard = (plain: Uint8Array) => {
      if (plain[0] === 0x44) came += plain.length - 5;
      heard(plain);
    };

    const script = 'export const answer = () => "the same line again and again";\n'.repeat(4000);
    s.serve(
      () => new Response(script, { headers: { 'Content-Type': 'text/javascript; charset=utf-8' } }),
    );
    const got = await s.get(tunnel, { path: '/src/main.tsx' });
    expect(got.text).toBe(script);
    expect(got.headers).toContainEqual(['content-type', 'text/javascript; charset=utf-8']);
    expect(came).toBeLessThan(script.length / 20);
    // The app is asked as before: the packing is done on this side of it.
    expect(s.asked.at(-1)!.headers.get('accept-encoding')).toBe('identity');

    // A picture is packed already, and a short answer is not worth it.
    came = 0;
    const picture = Buffer.alloc(100_000, 7);
    s.serve(() => new Response(picture, { headers: { 'Content-Type': 'image/png' } }));
    expect((await s.get(tunnel, { path: '/logo.png' })).text).toHaveLength(100_000);
    expect(came).toBe(100_000);
    came = 0;
    s.serve(() => Response.json({ ok: true }, { headers: { 'Content-Length': '11' } }));
    expect((await s.get(tunnel, { path: '/api/ok' })).text).toBe('{"ok":true}');
    expect(came).toBe(11);

    // A browser that does not say it can unpack gets the answer as it is.
    came = 0;
    const words = tunnel.words.bind(tunnel);
    tunnel.words = (value: Record<string, unknown>) => words({ ...value, z: undefined });
    s.serve(() => new Response(script, { headers: { 'Content-Type': 'text/javascript' } }));
    expect((await s.get(tunnel, { path: '/src/main.tsx' })).text).toBe(script);
    expect(came).toBe(script.length);
  });

  it('lets nothing through before a browser asked to be let in', async () => {
    const s = setup();
    const { who, id } = await s.ready();
    const first = await (await s.arrive(who, id)).dial();
    await first.opened;
    await first.tunnel.hello();
    const before = s.asked.length;
    await expect(s.get(first.tunnel, { path: '/api/health' })).rejects.toThrow();
    await vi.waitFor(() => expect(first.end.closed).toBe(true));
    expect(s.asked).toHaveLength(before);
  });

  it('is turned off when it was on with a code from an authenticator app, and says why', async () => {
    const s = setup();
    const { who, id } = await s.ready();
    const there = await s.arrive(who, id);
    setSetting(s.db, SITE_OPEN_KEY, {
      on: true,
      codeSealed: 'x',
      lastStep: 1,
      devices: [{ id: 'a', hash: 'b', label: 'c', createdAt: '', seenAt: '' }],
    });
    await s.open.sync();
    const status = await s.open.status();
    expect(status).toMatchObject({ state: 'off', connected: false, devices: [] });
    expect(status.problem).toContain('Turn it on again');
    const late = await there.dial();
    await vi.waitFor(() => expect(late.end.closed).toBe(true));
    expect(await s.open.turnOn()).toMatchObject({ state: 'on', problem: null });
  });

  it('opens nothing for a site that does not say which sign-in a browser has', async () => {
    const s = setup();
    await s.ready();
    const dial = s.dials.at(-1)!;
    dial.onmessage!({ data: Uint8Array.from([1, 0, 0, 0, 9]).buffer });
    dial.onmessage!({ data: Uint8Array.from([2, 0, 0, 0, 9, 1, 2, 3]).buffer });
    const status = await s.open.status();
    expect(status.problem).toContain('older than this ProjectBot');
    expect(status.devices).toEqual([]);
  });

  it('does not connect again when it is turned off in the middle of connecting', async () => {
    const s = setup();
    await s.ready();
    // As after a lost connection: it is about to connect when the owner turns it off.
    s.dials.at(-1)!.close();
    await new Promise((r) => setTimeout(r, 5));
    const before = s.dials.length;
    await Promise.all([s.open.sync(), s.open.sync(), s.open.off()]);
    await new Promise((r) => setTimeout(r, 100));
    expect(s.dials.slice(before).filter((d) => !d.closed)).toHaveLength(0);
    expect(await s.open.status()).toMatchObject({ state: 'off', connected: false });
  });

  it('connects again by itself after its socket dies, with no toggle from the owner', async () => {
    const s = setup();
    const { who, id } = await s.ready();
    const before = s.dials.length;
    // The way to the site drops, as a network change or a closed laptop lid does it.
    s.dials.at(-1)!.close();
    await vi.waitFor(() => expect(s.dials.length).toBeGreaterThan(before));
    await vi.waitFor(async () => expect((await s.open.status()).connected).toBe(true));
    // And a browser still gets the app over the new connection.
    const again = await s.arrive(who, id);
    const one = await again.dial();
    await one.opened;
    await one.tunnel.hello();
    expect((await one.tunnel.enter({ label: 'Edge on Windows' })).t).toBe('ok');
    expect((await s.get(one.tunnel, { path: '/' })).status).toBe(200);
  });

  it('knows a sign-in again, tells of another one, and shuts out the one it is told to', async () => {
    const s = setup();
    const { who, id } = await s.ready();
    const there = await s.arrive(who, id);
    const enter = async (at: typeof there, label: string) => {
      const one = await at.dial();
      await one.opened;
      await one.tunnel.hello();
      return { ...one, answer: await one.tunnel.enter({ label }) };
    };
    const first = await enter(there, 'Edge on Windows');
    const tab = await enter(there, 'Edge on Windows');
    expect((await s.open.status()).devices).toHaveLength(1);

    s.siteLater(2 * 60_000);
    const again = await s.person('owner@example.com');
    const phone = await s.arrive(again, id);
    const other = await enter(phone, 'Safari on iPhone or iPad');
    expect(other.answer).toMatchObject({ t: 'ok' });
    const { devices } = await s.open.status();
    expect(devices.map((d) => d.label)).toEqual(['Safari on iPhone or iPad', 'Edge on Windows']);

    await s.open.signOut(devices[1]!.id);
    await vi.waitFor(() => expect(first.end.closed && tab.end.closed).toBe(true));
    expect((await s.get(other.tunnel, { path: '/' })).status).toBe(200);
    // Its sign-in at the site is over as well, and the other one's is not.
    const me = (cookie: string) =>
      s.site(new Request(`${SITE}/api/me`, { headers: { Cookie: cookie } }));
    expect((await me(who.cookie)).status).toBe(401);
    expect((await me(again.cookie)).status).toBe(200);
    expect((await s.page(there.origin, '/__pb/enter', {}, there.cookie)).status).toBe(401);
  });

  it('keeps a browser out that was signed out here, when the site lets it through', async () => {
    const s = setup();
    const { who, id } = await s.ready();
    const there = await s.arrive(who, id);
    const one = await there.dial();
    await one.opened;
    await one.tunnel.hello();
    await one.tunnel.enter({ label: 'Edge' });
    vi.spyOn(s.link, 'endSignIn').mockResolvedValue(true);
    await s.open.signOut((await s.open.status()).devices[0]!.id);
    await vi.waitFor(() => expect(one.end.closed).toBe(true));
    const back = await there.dial();
    await back.opened;
    await back.tunnel.hello();
    expect(await back.tunnel.enter({ label: 'Edge' })).toEqual({ t: 'no', why: 'out' });
    await expect(s.get(back.tunnel, { path: '/' })).rejects.toThrow();
    // Also after opening was turned off and on again.
    await s.open.off();
    await s.open.turnOn();
    await vi.waitFor(async () => expect((await s.open.status()).connected).toBe(true));
    const later = await there.dial();
    await later.opened;
    await later.tunnel.hello();
    expect(await later.tunnel.enter({ label: 'Edge' })).toEqual({ t: 'no', why: 'out' });
  });

  it('ends a sign-in at the site later when it could not be reached', async () => {
    const s = setup();
    const { who, id } = await s.ready();
    const there = await s.arrive(who, id);
    const one = await there.dial();
    await one.opened;
    await one.tunnel.hello();
    await one.tunnel.enter({ label: 'Edge' });
    const me = async () =>
      (await s.site(new Request(`${SITE}/api/me`, { headers: { Cookie: who.cookie } }))).status;
    const away = vi.spyOn(s.link, 'endSignIn').mockResolvedValue(false);
    await s.open.signOut((await s.open.status()).devices[0]!.id);
    expect(await me()).toBe(200);
    away.mockRestore();
    // The next connection tells it.
    await s.open.off();
    await s.open.turnOn();
    await vi.waitFor(async () => expect(await me()).toBe(401));
  });

  it('ends no sign-in of another account', async () => {
    const s = setup();
    await s.ready();
    const stranger = await s.person('other@example.com');
    const [session] = (await stranger.me()).sessions;
    await s.link.endSignIn(session!.id);
    expect((await stranger.me()).sessions).toHaveLength(1);
    const key = (await s.link.secrets())!.key;
    const end = (headers: Record<string, string>) =>
      s.site(
        new Request(`${SITE}/api/computer/sign-out`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({ session: session!.id }),
        }),
      );
    expect((await end({})).status).toBe(401);
    expect((await end({ Authorization: `Bearer ${key}`, Origin: SITE })).status).toBe(403);
  });

  it('lets a browser leave by itself, in all its tabs', async () => {
    const s = setup();
    const { who, id } = await s.ready();
    const there = await s.arrive(who, id);
    const enter = async () => {
      const one = await there.dial();
      await one.opened;
      await one.tunnel.hello();
      return one;
    };
    const first = await enter();
    await first.tunnel.enter({ label: 'Edge' });
    const tab = await enter();
    await tab.tunnel.enter({ label: 'Edge' });
    // Before it is let in nothing is heard, this neither.
    const stranger = await enter();
    stranger.tunnel.words({ t: 'leave' });
    await vi.waitFor(() => expect(stranger.end.closed).toBe(true));
    expect((await s.open.status()).devices).toHaveLength(1);

    first.tunnel.words({ t: 'leave' });
    await vi.waitFor(() => expect(first.end.closed && tab.end.closed).toBe(true));
    // Nobody here has said who it was, so the notice stays. Leaving again after that forgets it.
    const [left] = (await s.open.status()).devices;
    expect(left).toMatchObject({ label: 'Edge', isNew: true });
    expect(s.open.newBrowsers()).toHaveLength(1);
    await s.open.known(left!.id);
    const back = await enter();
    await back.tunnel.enter({ label: 'Edge' });
    back.tunnel.words({ t: 'leave' });
    await vi.waitFor(() => expect(back.end.closed).toBe(true));
    expect((await s.open.status()).devices).toEqual([]);

    // At the site this browser's way in to the address ends as well, and only its own.
    const second = await s.arrive(who, id);
    expect((await s.page(there.origin, '/__pb/leave', {}, there.cookie)).status).toBe(200);
    expect((await s.page(there.origin, '/__pb/enter', {}, there.cookie)).status).toBe(401);
    expect((await s.page(there.origin, '/__pb/enter', {}, second.cookie)).status).toBe(200);
    const foreign = await s.site(
      new Request(`${there.origin}/__pb/leave`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: SITE,
          'X-ProjectBot': '1',
          Cookie: second.cookie,
        },
        body: '{}',
      }),
    );
    expect(foreign.status).toBe(403);
    expect((await s.page(there.origin, '/__pb/enter', {}, second.cookie)).status).toBe(200);
  });

  it('ends a browser when a frame was changed or the computer is not who the site says', async () => {
    const s = setup();
    const { who, id } = await s.ready();
    const there = await s.arrive(who, id);
    const one = await there.dial();
    await one.opened;
    await one.tunnel.hello();
    await one.tunnel.enter({ label: 'Chrome on Windows' });
    // A frame that the site changed on its way does not open, and the browser is dropped.
    const sealed = new Uint8Array(40).fill(7);
    sealed[0] = 3;
    one.end.send(sealed);
    await vi.waitFor(() => expect(one.end.closed).toBe(true));
    await expect(s.get(one.tunnel, { path: '/' })).rejects.toThrow();

    // A site that names another key than the computer's own is found out at the first answer.
    const other = await s.link.secrets();
    expect(other).not.toBeNull();
    const { generateKeyPairSync } = await import('node:crypto');
    const wrong = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
      .publicKey.export({ type: 'spki', format: 'der' })
      .toString('base64url');
    const end = new End();
    const tunnel = new Tunnel((bytes: Uint8Array) => end.send(bytes), wrong);
    end.onmessage = (event) => tunnel.got(event.data);
    const opened = new Promise<void>((resolve) => (end.onopen = resolve));
    end.join(
      await s.site(
        new Request(`${there.origin}/__pb/socket`, {
          headers: { Upgrade: 'websocket', Origin: there.origin, Cookie: there.cookie },
        }),
      ),
    );
    await opened;
    await expect(tunnel.hello()).rejects.toThrow(/not signed by this computer/);
  });
});

describe('who the site lets through to a computer', () => {
  it('gives a ticket once, for a minute, to the account that owns the computer', async () => {
    const s = setup();
    const { who, id } = await s.ready();
    const stranger = await s.person('other@example.com');
    expect((await stranger.ticket(id)).status).toBe(404);

    const { address, ticket } = (await (await who.ticket(id)).json()) as {
      address: string;
      ticket: string;
    };
    const origin = new URL(address).origin;
    // Only at the computer's own address, and only from its own page.
    expect(await (await s.page(SITE, '/__pb/enter', { ticket })).text()).toBe('a page');
    const elsewhere = `https://${'a'.repeat(16)}.projectbot.me`;
    expect((await s.page(elsewhere, '/__pb/enter', { ticket })).status).toBe(401);
    // That try used the ticket up.
    expect((await s.page(origin, '/__pb/enter', { ticket })).status).toBe(401);

    const again = (await (await who.ticket(id)).json()) as { ticket: string };
    const foreign = await s.site(
      new Request(`${origin}/__pb/enter`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: SITE, 'X-ProjectBot': '1' },
        body: JSON.stringify(again),
      }),
    );
    expect(foreign.status).toBe(403);
    expect((await s.page(origin, '/__pb/enter', again)).status).toBe(200);
    // The site's own pages and addresses are not there, and a computer's page is not on the site.
    expect((await s.site(new Request(`${origin}/api/me`))).status).toBe(404);
    expect((await s.site(new Request(`${origin}/privacy.html`, { method: 'POST' }))).status).toBe(
      404,
    );
    // An address of the app is where the one page goes once the computer let this browser in. Nothing is
    // served for it, and what a page asks for by itself gets no such answer.
    const to = async (path: string, headers: Record<string, string> = {}) => {
      const res = await s.site(new Request(origin + path, { headers }));
      return res.status === 302 ? res.headers.get('Location') : res.status;
    };
    expect(await to('/privacy')).toBe('/__pb/open#/privacy');
    expect(await to('/project/3?tab=files', { 'Sec-Fetch-Dest': 'document' })).toBe(
      '/__pb/open#/project/3?tab=files',
    );
    expect(await to('/')).toBe('/__pb/open');
    expect(await to('/project/3', { 'Sec-Fetch-Dest': 'script' })).toBe(404);
    // Only a missed page GET in the app frame can be tried again. No private path in the reply.
    const frame = { 'Sec-Fetch-Dest': 'iframe' };
    for (const path of ['/', '/bots?chat=7']) {
      const missed = await s.site(new Request(origin + path, { headers: frame }));
      expect(missed.status).toBe(404);
      expect(missed.headers.get('Content-Type')).toContain('text/html');
      expect(missed.headers.get('Cache-Control')).toBe('no-store');
      expect(missed.headers.get('Content-Security-Policy')).toContain("default-src 'none'");
      expect(missed.headers.get('Content-Security-Policy')).toContain(
        `frame-ancestors 'self' ${SITE}`,
      );
      const page = await missed.text();
      expect(page).toContain('data-pb-missed');
      expect(page).not.toMatch(/<script|chat=7|There is nothing at this address/);
    }
    for (const path of ['/api', '/api/me', '/__pb', '/__pb/nothing', '//other.test/x', '/bots']) {
      const other = await s.site(
        new Request(origin + path, { headers: frame, method: path === '/bots' ? 'POST' : 'GET' }),
      );
      expect(other.status).toBe(404);
      expect(other.headers.get('Content-Type')).toContain('application/json');
    }
    expect(await to('/api/health')).toBe(404);
    expect(await to('/__pb/nothing')).toBe(404);
    expect(await to('//elsewhere.example/x')).toBe(404);
    expect((await s.site(new Request(`${SITE}/open`))).status).toBe(404);
    const host = new URL(origin).hostname.split('.')[0]!;
    expect((await who.me()).computers[0]).toMatchObject({ id, opens: true, host });
    // Top-level visits to the computer's shell go back to projectbot.me/app so the address bar stays clean.
    const topLevel = await s.site(
      new Request(`${origin}/__pb/open`, { headers: { 'Sec-Fetch-Dest': 'document' } }),
    );
    expect(topLevel.status).toBe(302);
    expect(topLevel.headers.get('Location')).toBe(`${SITE}/app?open=${host}`);
    expect(topLevel.headers.get('Referrer-Policy')).toBe('no-referrer');
    const framedShell = await s.site(
      new Request(`${origin}/__pb/open`, { headers: { 'Sec-Fetch-Dest': 'iframe' } }),
    );
    expect(framedShell.status).toBe(200);
    expect(framedShell.headers.get('Content-Security-Policy')).toContain(`frame-ancestors ${SITE}`);
    const shell = await s.site(new Request(`${origin}/__pb/open`));
    expect(shell.headers.get('Content-Security-Policy')).toContain(`frame-ancestors ${SITE}`);
    const appSub = await s.site(new Request(`${SITE}/app/board`));
    expect(appSub.status).toBe(200);
    expect(appSub.headers.get('Content-Security-Policy')).toContain(
      'frame-src https://*.projectbot.me',
    );
    expect(appSub.headers.get('Content-Security-Policy')).toContain("frame-ancestors 'none'");
    expect(
      (await s.site(new Request(`${origin}/__pb/sw.js`))).headers.get('Service-Worker-Allowed'),
    ).toBe('/');
  });

  it('wants the page of the computer for a socket, and the computer itself for the other', async () => {
    const s = setup();
    const { who, id } = await s.ready();
    const there = await s.arrive(who, id);
    const socket = (headers: Record<string, string>, path = `${there.origin}/__pb/socket`) =>
      s.site(new Request(path, { headers: { Upgrade: 'websocket', ...headers } }));
    expect((await socket({ Origin: SITE, Cookie: there.cookie })).status).toBe(403);
    expect((await socket({ Origin: there.origin })).status).toBe(401);
    expect((await socket({ Origin: there.origin, Cookie: who.cookie })).status).toBe(401);
    expect((await socket({ Origin: there.origin, Cookie: there.cookie })).status).toBe(101);
    // A computer's address takes no web page and no made-up key.
    const relay = `${SITE}/api/computer/relay`;
    expect(
      (await socket({ 'Sec-WebSocket-Protocol': `pb-relay, ${id}.wrong` }, relay)).status,
    ).toBe(401);
    expect((await socket({ 'Sec-WebSocket-Protocol': 'pb-relay' }, relay)).status).toBe(400);
    const key = (await s.link.secrets())!.key;
    expect(
      (await socket({ 'Sec-WebSocket-Protocol': `pb-relay, ${key}`, Origin: SITE }, relay)).status,
    ).toBe(403);
  });

  it('closes what was opened when the sign-in ends or the computer leaves the account', async () => {
    const s = setup();
    const { who, id } = await s.ready();
    const there = await s.arrive(who, id);
    const one = await there.dial();
    await one.opened;
    await one.tunnel.hello();
    await one.tunnel.enter({ label: 'Chrome on Windows' });

    await who.post('/api/sign-out');
    await vi.waitFor(() => expect(one.end.code).toBe(4006));
    expect((await s.page(there.origin, '/__pb/enter', {}, there.cookie)).status).toBe(401);
    // The computer's own connection stays.
    expect((await s.open.status()).connected).toBe(true);

    s.siteLater(2 * 60_000);
    const back = await s.person('owner@example.com');
    await back.remove(id);
    await vi.waitFor(() => expect(s.link.status().state).toBe('off'));
    await vi.waitFor(async () => expect((await s.open.status()).state).toBe('off'));
    expect(getSetting(s.db, SITE_OPEN_KEY)).toMatchObject({ on: false, devices: [] });
  });

  it('holds eight browsers for a computer, and tells one that the computer is away', async () => {
    const s = setup();
    const { who, id } = await s.ready();
    const there = await s.arrive(who, id);
    const many = [];
    for (let i = 0; i < 8; i++) many.push(await there.dial());
    await Promise.all(many.map((m) => m.opened));
    const ninth = await there.dial();
    await vi.waitFor(() => expect(ninth.end.code).toBe(4005));

    await s.open.off();
    // Closed by the computer, or with its connection, whichever is heard first.
    await vi.waitFor(() => expect([4002, 4006]).toContain(many[0]!.end.code));
    await s.link.ping();
    const late = await there.dial();
    await vi.waitFor(() => expect(late.end.closed).toBe(true));
    expect((await s.page(there.origin, '/__pb/enter', {}, there.cookie)).status).toBe(401);
    expect(await s.open.status()).toMatchObject({ state: 'off', devices: [], connected: false });
  });
});

describe('a webhook from the internet', () => {
  const ADDRESS = 'abcdefghijklmnopqrstuvwx';
  /** This computer, linked, with a routine that may be called. Opening is off. */
  async function hooked() {
    const s = setup();
    const got: { address: string; event?: string; secret?: string; raw: string }[] = [];
    let wanted = true;
    s.open.hooks = {
      wanted: () => wanted,
      receive: async (address, header, raw) => {
        got.push({
          address,
          event: header('x-event'),
          secret: header('authorization'),
          raw: raw.toString('utf8'),
        });
        return address === ADDRESS
          ? { status: 200, said: { outcome: 'started' } }
          : { status: 401, said: { error: 'Unknown address or wrong secret' } };
      },
    };
    const who = await s.person('owner@example.com');
    const status = await s.link.begin('Desk');
    await who.post('/api/link/approve', {
      token: new URL(status.connectUrl!).hash.slice('#connect='.length),
    });
    await vi.waitFor(() => expect(s.link.status().state).toBe('linked'));
    await vi.waitFor(() => expect(s.open.hookBase()).not.toBeNull());
    await vi.waitFor(() => expect(s.dials.at(-1)?.onmessage).toBeTruthy());
    await new Promise((resolve) => setTimeout(resolve, 20));
    const base = s.open.hookBase()!;
    const send = (
      body: string,
      headers: Record<string, string> = {},
      to = `${base}/${ADDRESS}`,
      method = 'POST',
    ) =>
      s.site(
        new Request(to, {
          method,
          headers: {
            'Content-Type': 'application/json',
            'X-Signature-256': `sha256=${createHmac('sha256', 'x').update(body).digest('hex')}`,
            ...headers,
          },
          body: method === 'GET' ? undefined : body,
        }),
      ) as Promise<Response>;
    const id = (await who.me()).computers[0]!.id;
    return { ...s, who, id, got, base, send, want: (on: boolean) => (wanted = on) };
  }

  it('reaches what takes webhooks, byte for byte, and nothing else of the app', async () => {
    const s = await hooked();
    expect(s.base).toBe(`${SITE}/hooks/${s.id}`);
    const body = '{ "n": 1,  "word": "één" }';
    const res = await s.send(body, { 'X-Event': 'order', 'X-Else': 'left out' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ outcome: 'started' });
    expect(s.got).toEqual([{ address: ADDRESS, event: 'order', secret: undefined, raw: body }]);
    expect((await s.send('{}', {}, `${s.base}/${'z'.repeat(24)}`)).status).toBe(401);
    expect(s.asked).toHaveLength(0);
    // As much as the app takes goes through whole.
    const long = JSON.stringify('x'.repeat(256 * 1024 - 2));
    expect((await s.send(long)).status).toBe(200);
    expect(s.got.at(-1)!.raw).toBe(long);
  });

  it('is refused at the site when it is not as it should be', async () => {
    const s = await hooked();
    expect((await s.send('{}', { Authorization: 'Bearer secret' })).status).toBe(400);
    expect((await s.send('{}', { 'X-Signature-256': '' })).status).toBe(401);
    expect((await s.send('{}', { 'Content-Type': 'text/plain' })).status).toBe(415);
    expect((await s.send('{}', { Origin: 'https://example.com' })).status).toBe(403);
    expect((await s.send('', {}, undefined, 'GET')).status).toBe(405);
    expect((await s.send('x'.repeat(256 * 1024 + 1))).status).toBe(413);
    expect((await s.send('{}', {}, `${SITE}/hooks/nobody/${ADDRESS}`)).status).toBe(404);
    expect(s.got).toHaveLength(0);
  });

  it('lets no browser in over a connection that is there for webhooks alone', async () => {
    const s = await hooked();
    expect((await s.who.ticket(s.id)).status).toBe(409);
    // A site that lies: it says a browser is there all the same.
    const sent: Uint8Array[] = [];
    const end = s.dials.at(-1)!;
    end.send = (data) => void (typeof data !== 'string' && sent.push(data));
    end.onmessage!({ data: Uint8Array.from([1, 0, 0, 0, 9]).buffer });
    end.onmessage!({ data: Uint8Array.from([2, 0, 0, 0, 9, 1, 2, 3]).buffer });
    expect(sent.map((f) => f[0])).toEqual([3]);
  });

  it('keeps arriving after opening is turned off, which sends every browser away', async () => {
    const s = await hooked();
    await s.open.turnOn();
    await s.link.ping();
    const there = await s.arrive(s.who, s.id);
    const one = await there.dial();
    await one.opened;
    await one.tunnel.hello();
    s.later(30_000);
    await one.tunnel.enter({ label: 'Edge' });
    let let_go = false;
    s.serve(
      () =>
        new Response(
          new ReadableStream({
            start: (c) => c.enqueue(new TextEncoder().encode('first')),
            cancel: () => void (let_go = true),
          }),
        ),
    );
    void s.get(one.tunnel, { path: '/api/stream' }).catch(() => {});
    await vi.waitFor(() => expect(s.asked).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 20));
    const dials = s.dials.length;

    await s.open.off();
    await vi.waitFor(() => expect(one.end.code).toBe(4006));
    await vi.waitFor(() => expect(let_go).toBe(true));
    expect((await s.send('{}')).status).toBe(200);
    expect(s.dials).toHaveLength(dials);
  });

  it('is told to try later when nobody answers, and is not wanted by a computer without such a routine', async () => {
    const s = await hooked();
    const end = s.dials.at(-1)!;
    s.want(false);
    await s.open.sync();
    await vi.waitFor(() => expect(end.closed).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 20));
    const res = await s.send('{}');
    expect(res.status).toBe(503);
    expect(res.headers.get('retry-after')).toBe('60');

    // The connection ends while somebody waits.
    s.want(true);
    s.open.hooks!.receive = () => new Promise(() => {});
    await s.open.sync();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const waiting = s.send('{}');
    await new Promise((resolve) => setTimeout(resolve, 20));
    s.open.stop();
    expect((await waiting).status).toBe(503);
  });
});

describe('the settings of opening', () => {
  it('answer on this computer only', async () => {
    const s = setup();
    const app = new Hono();
    registerSiteLinkRoutes(app, s.link, s.open);
    for (const header of [LAN_HEADER, REMOTE_HEADER])
      for (const [method, path] of [
        ['GET', '/site-open'],
        ['POST', '/site-open'],
        ['DELETE', '/site-open'],
        ['POST', '/site-open/devices/x'],
        ['DELETE', '/site-open/devices/x'],
      ] as const) {
        const res = await app.request(path, { method, headers: { [header]: '1' } });
        expect(res.status, `${method} ${path}`).toBe(403);
      }
    const res = await app.request('/site-open');
    expect(await res.json()).toMatchObject({ state: 'off', devices: [] });
    expect((await app.request('/site-open', { method: 'POST' })).status).toBe(409);
  });
});
