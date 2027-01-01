// Opening a computer from the site (docs/WEB-APP.md, "Opening a computer"). A computer that allows it keeps one
// connection to this site. A browser that is signed in gets a second one, at a web address that belongs to that
// computer alone, and this site passes bytes between the two. It cannot read them: the two ends agree on a key
// of their own (public/tunnel.js and the app's server/site/wire.ts), and the computer asks each new browser for
// a code that this site never sees.
/* global WebSocketPair, WebSocketRequestResponsePair -- Cloudflare's, for the class Relay only. */
import {
  Refused,
  answer,
  body,
  computer,
  cookies,
  fromAProgram,
  fromOurPage,
  hash,
  letters,
  needSignIn,
  random,
  slowDown,
} from './account.mjs';

const TICKET_MS = 60_000;
const OPEN_COOKIE = '__Host-pbo';
const OPEN_SECONDS = 30 * 24 * 60 * 60;
const HOST_LETTERS = 'abcdefghijkmnpqrstuvwxyz23456789';
const HOST = /^([a-z2-9]{16})\.(.+)$/;
/** The files of a computer's own address, and what they are called among the site's files. */
const FILES = {
  '/__pb/open': '/open',
  '/__pb/open.js': '/open.js',
  '/__pb/tunnel.js': '/tunnel.js',
  '/__pb/sw.js': '/open-sw.js',
  '/__pb/site.css': '/site.css',
  '/__pb/favicon.svg': '/favicon.svg',
  '/__pb/apple-touch-icon.png': '/apple-touch-icon.png',
};
/** Those of them that the site's own pages use as well. */
const SHARED = new Set(['/site.css', '/favicon.svg', '/apple-touch-icon.png']);

// ---- Passing on. Between the site and a computer every frame says which browser it belongs to.

export const OPEN = 1;
export const DATA = 2;
export const CLOSE = 3;
/** A webhook for the computer, and its answer. The number is that of the call, not of a browser. */
export const HOOK = 4;
export const HOOKED = 5;
export const MOST_BROWSERS = 8;
/** One sealed chunk and its envelope. A longer frame is not ours. */
export const MOST_FRAME = 256 * 1024;
/** The body of one webhook. The app takes as much. */
export const MOST_HOOK = 256 * 1024;
const MOST_CALLS = 16;
const HOOK_MS = 10_000;
/** Why a socket was closed. A page reads these. */
export const WHY = {
  replaced: 4000,
  away: 4002,
  bad: 4003,
  unreachable: 4004,
  full: 4005,
  ended: 4006,
};

export function framed(kind, conn, payload = new Uint8Array(0)) {
  const out = new Uint8Array(5 + payload.length);
  out[0] = kind;
  new DataView(out.buffer).setUint32(1, conn);
  out.set(payload, 5);
  return out;
}
export function unframed(bytes) {
  if (bytes.length < 5) return null;
  return {
    kind: bytes[0],
    conn: new DataView(bytes.buffer, bytes.byteOffset).getUint32(1),
    payload: bytes.subarray(5),
  };
}
const bytesOf = (message) =>
  typeof message === 'string'
    ? null
    : message instanceof Uint8Array
      ? message
      : new Uint8Array(message);
const shut = (sock, code, why) => {
  try {
    sock.close(code, why);
  } catch {
    // Closed already.
  }
};

/**
 * `hub` knows who is connected: computer() is the computer's socket or null, browsers() is a list of
 * { sock, conn, session }. A socket has send(bytes) and close(code, reason).
 */

/** A computer connected. An older connection of it ends, and with it what browsers had agreed with it. */
export function computerJoined(hub, older = []) {
  for (const sock of older) shut(sock, WHY.replaced, 'This computer connected again');
  for (const { sock } of hub.browsers()) shut(sock, WHY.away, 'The computer connected again');
}

/** The number a new browser gets, or why it cannot come in. */
export function browserJoins(hub) {
  if (!hub.computer()) return { refused: WHY.unreachable, why: 'The computer is not connected' };
  const taken = new Set(hub.browsers().map((b) => b.conn));
  if (taken.size >= MOST_BROWSERS) return { refused: WHY.full, why: 'Too many browsers are open' };
  let conn;
  do conn = crypto.getRandomValues(new Uint32Array(1))[0];
  while (conn === 0 || taken.has(conn));
  return { conn };
}
/** The computer hears which sign-in at the site this browser came with, so that it can end that one. */
export function browserJoined(hub, conn, session) {
  hub.computer()?.send(framed(OPEN, conn, new TextEncoder().encode(session)));
}

