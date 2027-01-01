// The account of projectbot.me (docs/WEB-APP.md): who signed in, and which computers are theirs.
// It keeps an email address, sign-ins and the names of computers. Nothing a computer does passes here.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
export const SESSION_MS = 30 * DAY;
export const CODE_MS = 15 * MINUTE;
export const LINK_MS = 10 * MINUTE;
/** A computer says it is there every two minutes. Two missed ones and it shows as off. */
export const ONLINE_MS = 5 * MINUTE;
const CODE_TRIES = 5;
const CODES_AN_HOUR = 5;
/** A sign-in opens computers, so guessing has to stay hopeless over months: 8 digits, 100 tries a day at most. */
const CODES_A_DAY = 20;
const CODE_DIGITS = 8;
const WRONG_LINKS_AN_HOUR = 10;
const MOST_COMPUTERS = 20;
const MOST_BODY = 4096;
const COOKIE = '__Host-pb';
const GOOGLE_COOKIE = '__Host-pb-g';
const GOOGLE_PAGE = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';
/** No letters or digits that look like another one when read aloud or typed. */
const LETTERS = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';

export class Refused extends Error {
  constructor(status, message, more = {}) {
    super(message);
    this.status = status;
    this.more = more;
  }
}

export const answer = (status, body, headers) => {
  const all = new Headers(headers);
  all.set('Content-Type', 'application/json');
  all.set('Cache-Control', 'no-store');
  all.set('X-Content-Type-Options', 'nosniff');
  return new Response(JSON.stringify(body), { status, headers: all });
};

const b64url = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
export const random = (bytes) => b64url(crypto.getRandomValues(new Uint8Array(bytes)));
export const hash = async (text) =>
  b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