export function fromBrowser(hub, sock, conn, message) {
  const bytes = bytesOf(message);
  const to = hub.computer();
  if (!bytes || bytes.length > MOST_FRAME) return shut(sock, WHY.bad, 'Not understood');
  if (!to) return shut(sock, WHY.away, 'The computer went away');
  to.send(framed(DATA, conn, bytes));
}

export function fromComputer(hub, sock, message, calls = new Map()) {
  // A text "ping" is the computer asking whether the way still works. The runtime answers it itself
  // while this room sleeps (the auto-response in the constructor); if one reaches here awake, it is
  // still a keepalive, not a reason to throw the computer off.
  if (typeof message === 'string') return;
  const bytes = bytesOf(message);
  const said = bytes && bytes.length <= MOST_FRAME + 5 ? unframed(bytes) : null;
  if (!said || (said.kind !== DATA && said.kind !== CLOSE && said.kind !== HOOKED))
    return shut(sock, WHY.bad, 'Not understood');
  // Too late, or never asked: nobody waits for it.
  if (said.kind === HOOKED) return calls.get(said.conn)?.(said.payload);
  const to = hub.browsers().find((b) => b.conn === said.conn);
  if (!to) return;
  if (said.kind === DATA) to.sock.send(said.payload);
  else shut(to.sock, WHY.ended, 'The computer closed this');
}

export function browserLeft(hub, conn) {
  hub.computer()?.send(framed(CLOSE, conn));
}

/**
 * A webhook for the computer: handed over as it came, and answered with what the computer says. Nothing is kept
 * for later. `calls` holds who waits for an answer.
 */
export function callComputer(hub, calls, payload, ms = HOOK_MS) {
  const to = hub.computer();
  if (!to || calls.size >= MOST_CALLS) return Promise.resolve(null);
  let id;
  do id = crypto.getRandomValues(new Uint32Array(1))[0];
  while (id === 0 || calls.has(id));
  return new Promise((resolve) => {
    const done = (answer) => {
      clearTimeout(timer);
      calls.delete(id);
      resolve(answer);
    };
    const timer = setTimeout(() => done(null), ms);
    calls.set(id, done);
    to.send(framed(HOOK, id, payload));
  });
}
/** Nobody will answer these any more. */
export function noAnswers(calls) {
  for (const done of [...calls.values()]) done(null);
}

/** The computer's connection ended. One that took its place meanwhile keeps its browsers. */
export function computerLeft(hub, sock) {
  const now = hub.computer();
  if (now && now !== sock) return;
  for (const b of hub.browsers()) shut(b.sock, WHY.away, 'The computer went away');
}

/** A sign-in ended (its browsers leave), or the computer left the account (everybody leaves). */
export function dropped(hub, session) {
  for (const b of hub.browsers())
    if (!session || b.session === session) {
      shut(b.sock, WHY.ended, 'This sign-in ended');
      browserLeft(hub, b.conn);
    }
  if (!session) {
    const sock = hub.computer();
    if (sock) shut(sock, WHY.ended, 'This computer is not linked');
  }
}

/**
 * The room of one computer, on Cloudflare (a Durable Object that sleeps between frames). Only this Worker
 * reaches it, and says who a socket is: the checks are done before, in `relay` below.
 */
export class Relay {
  constructor(state) {
    this.state = state;
    // A room with a call in it does not sleep, so memory is enough.
    this.calls = new Map();
    // "ping" is answered without waking the room.
    state.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }
  hub() {
    const { state } = this;
    return {
      computer: () => state.getWebSockets('computer').find((s) => s.readyState === 1) ?? null,
      browsers: () =>
        state
          .getWebSockets('browser')
          .filter((s) => s.readyState === 1)
          .map((sock) => ({ sock, ...sock.deserializeAttachment() })),
    };
  }
  async fetch(request) {
    const role = request.headers.get('X-Relay-Role');
    const hub = this.hub();
    if (role === 'drop') {
      dropped(hub, request.headers.get('X-Relay-Session') || null);
      return new Response(null, { status: 204 });
    }
    if (role === 'hook')
      return hookAnswer(
        await callComputer(hub, this.calls, new Uint8Array(await request.arrayBuffer())),
      );
    const [client, server] = Object.values(new WebSocketPair());
    if (role === 'computer') {
      noAnswers(this.calls);
      computerJoined(hub, this.state.getWebSockets('computer'));
      this.state.acceptWebSocket(server, ['computer']);
      return new Response(null, {
        status: 101,
        webSocket: client,
        headers: { 'Sec-WebSocket-Protocol': 'pb-relay' },
      });
    }
    const join = browserJoins(hub);
    if (join.refused) {
      // Accepted and closed at once, so that the page hears why.
      server.accept();
      server.close(join.refused, join.why);
      return new Response(null, { status: 101, webSocket: client });
    }
    server.serializeAttachment({
      conn: join.conn,
      session: request.headers.get('X-Relay-Session') ?? '',
    });
    this.state.acceptWebSocket(server, ['browser']);
    browserJoined(hub, join.conn, request.headers.get('X-Relay-Session') ?? '');
    return new Response(null, { status: 101, webSocket: client });
  }
  webSocketMessage(sock, message) {
    const hub = this.hub();
    if (this.state.getTags(sock).includes('computer')) fromComputer(hub, sock, message, this.calls);
    else fromBrowser(hub, sock, sock.deserializeAttachment().conn, message);
  }
  left(sock) {
    const hub = this.hub();
    if (this.state.getTags(sock).includes('computer')) {
      const now = hub.computer();
      if (!now || now === sock) noAnswers(this.calls);
      computerLeft(hub, sock);
    } else browserLeft(hub, sock.deserializeAttachment().conn);
  }
  webSocketClose(sock, code) {
    this.left(sock);
    shut(sock, code === 1005 || code === 1006 ? 1000 : code, 'Closed');
  }
  webSocketError(sock) {
    this.left(sock);
  }
}

// ---- Who may connect

const room = (env, id) => {
  if (!env.RELAY) throw new Refused(503, 'Opening a computer is not set up on this site yet');
  return env.RELAY.get(env.RELAY.idFromName(id));
};
/** Hands a socket to the room of a computer. What says who it is comes from here and from nowhere else. */
function handOn(request, env, id, role, session = '') {
  if ((request.headers.get('Upgrade') ?? '').toLowerCase() !== 'websocket')
    throw new Refused(426, 'This address is for a socket');
  const headers = new Headers(request.headers);
  for (const name of ['Cookie', 'Authorization', 'Sec-WebSocket-Protocol']) headers.delete(name);
  headers.set('X-Relay-Role', role);
  headers.set('X-Relay-Session', session);
  return room(env, id).fetch(new Request(request.url, { headers }));
}

/** The address of a computer's own place, next to the site's. */
const placeOf = (url, host) => `${url.protocol}//${host}.${url.host}`;

/** The account's page asks for the way to a computer: once, within a minute. */
async function ticket(request, env, now, id) {
  fromOurPage(request);
  await slowDown(request, env);
  const who = await needSignIn(request, env, now);
  room(env, id);
  const row = await env.DB.prepare(
    'SELECT id, host, open FROM computers WHERE id = ? AND account_id = ?',
  )
    .bind(id, who.account)
    .first();
  if (!row) throw new Refused(404, 'That computer is not in your account');
  if (!row.open)
    throw new Refused(
      409,
      'This computer does not let itself be opened from here. Turn that on in its Settings, Access.',
    );
  let host = row.host;
  if (!host) {
    host = letters(16, HOST_LETTERS);
    await env.DB.prepare('UPDATE computers SET host = ? WHERE id = ? AND host IS NULL')
      .bind(host, id)
      .run();
    host = (await env.DB.prepare('SELECT host FROM computers WHERE id = ?').bind(id).first()).host;
  }
  const pass = random(24);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM tickets WHERE expires_at < ?').bind(now),
    env.DB.prepare(
      'INSERT INTO tickets (hash, computer_id, session_id, expires_at) VALUES (?, ?, ?, ?)',
    ).bind(await hash(pass), id, who.id, now + TICKET_MS),
  ]);
  return answer(200, { address: `${placeOf(new URL(request.url), host)}/__pb/open`, ticket: pass });
}