/** The same time whatever the two are. */
export function same(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
function digits(count) {
  // Whole steps of 10 only, so every digit is as likely as another.
  let out = '';
  while (out.length < count) {
    const [byte] = crypto.getRandomValues(new Uint8Array(1));
    if (byte < 250) out += String(byte % 10);
  }
  return out;
}
export function letters(count, from = LETTERS) {
  let out = '';
  while (out.length < count) {
    const [byte] = crypto.getRandomValues(new Uint8Array(1));
    if (byte < 256 - (256 % from.length)) out += from[byte % from.length];
  }
  return out;
}

export function emailOf(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return email.length <= 254 && /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/.test(email)
    ? email
    : null;
}
/** A code as it was typed: small letters, spaces and the dash do not matter. */
export const linkCode = (value) =>
  typeof value === 'string' ? value.toUpperCase().replace(/[^A-Z0-9]/g, '') : '';
/** Which browser on what, in words, for the list of sign-ins. Never the whole line. */
export function agentOf(line) {
  const ua = line ?? '';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Firefox\//.test(ua)
      ? 'Firefox'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Safari\//.test(ua)
          ? 'Safari'
          : 'A browser';
  const on = /iPhone|iPad/.test(ua)
    ? 'iPhone or iPad'
    : /Android/.test(ua)
      ? 'Android'
      : /Windows/.test(ua)
        ? 'Windows'
        : /Mac OS X/.test(ua)
          ? 'Mac'
          : /Linux/.test(ua)
            ? 'Linux'
            : null;
  return on ? `${browser} on ${on}` : browser;
}
/** Words for a list: no characters that are not letters, digits or signs, and not too many. */
const word = (value, most) => {
  const text =
    typeof value === 'string'
      ? [...value]
          .filter((c) => c.charCodeAt(0) >= 32 && c.charCodeAt(0) !== 127)
          .join('')
          .trim()
      : '';
  return text && text.length <= most ? text : null;
};

/** Who may sign in while the site is not open to everybody. Unset: everybody. */
function allowed(env, email) {
  const list = (env.ALLOWED ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return !list.length || list.includes(email);
}
/** The local copy of the site shows the code on the page. A site that can send mail never does, whatever is set. */
const showsCodes = (env) => env.SHOW_CODES === 'yes' && !env.EMAIL;
/**
 * What is kept of an email code. Eight digits are few, so a plain hash could be worked out by whoever reads the
 * database. It takes a secret of the host along, which is not in there.
 */
const codeHash = (env, id, code) => hash(`${id}:${code}:${env.GOOGLE_WEB_CLIENT_SECRET ?? ''}`);
const ways = (env) => ({
  email: !!env.DB && ((!!env.EMAIL && !!env.MAIL_FROM) || showsCodes(env)),
  google: !!env.DB && !!env.GOOGLE_WEB_CLIENT_ID && !!env.GOOGLE_WEB_CLIENT_SECRET,
});

export function cookies(request) {
  const out = {};
  for (const part of (request.headers.get('Cookie') ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0) out[part.slice(0, at).trim()] = part.slice(at + 1).trim();
  }
  return out;
}
const setCookie = (name, value, seconds) =>
  `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${seconds}`;

export async function body(request) {
  if (!(request.headers.get('Content-Type') ?? '').startsWith('application/json'))
    throw new Refused(415, 'Send JSON');
  const text = await request.text();
  if (text.length > MOST_BODY) throw new Refused(413, 'That is too long');
  try {
    const value = JSON.parse(text || '{}');
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {
    // Said below.
  }
  throw new Refused(400, 'Send JSON');
}

export async function slowDown(request, env) {
  if (!env.LIMIT) return;
  const key = `account:${request.headers.get('CF-Connecting-IP') ?? 'unknown'}`;
  if (!(await env.LIMIT.limit({ key })).success)
    throw new Refused(429, 'Too many tries. Wait a minute.');
}

/** Counts one more for this hour (or `span`), and says whether that is still within the most allowed. */
async function count(db, key, most, now, span = HOUR) {
  const row = await db
    .prepare(
      `INSERT INTO tries (key, count, since) VALUES (?1, 1, ?2)
       ON CONFLICT (key) DO UPDATE SET
         count = CASE WHEN since < ?3 THEN 1 ELSE count + 1 END,
         since = CASE WHEN since < ?3 THEN ?2 ELSE since END
       RETURNING count`,
    )
    .bind(key, now, now - span)
    .first();
  return row.count <= most;
}

/** A write from a page has to come from our own page, in the way only a script of ours sends it. */
export function fromOurPage(request) {
  const { origin } = new URL(request.url);
  if (request.headers.get('Origin') !== origin || request.headers.get('X-ProjectBot') !== '1')
    throw new Refused(403, 'This has to come from projectbot.me itself');
}
/** A computer asks from its own program. A web page has no business on these addresses. */
export function fromAProgram(request) {
  if (request.headers.get('Origin')) throw new Refused(403, 'Not from a web page');
}

async function signedIn(request, env, now) {
  const token = cookies(request)[COOKIE];
  if (!token) return null;
  const row = await env.DB.prepare(
    `SELECT s.id, s.account_id, s.seen_at, a.email FROM sessions s JOIN accounts a ON a.id = s.account_id
     WHERE s.token_hash = ? AND s.expires_at > ?`,
  )
    .bind(await hash(token), now)
    .first();
  if (!row) return null;
  // The sign-in lasts 30 days from its last use. One write an hour is enough to know that.
  if (now - row.seen_at > HOUR)
    await env.DB.prepare('UPDATE sessions SET seen_at = ?, expires_at = ? WHERE id = ?')
      .bind(now, now + SESSION_MS, row.id)
      .run();
  return { id: row.id, account: row.account_id, email: row.email };
}
export async function needSignIn(request, env, now) {
  const who = await signedIn(request, env, now);
  if (!who) throw new Refused(401, 'Sign in first', { ways: ways(env) });
  return who;
}

/** The account of this address, made at its first sign-in, and a new sign-in for this browser. */
async function startSession(request, env, email, now) {
  let account = await env.DB.prepare('SELECT id FROM accounts WHERE email = ?').bind(email).first();
  if (!account) {
    account = { id: random(12) };
    await env.DB.prepare('INSERT INTO accounts (id, email, created_at) VALUES (?, ?, ?)')
      .bind(account.id, email, now)
      .run();
  }
  const token = random(32);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now),
    env.DB.prepare(
      `INSERT INTO sessions (id, token_hash, account_id, agent, created_at, seen_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      random(9),
      await hash(token),
      account.id,
      agentOf(request.headers.get('User-Agent')),
      now,
      now,
      now + SESSION_MS,
    ),
  ]);
  return setCookie(COOKIE, token, SESSION_MS / 1000);
}

// ---- Sign-in with a code by email

function mail(code) {
  const text = [
    `Your code for ProjectBot is ${code}`,
    '',
    'It works for 15 minutes, once. Nobody from ProjectBot will ever ask you for it.',
    'If you did not ask for a code, you need not do anything.',
  ].join('\n');
  const html = `<p>Your code for ProjectBot is</p><p style="font-size:28px;letter-spacing:4px"><strong>${code}</strong></p><p>It works for 15 minutes, once. Nobody from ProjectBot will ever ask you for it.</p><p>If you did not ask for a code, you need not do anything.</p>`;
  return { subject: `${code} is your code for ProjectBot`, text, html };
}

async function emailStart(request, env, now) {
  fromOurPage(request);
  await slowDown(request, env);
  const email = emailOf((await body(request)).email);
  if (!email) throw new Refused(400, 'Check the email address');
  const show = showsCodes(env);
  if (!show && !(env.EMAIL && env.MAIL_FROM))
    throw new Refused(503, 'Sign-in by email is not set up yet');
  const id = random(18);
  // The same answer for an address that may not sign in, so nobody learns here who may.
  if (!allowed(env, email)) return answer(200, { challenge: id });
  const last = await env.DB.prepare(
    'SELECT created_at FROM email_codes WHERE email = ? ORDER BY created_at DESC LIMIT 1',
  )
    .bind(email)
    .first();
  if (last && now - last.created_at < MINUTE)
    throw new Refused(429, 'A code was sent a moment ago. Wait a minute for another.');
  if (!(await count(env.DB, `mail:${email}`, CODES_AN_HOUR, now)))
    throw new Refused(429, 'Too many codes for this address. Try again in an hour.');
  if (!(await count(env.DB, `mail-day:${email}`, CODES_A_DAY, now, DAY)))
    throw new Refused(429, 'Too many codes for this address today. Try again tomorrow.');
  const code = digits(CODE_DIGITS);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM email_codes WHERE expires_at < ?').bind(now - DAY),
    // The counters name addresses too, also of people who never signed in.
    env.DB.prepare('DELETE FROM tries WHERE since < ?').bind(now - DAY),
    env.DB.prepare(
      'INSERT INTO email_codes (id, email, code_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)',
    ).bind(id, email, await codeHash(env, id, code), now, now + CODE_MS),
  ]);
  if (show) return answer(200, { challenge: id, code });
  try {
    await env.EMAIL.send({ to: email, from: env.MAIL_FROM, ...mail(code) });
  } catch {
    await env.DB.prepare('DELETE FROM email_codes WHERE id = ?').bind(id).run();
    throw new Refused(502, 'The code could not be sent to this address');
  }
  return answer(200, { challenge: id });
}

async function emailVerify(request, env, now) {
  fromOurPage(request);
  await slowDown(request, env);
  const { challenge, code: typed } = await body(request);
  const code = typeof typed === 'string' ? typed.replace(/\s/g, '') : '';
  if (typeof challenge !== 'string' || !/^\d+$/.test(code) || code.length !== CODE_DIGITS)
    throw new Refused(400, 'The code has eight digits');
  // Counted before it is compared, so guesses at the same moment cannot have more than five tries together.
  const row = await env.DB.prepare(
    `UPDATE email_codes SET tries = tries + 1
     WHERE id = ? AND used_at IS NULL AND expires_at > ? AND tries < ?
     RETURNING email, code_hash`,
  )
    .bind(challenge, now, CODE_TRIES)
    .first();
  if (!row) throw new Refused(410, 'This code no longer works. Ask for a new one.');
  if (!same(row.code_hash, await codeHash(env, challenge, code)))
    throw new Refused(400, 'That is not the code');
  const used = await env.DB.prepare(
    'UPDATE email_codes SET used_at = ? WHERE id = ? AND used_at IS NULL RETURNING id',
  )
    .bind(now, challenge)
    .first();
  if (!used) throw new Refused(410, 'This code no longer works. Ask for a new one.');
  const cookie = await startSession(request, env, row.email, now);
  return answer(200, { email: row.email }, { 'Set-Cookie': cookie });
}

// ---- Sign-in with Google

const back = (origin, problem, cookieLines = []) => {
  const headers = new Headers({
    Location: `${origin}/app${problem ? `?problem=${problem}` : ''}`,
    'Cache-Control': 'no-store',
  });
  for (const line of cookieLines) headers.append('Set-Cookie', line);
  return new Response(null, { status: 302, headers });
};

async function googleStart(request, env) {
  const { origin } = new URL(request.url);
  if (!ways(env).google) return back(origin, 'google');
  const [state, verifier, nonce] = [random(18), random(32), random(18)];
  const page = new URL(GOOGLE_PAGE);
  page.search = new URLSearchParams({
    client_id: env.GOOGLE_WEB_CLIENT_ID,
    redirect_uri: `${origin}/auth/google/back`,
    response_type: 'code',
    scope: 'openid email',
    state,
    nonce,
    code_challenge: await hash(verifier),
    code_challenge_method: 'S256',
    prompt: 'select_account',
  }).toString();
  return new Response(null, {
    status: 302,
    headers: {
      Location: page.toString(),
      'Cache-Control': 'no-store',
      'Set-Cookie': setCookie(GOOGLE_COOKIE, `${state}.${verifier}.${nonce}`, 600),
    },
  });
}

/** What Google says about who signed in. It came straight from Google for our code, so it is not checked again by key. */
function readIdToken(token) {
  try {
    const part = String(token).split('.')[1];
    const text = atob(part.replace(/-/g, '+').replace(/_/g, '/'));
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(text, (c) => c.charCodeAt(0))));
  } catch {
    return null;
  }
}

/**
 * Google knows who has an address only when it runs the mailbox: Gmail, and companies that use Google (`hd`). For
 * any other it checked once, maybe years ago, and the mailbox may be somebody else's by now.
 */
const googleRuns = (said, email) =>
  email.endsWith('@gmail.com') || (typeof said.hd === 'string' && said.hd !== '');

async function googleBack(request, env, send, now) {
  const url = new URL(request.url);
  const forget = setCookie(GOOGLE_COOKIE, '', 0);
  const [state, verifier, nonce] = (cookies(request)[GOOGLE_COOKIE] ?? '').split('.');
  const code = url.searchParams.get('code');
  if (!ways(env).google || !state || !verifier || !nonce || !code)
    return back(url.origin, 'google', [forget]);
  if (!same(state, url.searchParams.get('state') ?? ''))
    return back(url.origin, 'google', [forget]);
  let said;
  try {
    const res = await send(GOOGLE_TOKEN, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        code_verifier: verifier,
        client_id: env.GOOGLE_WEB_CLIENT_ID,
        client_secret: env.GOOGLE_WEB_CLIENT_SECRET,
        redirect_uri: `${url.origin}/auth/google/back`,
      }).toString(),
      redirect: 'manual',
    });
    if (res.status !== 200) return back(url.origin, 'google', [forget]);
    said = readIdToken((await res.json()).id_token);
  } catch {
    return back(url.origin, 'google', [forget]);
  }
  const email = emailOf(said?.email);
  const good =
    said &&
    ['https://accounts.google.com', 'accounts.google.com'].includes(said.iss) &&
    said.aud === env.GOOGLE_WEB_CLIENT_ID &&
    typeof said.exp === 'number' &&
    said.exp * 1000 > now &&
    typeof said.nonce === 'string' &&
    same(said.nonce, nonce) &&
    said.email_verified === true &&
    email;
  if (!good) return back(url.origin, 'google', [forget]);
  if (!googleRuns(said, email)) return back(url.origin, 'mailbox', [forget]);
  if (!allowed(env, email)) return back(url.origin, 'closed', [forget]);
  return back(url.origin, null, [forget, await startSession(request, env, email, now)]);
}

// ---- What a signed-in browser sees and changes

async function me(request, env, now) {
  const who = await needSignIn(request, env, now);
  const computers = await env.DB.prepare(
    'SELECT id, name, platform, version, seen_at, open, host FROM computers WHERE account_id = ? ORDER BY name, created_at',
  )
    .bind(who.account)
    .all();
  const sessions = await env.DB.prepare(
    'SELECT id, agent, seen_at FROM sessions WHERE account_id = ? AND expires_at > ? ORDER BY seen_at DESC',
  )
    .bind(who.account, now)
    .all();
  return answer(200, {
    email: who.email,
    computers: computers.results.map((c) => ({
      id: c.id,
      name: c.name,
      platform: c.platform,
      version: c.version,
      seenAt: c.seen_at,
      online: now - c.seen_at < ONLINE_MS,
      // It said so itself, and only while it is there.
      opens: !!c.open && !!env.RELAY && now - c.seen_at < ONLINE_MS,
      host: c.host ?? null,
    })),
    sessions: sessions.results.map((s) => ({
      id: s.id,
      agent: s.agent,
      seenAt: s.seen_at,
      current: s.id === who.id,
    })),
  });
}

async function signOut(request, env, now) {
  fromOurPage(request);
  const who = await signedIn(request, env, now);
  if (who) {
    await env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(who.id).run();
    await shut(env, { session: who.id });
  }
  return answer(200, { ok: true }, { 'Set-Cookie': setCookie(COOKIE, '', 0) });
}

async function endSession(request, env, now, id) {
  fromOurPage(request);
  const who = await needSignIn(request, env, now);
  const gone = await env.DB.prepare(
    'DELETE FROM sessions WHERE id = ? AND account_id = ? RETURNING id',
  )
    .bind(id, who.account)
    .first();
  if (gone) await shut(env, { session: id });
  return answer(200, { ok: true });
}

async function renameComputer(request, env, now, id) {
  fromOurPage(request);
  const who = await needSignIn(request, env, now);
  const name = word((await body(request)).name, 60);
  if (!name) throw new Refused(400, 'A name has 1 to 60 letters');
  const row = await env.DB.prepare(
    'UPDATE computers SET name = ? WHERE id = ? AND account_id = ? RETURNING id',
  )
    .bind(name, id, who.account)
    .first();
  if (!row) throw new Refused(404, 'That computer is not in your account');
  return answer(200, { ok: true });
}

async function removeComputer(request, env, now, id) {
  fromOurPage(request);
  const who = await needSignIn(request, env, now);
  const gone = await env.DB.prepare(
    'DELETE FROM computers WHERE id = ? AND account_id = ? RETURNING id',
  )
    .bind(id, who.account)
    .first();
  if (gone) await shut(env, { computers: [id] });
  return answer(200, { ok: true });
}

async function removeAccount(request, env, now) {
  fromOurPage(request);
  const who = await needSignIn(request, env, now);
  const mine = await env.DB.prepare('SELECT id FROM computers WHERE account_id = ?')
    .bind(who.account)
    .all();
  await shut(env, { computers: mine.results.map((c) => c.id) });
  await env.DB.batch([
    env.DB.prepare('DELETE FROM computers WHERE account_id = ?').bind(who.account),
    env.DB.prepare('DELETE FROM links WHERE account_id = ?').bind(who.account),
    env.DB.prepare('DELETE FROM sessions WHERE account_id = ?').bind(who.account),
    env.DB.prepare('DELETE FROM email_codes WHERE email = ?').bind(who.email),
    env.DB.prepare('DELETE FROM tries WHERE key IN (?, ?, ?)').bind(
      `mail:${who.email}`,
      `mail-day:${who.email}`,
      `link:${who.account}`,
    ),
    env.DB.prepare('DELETE FROM accounts WHERE id = ?').bind(who.account),
  ]);
  return answer(200, { ok: true }, { 'Set-Cookie': setCookie(COOKIE, '', 0) });
}

/**
 * What was opened from this site (relay.mjs) ends with the sign-in it came from, or with the computer. For a
 * computer that left the account, its own connection is closed too.
 */
async function shut(env, { session = null, computers = null }) {
  const ids =
    computers ??
    (
      await env.DB.prepare('SELECT DISTINCT computer_id AS id FROM opens WHERE session_id = ?')
        .bind(session)
        .all()
    ).results.map((row) => row.id);
  if (session)
    await env.DB.batch([
      env.DB.prepare('DELETE FROM opens WHERE session_id = ?').bind(session),
      env.DB.prepare('DELETE FROM tickets WHERE session_id = ?').bind(session),
    ]);
  for (const id of computers ?? [])
    await env.DB.batch([
      env.DB.prepare('DELETE FROM opens WHERE computer_id = ?').bind(id),
      env.DB.prepare('DELETE FROM tickets WHERE computer_id = ?').bind(id),
    ]);
  if (!env.RELAY) return;
  for (const id of ids)
    await env.RELAY.get(env.RELAY.idFromName(id))
      .fetch('https://relay/', {
        headers: { 'X-Relay-Role': 'drop', 'X-Relay-Session': session ?? '' },
      })
      .catch(() => {});
}

// ---- Adding a computer through the account: high-entropy connect token, one confirmation on the site

const CONNECT_TOKEN_RE = /^[A-Za-z0-9_-]{24,64}$/;

async function linkStart(request, env, now) {
  fromAProgram(request);
  await slowDown(request, env);
  const asked = await body(request);
  const name = word(asked.name, 60);
  const platform = word(asked.platform, 20);
  const version = word(asked.version, 40);
  const publicKey = word(asked.publicKey, 200);
  if (!name || !platform || !version || !publicKey || !/^[A-Za-z0-9_-]{80,}$/.test(publicKey))
    throw new Refused(400, 'This ProjectBot is too old or too new for this site');
  const token = random(24);
  const poll = random(32);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM links WHERE expires_at <= ?').bind(now),
    env.DB.prepare(
      `INSERT INTO links (code_hash, poll_hash, name, platform, version, public_key, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      await hash(`connect:${token}`),
      await hash(poll),
      name,
      platform,
      version,
      publicKey,
      now,
      now + LINK_MS,
    ),
  ]);
  return answer(200, {
    token,
    poll,
    expiresAt: now + LINK_MS,
    page: `${new URL(request.url).origin}/app`,
  });
}

/** The computer behind a sign-in request, for somebody signed in. Wrong requests are counted. */
async function linkOf(request, env, now, who) {
  const { token } = await body(request);
  const valid = typeof token === 'string' && CONNECT_TOKEN_RE.test(token);
  const row = valid
    ? await env.DB.prepare(
        'SELECT code_hash, name, platform, account_id FROM links WHERE code_hash = ? AND expires_at > ?',
      )
        .bind(await hash(`connect:${token}`), now)
        .first()
    : null;
  if (row && (!row.account_id || row.account_id === who.account)) return row;
  if (!(await count(env.DB, `link:${who.account}`, WRONG_LINKS_AN_HOUR, now)))
    throw new Refused(429, 'Too many tries. Try again in an hour.');
  throw new Refused(
    404,
    'This sign-in link has expired or is no longer valid. Start again from ProjectBot on that computer.',
  );
}

async function linkLook(request, env, now) {
  fromOurPage(request);
  const who = await needSignIn(request, env, now);
  const row = await linkOf(request, env, now, who);
  return answer(200, { name: row.name, platform: row.platform });
}

async function linkApprove(request, env, now) {
  fromOurPage(request);
  const who = await needSignIn(request, env, now);
  const row = await linkOf(request, env, now, who);
  await env.DB.prepare(
    'UPDATE links SET account_id = ?, expires_at = ? WHERE code_hash = ? AND (account_id IS NULL OR account_id = ?)',
  )
    .bind(who.account, now + LINK_MS, row.code_hash, who.account)
    .run();
  return answer(200, { name: row.name });
}

async function linkAsked(request, env, now) {
  fromAProgram(request);
  const { poll } = await body(request);
  const row =
    typeof poll === 'string'
      ? await env.DB.prepare(
          `SELECT l.code_hash, l.name, l.platform, l.version, l.public_key, l.account_id, a.email
           FROM links l LEFT JOIN accounts a ON a.id = l.account_id
           WHERE l.poll_hash = ? AND l.expires_at > ?`,
        )
          .bind(await hash(poll), now)
          .first()
      : null;
  if (!row) throw new Refused(410, 'This sign-in request has expired. Start again.');
  return row;
}

async function linkPoll(request, env, now) {
  const row = await linkAsked(request, env, now);
  return answer(
    200,
    row.account_id ? { state: 'approved', email: row.email } : { state: 'waiting' },
  );
}

/** Completes adding the computer once approved on the account page, and gives it what it proves itself with. */
async function linkFinish(request, env, now) {
  const row = await linkAsked(request, env, now);
  if (!row.account_id) throw new Refused(409, 'Finish signing in on the site first.');
  const have = await env.DB.prepare('SELECT COUNT(*) AS n FROM computers WHERE account_id = ?')
    .bind(row.account_id)
    .first();
  if (have.n >= MOST_COMPUTERS)
    throw new Refused(409, `An account holds ${MOST_COMPUTERS} computers at most`);
  const id = random(12);
  const secret = random(32);
  const taken = await env.DB.prepare('DELETE FROM links WHERE code_hash = ? RETURNING code_hash')
    .bind(row.code_hash)
    .first();
  if (!taken) throw new Refused(410, 'This sign-in request has expired. Start again.');
  await env.DB.prepare(
    `INSERT INTO computers (id, account_id, name, platform, version, key_hash, public_key, created_at, seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      row.account_id,
      row.name,
      row.platform,
      row.version,
      await hash(secret),
      row.public_key,
      now,
      now,
    )
    .run();
  return answer(200, { key: `${id}.${secret}`, email: row.email, name: row.name });
}

// ---- A linked computer

export async function computer(request, env, key) {
  fromAProgram(request);
  const [id, secret] = (
    key ??
    /^Bearer (.+)$/.exec(request.headers.get('Authorization') ?? '')?.[1] ??
    ''
  ).split('.');
  const row =
    id && secret
      ? await env.DB.prepare(
          `SELECT c.id, c.name, c.key_hash, a.email FROM computers c JOIN accounts a ON a.id = c.account_id
           WHERE c.id = ?`,
        )
          .bind(id)
          .first()
      : null;
  // Removed on the site, or never there: the computer forgets its link when it hears this.
  if (!row || !same(row.key_hash, await hash(secret)))
    throw new Refused(401, 'This computer is not linked', { linked: false });
  return row;
}

async function ping(request, env, now) {
  const row = await computer(request, env);
  const said = await body(request);
  const version = word(said.version, 40);
  await env.DB.prepare(
    'UPDATE computers SET seen_at = ?, version = COALESCE(?, version), open = ? WHERE id = ?',
  )
    .bind(now, version, said.open === true ? 1 : 0, row.id)
    .run();
  // hooks: this site passes webhooks on, so the computer may offer that.
  return answer(200, { email: row.email, name: row.name, hooks: !!env.RELAY });
}

/** The owner, at the computer, shuts out a browser that opened it: its sign-in here ends. */
async function endFromComputer(request, env) {
  const row = await computer(request, env);
  const { session } = await body(request);
  if (typeof session !== 'string') throw new Refused(400, 'Say which sign-in');
  const gone = await env.DB.prepare(
    `DELETE FROM sessions WHERE id = ? AND account_id = (SELECT account_id FROM computers WHERE id = ?)
     RETURNING id`,
  )
    .bind(session, row.id)
    .first();
  if (gone) await shut(env, { session });
  return answer(200, { ok: true });
}

async function unlink(request, env) {
  const row = await computer(request, env);
  await env.DB.prepare('DELETE FROM computers WHERE id = ?').bind(row.id).run();
  await shut(env, { computers: [row.id] });
  return answer(200, { ok: true });
}

/** The one page with a script. It may run its own file, ask this site, and frame our computer addresses. */
const appPolicy = (url) =>
  `default-src 'none'; style-src 'self'; img-src 'self'; script-src 'self'; connect-src 'self'; frame-src ${url.protocol}//*.${url.host}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;

/** The page of the account. /link redirects to /app for older links. */
async function appPage(request, env) {
  const page = await env.ASSETS.fetch(new Request(new URL('/app', request.url), request));
  const headers = new Headers(page.headers);
  headers.set('Content-Security-Policy', appPolicy(new URL(request.url)));
  // Who is signed in must never come from a copy somebody else was given.
  headers.set('Cache-Control', 'no-store');
  return new Response(page.body, { status: page.status, headers });
}

/** Answers what belongs to the account, or nothing for every other address. */
export async function account(request, env, send = fetch, now = Date.now()) {
  const { pathname } = new URL(request.url);
  const m = request.method;
  if ((pathname === '/app' || pathname.startsWith('/app/') || pathname === '/link') && m === 'GET')
    return appPage(request, env);
  if (!pathname.startsWith('/api/') && !pathname.startsWith('/auth/')) return null;
  try {
    if (pathname === '/api/ways' && m === 'GET') return answer(200, ways(env));
    if (!env.DB) throw new Refused(503, 'Accounts are not set up on this site yet');
    if (pathname === '/auth/google' && m === 'GET') return await googleStart(request, env);
    if (pathname === '/auth/google/back' && m === 'GET')
      return await googleBack(request, env, send, now);
    if (pathname === '/api/me' && m === 'GET') return await me(request, env, now);
    if (pathname === '/api/me' && m === 'DELETE') return await removeAccount(request, env, now);
    if (pathname === '/api/sign-in/email' && m === 'POST')
      return await emailStart(request, env, now);
    if (pathname === '/api/sign-in/email/verify' && m === 'POST')
      return await emailVerify(request, env, now);
    if (pathname === '/api/sign-out' && m === 'POST') return await signOut(request, env, now);
    if (pathname === '/api/link/start' && m === 'POST') return await linkStart(request, env, now);
    if (pathname === '/api/link/poll' && m === 'POST') return await linkPoll(request, env, now);
    if (pathname === '/api/link/finish' && m === 'POST') return await linkFinish(request, env, now);
    if (pathname === '/api/link/look' && m === 'POST') return await linkLook(request, env, now);
    if (pathname === '/api/link/approve' && m === 'POST')
      return await linkApprove(request, env, now);
    if (pathname === '/api/computer/ping' && m === 'POST') return await ping(request, env, now);
    if (pathname === '/api/computer/sign-out' && m === 'POST')
      return await endFromComputer(request, env);
    if (pathname === '/api/computer' && m === 'DELETE') return await unlink(request, env);
    const one = /^\/api\/(computers|sessions)\/([A-Za-z0-9_-]{1,40})$/.exec(pathname);
    if (one?.[1] === 'computers' && m === 'POST')
      return await renameComputer(request, env, now, one[2]);
    if (one?.[1] === 'computers' && m === 'DELETE')
      return await removeComputer(request, env, now, one[2]);
    if (one?.[1] === 'sessions' && m === 'DELETE')
      return await endSession(request, env, now, one[2]);
    throw new Refused(404, 'There is nothing at this address');
  } catch (e) {
    if (e instanceof Refused) return answer(e.status, { error: e.message, ...e.more });
    console.error('[account]', e instanceof Error ? e.message : e);
    return answer(500, { error: 'Something went wrong on our side' });
  }
}