/** A computer's own connection. It proves itself with the second word of the socket's protocols. */
async function computerSocket(request, env) {
  const said = (request.headers.get('Sec-WebSocket-Protocol') ?? '')
    .split(',')
    .map((s) => s.trim());
  if (said[0] !== 'pb-relay' || !said[1]) throw new Refused(400, 'Not a computer');
  const row = await computer(request, env, said[1]);
  return handOn(request, env, row.id, 'computer');
}

// ---- A webhook from the internet: POST /hooks/<the computer>/<the routine's address>

const HOOK_AT = /^\/hooks\/([A-Za-z0-9_-]{1,40})\/([A-Za-z0-9_-]{16,64})$/;
/** What the computer hears of a call besides its body. A secret sent as it is would be read here, so it is refused. */
const TOLD = [
  'x-signature-256',
  'x-timestamp',
  'x-delivery-id',
  'x-event',
  'x-hub-signature-256',
  'x-github-event',
  'x-github-delivery',
];

/** What was sent, up to so much. The length somebody claims is not believed. */
async function upTo(request, most) {
  const parts = [];
  let size = 0;
  const reader = request.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > most) {
      reader.cancel().catch(() => {});
      throw new Refused(413, 'Too large');
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** The computer's own words, as an answer to whoever called. */
export function hookAnswer(payload) {
  const away = new Refused(503, 'This computer is not there now. Try again later.');
  let said;
  try {
    said = payload && JSON.parse(new TextDecoder().decode(payload));
  } catch {
    // Said below.
  }
  if (!said || !Number.isInteger(said.status) || said.status < 200 || said.status > 599)
    return answer(away.status, { error: away.message }, { 'Retry-After': '60' });
  return answer(said.status, said.said ?? {});
}

async function hook(request, env, id, address) {
  if (request.method !== 'POST') throw new Refused(405, 'Send a POST');
  fromAProgram(request);
  if (request.headers.get('Authorization'))
    throw new Refused(
      400,
      'Do not send the secret itself over the internet: make a new one, and sign the body with it',
    );
  if (!/^application\/([\w.-]+\+)?json\s*(;|$)/i.test(request.headers.get('Content-Type') ?? ''))
    throw new Refused(415, 'Send JSON');
  if (!request.headers.get('X-Signature-256') && !request.headers.get('X-Hub-Signature-256'))
    throw new Refused(401, 'Not signed');
  if (env.LIMIT) {
    // For each computer and sender, so that nobody can use up what another sender has.
    const key = `hook:${id}:${request.headers.get('CF-Connecting-IP') ?? 'unknown'}`;
    if (!(await env.LIMIT.limit({ key })).success)
      throw new Refused(429, 'Too many. Wait a minute.');
  }
  // A room is made by asking for it, so only a computer that is there gets one.
  if (!(await env.DB.prepare('SELECT id FROM computers WHERE id = ?').bind(id).first()))
    throw new Refused(404, 'There is nothing at this address');
  const raw = await upTo(request, MOST_HOOK);
  const headers = {};
  for (const name of TOLD) {
    const value = request.headers.get(name);
    if (value !== null) headers[name] = value.slice(0, 256);
  }
  const head = new TextEncoder().encode(JSON.stringify({ address, headers }));
  const payload = new Uint8Array(2 + head.length + raw.length);
  new DataView(payload.buffer).setUint16(0, head.length);
  payload.set(head, 2);
  payload.set(raw, 2 + head.length);
  return room(env, id).fetch('https://relay/', {
    method: 'POST',
    headers: { 'X-Relay-Role': 'hook' },
    body: payload,
  });
}

// ---- A computer's own address: <16 letters>.projectbot.me

/** The policy of the one page at a computer's address. The app it shows comes through the connection. */
const shellPolicy = (url, rest) =>
  `default-src 'none'; style-src 'self'; img-src 'self'; script-src 'self'; connect-src 'self' ${url.protocol === 'https:' ? 'wss:' : 'ws:'}//${url.host}; frame-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors ${url.protocol}//${rest}`;

/** Which browser this is at this address: the sign-in it came from still holds, and the computer is still its. */
async function opened(request, env, now, host) {
  const token = cookies(request)[OPEN_COOKIE];
  if (!token) return null;
  return env.DB.prepare(
    `SELECT o.id, o.session_id, c.id AS computer, c.name, c.public_key, a.email
     FROM opens o
     JOIN computers c ON c.id = o.computer_id
     JOIN sessions s ON s.id = o.session_id
     JOIN accounts a ON a.id = c.account_id
     WHERE o.token_hash = ? AND c.host = ? AND c.open = 1 AND s.account_id = c.account_id AND s.expires_at > ?`,
  )
    .bind(await hash(token), host, now)
    .first();
}

// Local http://<16>.localhost is treated as cross-site from http://localhost by Chromium.
const cookieSite = (url) =>
  url.protocol === 'http:' && url.hostname.endsWith('.localhost')
    ? 'SameSite=None; Partitioned'
    : 'SameSite=Strict';

async function enter(request, env, now, host, account) {
  fromOurPage(request);
  await slowDown(request, env);
  const pass = (await body(request)).ticket;
  const openCookie = (value, seconds) =>
    `${OPEN_COOKIE}=${value}; Path=/; Secure; HttpOnly; ${cookieSite(new URL(request.url))}; Max-Age=${seconds}`;
  if (typeof pass === 'string' && pass) {
    const used = await env.DB.prepare(
      'DELETE FROM tickets WHERE hash = ? AND expires_at > ? RETURNING computer_id, session_id',
    )
      .bind(await hash(pass), now)
      .first();
    const row = used
      ? await env.DB.prepare(
          `SELECT c.id, c.name, c.public_key, a.email FROM computers c
           JOIN sessions s ON s.account_id = c.account_id
           JOIN accounts a ON a.id = c.account_id
           WHERE c.id = ? AND c.host = ? AND c.open = 1 AND s.id = ? AND s.expires_at > ?`,
        )
          .bind(used.computer_id, host, used.session_id, now)
          .first()
      : null;
    if (!row) throw new Refused(401, 'Open this computer from your account again', { account });
    const token = random(32);
    await env.DB.prepare(
      'INSERT INTO opens (id, token_hash, computer_id, session_id, created_at) VALUES (?, ?, ?, ?, ?)',
    )
      .bind(random(12), await hash(token), row.id, used.session_id, now)
      .run();
    return answer(
      200,
      { name: row.name, key: row.public_key, email: row.email, account },
      { 'Set-Cookie': openCookie(token, OPEN_SECONDS) },
    );
  }
  const row = await opened(request, env, now, host);
  if (!row) throw new Refused(401, 'Open this computer from your account', { account });
  return answer(200, { name: row.name, key: row.public_key, email: row.email, account });
}

/** This browser signs itself out of this computer's address. What the computer keeps of it, the computer forgets. */
async function leave(request, env) {
  fromOurPage(request);
  const token = cookies(request)[OPEN_COOKIE];
  if (token)
    await env.DB.prepare('DELETE FROM opens WHERE token_hash = ?')
      .bind(await hash(token))
      .run();
  return answer(
    200,
    { ok: true },
    {
      'Set-Cookie': `${OPEN_COOKIE}=; Path=/; Secure; HttpOnly; ${cookieSite(new URL(request.url))}; Max-Age=0`,
    },
  );
}

async function browserSocket(request, env, now, host) {
  const url = new URL(request.url);
  // A socket is not held to one origin by the browser, so it is checked here.
  if (request.headers.get('Origin') !== url.origin) throw new Refused(403, 'Not from this page');
  const row = await opened(request, env, now, host);
  if (!row) throw new Refused(401, 'Open this computer from your account');
  return handOn(request, env, row.computer, 'browser', row.session_id);
}

async function place(request, env, now, host, rest) {
  const url = new URL(request.url);
  const { pathname } = url;
  const m = request.method;
  const account = `${url.protocol}//${rest}/app`;
  // An address of the app that somebody kept or was sent. The app is shown inside this place's one page, which
  // reads where to go from the part after the #. Nothing of the app is ever served from here.
  const loads = request.headers.get('Sec-Fetch-Dest');
  const appPage =
    m === 'GET' && !pathname.startsWith('//') && !/^\/(__pb|api)(\/|$)/.test(pathname);
  // An app frame that reached the site missed its service worker. Only this reply tells the
  // opening page that the computer never saw the GET. Keep the requested address out of it.
  if (appPage && loads === 'iframe')
    return new Response(
      '<!doctype html><html lang="en" data-pb-missed><meta name="viewport" content="width=device-width, initial-scale=1"><title>ProjectBot</title><p>Reload this tab to open ProjectBot again.</p></html>',
      {
        status: 404,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy': `default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self' ${url.protocol}//${rest}`,
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer',
          'X-Content-Type-Options': 'nosniff',
        },
      },
    );
  if (appPage && (loads === null || loads === 'document'))
    return new Response(null, {
      status: 302,
      headers: {
        Location:
          pathname === '/' && !url.search ? '/__pb/open' : `/__pb/open#${pathname}${url.search}`,
        'Cache-Control': 'no-store',
      },
    });
  // Top-level browser visits to a computer's own address belong under projectbot.me/app, which frames this page
  // and keeps the browser's address bar clean. The redirect leaves out # so the browser keeps any #/path fragment.
  if (pathname === '/__pb/open' && m === 'GET' && loads === 'document')
    return new Response(null, {
      status: 302,
      headers: {
        Location: `${account}?open=${host}`,
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
      },
    });
  const file = Object.hasOwn(FILES, pathname) ? FILES[pathname] : null;
  if (file && m === 'GET') {
    const page = await env.ASSETS.fetch(
      new Request(new URL(file, url), { headers: request.headers }),
    );
    const headers = new Headers(page.headers);
    headers.set('X-Content-Type-Options', 'nosniff');
    if (pathname === '/__pb/open') {
      headers.set('Content-Security-Policy', shellPolicy(url, rest));
      headers.set('Cache-Control', 'no-store');
      headers.set('Referrer-Policy', 'no-referrer');
    }
    if (pathname === '/__pb/sw.js') {
      // It stands in front of every address of this place, and is asked for again each time.
      headers.set('Service-Worker-Allowed', '/');
      headers.set('Cache-Control', 'no-cache');
    }
    return new Response(page.body, { status: page.status, headers });
  }
  if (!env.DB) throw new Refused(503, 'Accounts are not set up on this site yet');
  if (pathname === '/__pb/enter' && m === 'POST') return enter(request, env, now, host, account);
  if (pathname === '/__pb/leave' && m === 'POST') return leave(request, env);
  if (pathname === '/__pb/socket' && m === 'GET') return browserSocket(request, env, now, host);
  throw new Refused(404, 'There is nothing at this address');
}

/** Answers what belongs to opening a computer, or nothing for every other address. */
export async function relay(request, env, now = Date.now()) {
  const url = new URL(request.url);
  const { pathname } = url;
  const m = request.method;
  const at = HOST.exec(url.hostname);
  try {
    // A computer's own address shows nothing of the site itself, and the site nothing of a computer's page.
    if (at) return await place(request, env, now, at[1], url.host.slice(at[1].length + 1));
    // One name for the account, as everywhere else.
    if (url.hostname.startsWith('www.')) return null;
    if (
      Object.values(FILES).some(
        (file) => !SHARED.has(file) && (pathname === file || pathname === `${file}.html`),
      )
    )
      throw new Refused(404, 'There is nothing at this address');
    if (pathname === '/api/computer/relay' && m === 'GET') {
      if (!env.DB) throw new Refused(503, 'Accounts are not set up on this site yet');
      return await computerSocket(request, env);
    }
    const called = HOOK_AT.exec(pathname);
    if (called) {
      if (!env.DB) throw new Refused(503, 'Accounts are not set up on this site yet');
      return await hook(request, env, called[1], called[2]);
    }
    const one = /^\/api\/computers\/([A-Za-z0-9_-]{1,40})\/open$/.exec(pathname);
    if (one && m === 'POST') {
      if (!env.DB) throw new Refused(503, 'Accounts are not set up on this site yet');
      return await ticket(request, env, now, one[1]);
    }
    return null;
  } catch (e) {
    if (e instanceof Refused) return answer(e.status, { error: e.message, ...e.more });
    console.error('[relay]', e instanceof Error ? e.message : e);
    return answer(500, { error: 'Something went wrong on our side' });
  }
}
