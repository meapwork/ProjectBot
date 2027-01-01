import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { LocalD1 } from '../deploy/site/localD1.mjs';
import { handle } from '../deploy/site/worker.mjs';

// The account of projectbot.me (docs/WEB-APP.md), run here on a stand-in database. Nothing leaves this computer.

const ORIGIN = 'https://projectbot.me';
const START = Date.parse('2026-12-27T10:00:00Z');
const MINUTE = 60_000;
const KEY = 'k'.repeat(87);

interface Mail {
  to: string;
  from: string;
  subject: string;
  text: string;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Said = Record<string, any>;

function site(more: Record<string, unknown> = {}) {
  const mails: Mail[] = [];
  const asked: { url: string; form: Record<string, string>; redirect?: string }[] = [];
  let google: () => Response = () => Response.json({});
  const env = {
    DB: new LocalD1(),
    ASSETS: { fetch: async (r: Request) => new Response(`page ${new URL(r.url).pathname}`) },
    EMAIL: { send: async (m: Mail) => void mails.push(m) },
    MAIL_FROM: 'sign-in@projectbot.me',
    GOOGLE_WEB_CLIENT_ID: 'web.apps.example',
    GOOGLE_WEB_CLIENT_SECRET: 'made-up',
    ...more,
  };
  let now = START;
  async function call(
    method: string,
    path: string,
    o: { body?: unknown; cookie?: string; headers?: Record<string, string>; page?: boolean } = {},
  ) {
    const page = o.page ?? true;
    const res: Response = await handle(
      new Request(ORIGIN + path, {
        method,
        redirect: 'manual',
        headers: {
          ...(method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
          ...(page && method !== 'GET' ? { Origin: ORIGIN, 'X-ProjectBot': '1' } : {}),
          ...(o.cookie ? { Cookie: o.cookie } : {}),
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/140.0 Safari/537.36',
          ...o.headers,
        },
        body: method === 'GET' ? undefined : JSON.stringify(o.body ?? {}),
      }),
      env,
      async (url: string, init: { body: string; redirect?: string }) => {
        asked.push({
          url,
          form: Object.fromEntries(new URLSearchParams(init.body)),
          redirect: init.redirect,
        });
        return google();
      },
      now,
    );
    const said: Said = await res
      .clone()
      .json()
      .catch(() => ({}));
    const set = res.headers.getSetCookie().map((line) => line.split(';')[0]!);
    return { status: res.status, said, set, res };
  }
  /** Signs an address in with a code from its mail, and gives the cookie. */
  async function signIn(email: string) {
    const { said } = await call('POST', '/api/sign-in/email', { body: { email } });
    const code = /is (\d{8})/.exec(mails.at(-1)!.text)![1];
    const done = await call('POST', '/api/sign-in/email/verify', {
      body: { challenge: said.challenge, code },
    });
    expect(done.status).toBe(200);
    return done.set[0]!;
  }
  const program = (method: string, path: string, body?: unknown, key?: string) =>
    call(method, path, {
      body,
      page: false,
      headers: key ? { Authorization: `Bearer ${key}` } : {},
    });
  const newLink = (name = 'Desk') =>
    program('POST', '/api/link/start', {
      name,
      platform: 'Windows',
      version: '0.1.0',
      publicKey: KEY,
    });
  return {
    env,
    mails,
    asked,
    call,
    signIn,
    program,
    newLink,
    later: (ms: number) => (now += ms),
    google: (answer: () => Response) => (google = answer),
  };
}

describe('signing in with a code by email', () => {
  it('sends a code, signs in with it once and makes the account at the first sign-in', async () => {
    const s = site();
    const { status, said } = await s.call('POST', '/api/sign-in/email', {
      body: { email: ' Owner@Example.com ' },
    });
    expect([status, Object.keys(said)]).toEqual([200, ['challenge']]);
    expect(s.mails).toHaveLength(1);
    expect([s.mails[0]!.to, s.mails[0]!.from]).toEqual([
      'owner@example.com',
      'sign-in@projectbot.me',
    ]);
    const code = /is (\d{8})/.exec(s.mails[0]!.text)![1];
    const done = await s.call('POST', '/api/sign-in/email/verify', {
      body: { challenge: said.challenge, code },
    });
    expect([done.status, done.said.email]).toEqual([200, 'owner@example.com']);
    expect(done.res.headers.get('Set-Cookie')).toMatch(
      /^__Host-pb=[\w-]{43}; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=2592000$/,
    );
    const me = await s.call('GET', '/api/me', { cookie: done.set[0] });
    expect(me.said).toMatchObject({
      email: 'owner@example.com',
      computers: [],
      sessions: [{ agent: 'Chrome on Windows', current: true }],
    });
    const again = await s.call('POST', '/api/sign-in/email/verify', {
      body: { challenge: said.challenge, code },
    });
    expect(again.status).toBe(410);
  });

  it('keeps neither the code nor what the cookie holds', async () => {
    const s = site();
    const cookie = await s.signIn('owner@example.com');
    const code = /is (\d{8})/.exec(s.mails[0]!.text)![1]!;
    const kept = JSON.stringify([
      (await s.env.DB.prepare('SELECT * FROM email_codes').all()).results,
      (await s.env.DB.prepare('SELECT * FROM sessions').all()).results,
    ]);
    expect(kept).not.toContain(code);
    expect(kept).not.toContain(cookie.split('=')[1]);
  });

  it('gives five tries, then the code is gone for good', async () => {
    const s = site();
    const { said } = await s.call('POST', '/api/sign-in/email', { body: { email: 'a@b.example' } });
    const code = /is (\d{8})/.exec(s.mails[0]!.text)![1]!;
    const wrong = code === '00000000' ? '000001' : '00000000';
    for (let i = 0; i < 5; i++) {
      const no = await s.call('POST', '/api/sign-in/email/verify', {
        body: { challenge: said.challenge, code: wrong },
      });
      expect(no.status).toBe(400);
    }
    const late = await s.call('POST', '/api/sign-in/email/verify', {
      body: { challenge: said.challenge, code },
    });
    expect(late.status).toBe(410);
  });

  it('lets a code work for 15 minutes', async () => {
    const s = site();
    const { said } = await s.call('POST', '/api/sign-in/email', { body: { email: 'a@b.example' } });
    const code = /is (\d{8})/.exec(s.mails[0]!.text)![1];
    s.later(15 * MINUTE + 1);
    const late = await s.call('POST', '/api/sign-in/email/verify', {
      body: { challenge: said.challenge, code },
    });
    expect(late.status).toBe(410);
  });

  it('sends one code a minute and five an hour to an address', async () => {
    const s = site();
    const ask = () => s.call('POST', '/api/sign-in/email', { body: { email: 'a@b.example' } });
    expect((await ask()).status).toBe(200);
    expect((await ask()).status).toBe(429);
    for (let i = 0; i < 4; i++) {
      s.later(MINUTE + 1);
      expect((await ask()).status).toBe(200);
    }
    s.later(MINUTE + 1);
    expect((await ask()).status).toBe(429);
    expect(s.mails).toHaveLength(5);
    s.later(60 * MINUTE);
    expect((await ask()).status).toBe(200);
  });

  it('sends twenty codes a day to an address, so that guessing stays hopeless', async () => {
    const s = site();
    const ask = async () =>
      (await s.call('POST', '/api/sign-in/email', { body: { email: 'a@b.example' } })).status;
    let sent = 0;
    for (let i = 0; i < 25; i++) {
      s.later(30 * MINUTE);
      if ((await ask()) === 200) sent++;
    }
    expect(sent).toBe(20);
    s.later(24 * 60 * MINUTE);
    expect(await ask()).toBe(200);
  });

  it('answers an address that may not sign in as any other, and sends it nothing', async () => {
    const s = site({ ALLOWED: 'owner@example.com, second@example.com' });
    const no = await s.call('POST', '/api/sign-in/email', { body: { email: 'else@example.com' } });
    expect([no.status, Object.keys(no.said)]).toEqual([200, ['challenge']]);
    expect(s.mails).toHaveLength(0);
    const tried = await s.call('POST', '/api/sign-in/email/verify', {
      body: { challenge: no.said.challenge, code: '12345678' },
    });
    expect(tried.status).toBe(410);
    await s.signIn('Second@example.com');
  });

  it('says so when the mail could not be sent, and keeps no code for it', async () => {
    const s = site({
      EMAIL: {
        send: async () => {
          throw new Error('not a verified address');
        },
      },
    });
    const no = await s.call('POST', '/api/sign-in/email', { body: { email: 'a@b.example' } });
    expect(no.status).toBe(502);
    expect((await s.env.DB.prepare('SELECT * FROM email_codes').all()).results).toEqual([]);
  });

  it('refuses a write that does not come from its own page', async () => {
    const s = site();
    const body = { email: 'a@b.example' };
    for (const headers of [
      { Origin: 'https://evil.example', 'X-ProjectBot': '1' },
      { Origin: ORIGIN },
      { 'X-ProjectBot': '1' },
    ]) {
      const no = await s.call('POST', '/api/sign-in/email', { body, page: false, headers });
      expect(no.status).toBe(403);
    }
    expect(s.mails).toHaveLength(0);
  });
});

describe('what is kept of a code', () => {
  it('cannot be worked out from the database alone', async () => {
    const s = site();
    const { said } = await s.call('POST', '/api/sign-in/email', {
      body: { email: 'a@example.com' },
    });
    const code = /is (\d{8})/.exec(s.mails[0]!.text)![1];
    const row = await s.env.DB.prepare('SELECT code_hash FROM email_codes').first();
    const plain = createHash('sha256').update(`${said.challenge}:${code}`).digest('base64url');
    expect((row as { code_hash: string }).code_hash).not.toBe(plain);
    expect((row as { code_hash: string }).code_hash).not.toBe(
      createHash('sha256').update(`${said.challenge}:${code}:`).digest('base64url'),
    );
  });

  it('is never shown by a site that can send mail', async () => {
    const s = site({ SHOW_CODES: 'yes' });
    const { said } = await s.call('POST', '/api/sign-in/email', {
      body: { email: 'a@example.com' },
    });
    expect(Object.keys(said)).toEqual(['challenge']);
    expect(s.mails).toHaveLength(1);
  });

  it('forgets the addresses it counted after a day', async () => {
    const s = site();
    await s.call('POST', '/api/sign-in/email', { body: { email: 'once@example.com' } });
    s.later(25 * 60 * MINUTE);
    await s.call('POST', '/api/sign-in/email', { body: { email: 'next@example.com' } });
    const kept = await s.env.DB.prepare('SELECT key FROM tries').all();
    expect(JSON.stringify(kept.results)).not.toContain('once@example.com');
    expect(kept.results).toHaveLength(2);
  });
});

describe('signing in with Google', () => {
  const idToken = (claims: object) =>
    `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.x`;
  async function begin(s: ReturnType<typeof site>) {
    const { res, set } = await s.call('GET', '/auth/google');
    const to = new URL(res.headers.get('Location')!);
    return { to, cookie: set[0]!, state: to.searchParams.get('state')! };
  }
  const claims = (to: URL, more: object = {}) => ({
    iss: 'https://accounts.google.com',
    aud: 'web.apps.example',
    exp: (START + 5 * MINUTE) / 1000,
    nonce: to.searchParams.get('nonce'),
    email: 'Owner@Example.com',
    email_verified: true,
    hd: 'example.com',
    ...more,
  });

  it('sends the browser to Google with a proof of its own and asks for the address only', async () => {
    const s = site();
    const { to, cookie } = await begin(s);
    expect(to.origin + to.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(to.searchParams)).toMatchObject({
      client_id: 'web.apps.example',
      redirect_uri: `${ORIGIN}/auth/google/back`,
      response_type: 'code',
      scope: 'openid email',
      code_challenge_method: 'S256',
    });
    expect(cookie).toMatch(/^__Host-pb-g=[\w-]+\.[\w-]+\.[\w-]+$/);
    expect(to.toString()).not.toContain('made-up');
  });

  it('turns the code in at Google only, and signs the address in', async () => {
    const s = site();
    const { to, cookie, state } = await begin(s);
    s.google(() => Response.json({ id_token: idToken(claims(to)) }));
    const done = await s.call('GET', `/auth/google/back?code=c0de&state=${state}`, { cookie });
    expect([done.status, done.res.headers.get('Location')]).toEqual([302, `${ORIGIN}/app`]);
    expect(s.asked).toHaveLength(1);
    expect(s.asked[0]).toMatchObject({
      url: 'https://oauth2.googleapis.com/token',
      redirect: 'manual',
      form: { code: 'c0de', client_secret: 'made-up', redirect_uri: `${ORIGIN}/auth/google/back` },
    });
    expect(s.asked[0]!.form.code_verifier).toBe(cookie.split('.')[1]);
    const session = done.set.find((c) => c.startsWith('__Host-pb='))!;
    const me = await s.call('GET', '/api/me', { cookie: session });
    expect(me.said.email).toBe('owner@example.com');
  });

  it('signs nobody in for an answer that is not about this sign-in', async () => {
    const s = site({ ALLOWED: 'owner@example.com' });
    const tries: [object, string][] = [
      [{ aud: 'another.apps.example' }, 'google'],
      [{ iss: 'https://evil.example' }, 'google'],
      [{ nonce: 'another' }, 'google'],
      [{ email_verified: false }, 'google'],
      // Google checked this address once, and does not run its mailbox.
      [{ hd: undefined }, 'mailbox'],
      [{ hd: undefined, email: 'owner@gmail.com.example.com' }, 'mailbox'],
      [{ exp: START / 1000 - 1 }, 'google'],
      [{ email: 'else@example.com' }, 'closed'],
    ];
    for (const [more, problem] of tries) {
      const { to, cookie, state } = await begin(s);
      s.google(() => Response.json({ id_token: idToken(claims(to, more)) }));
      const done = await s.call('GET', `/auth/google/back?code=c0de&state=${state}`, { cookie });
      expect(done.res.headers.get('Location')).toBe(`${ORIGIN}/app?problem=${problem}`);
      expect(done.set.some((c) => c.startsWith('__Host-pb='))).toBe(false);
    }
    expect((await s.env.DB.prepare('SELECT * FROM accounts').all()).results).toEqual([]);
  });

  it('asks Google nothing for a return that this browser did not begin', async () => {
    const s = site();
    const { cookie } = await begin(s);
    for (const [path, with_] of [
      ['/auth/google/back?code=c0de&state=another', cookie],
      ['/auth/google/back?code=c0de&state=x', undefined],
    ] as const) {
      const done = await s.call('GET', path, { cookie: with_ });
      expect(done.res.headers.get('Location')).toBe(`${ORIGIN}/app?problem=google`);
    }
    expect(s.asked).toHaveLength(0);
  });
});

describe('linking a computer', () => {
  async function linked(s: ReturnType<typeof site>, cookie: string, name = 'Desk') {
    const start = await s.newLink(name);
    await s.call('POST', '/api/link/approve', { body: { token: start.said.token }, cookie });
    const done = await s.program('POST', '/api/link/finish', { poll: start.said.poll });
    expect(done.status).toBe(200);
    return done.said.key as string;
  }

  it('adds a computer with a connect token and one confirmation on the account page', async () => {
    const s = site();
    const cookie = await s.signIn('owner@example.com');
    const start = await s.newLink();
    expect(start.said).toMatchObject({ page: `${ORIGIN}/app`, expiresAt: START + 10 * MINUTE });
    expect(start.said.token).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(start.said.code).toBeUndefined();
    const poll = { poll: start.said.poll };
    expect((await s.program('POST', '/api/link/poll', poll)).said).toEqual({ state: 'waiting' });
    expect((await s.program('POST', '/api/link/finish', poll)).status).toBe(409);

    const token = start.said.token as string;
    const look = await s.call('POST', '/api/link/look', { body: { token }, cookie });
    expect(look.said).toEqual({ name: 'Desk', platform: 'Windows' });
    // Looking is not yet a confirmation.
    expect((await s.program('POST', '/api/link/poll', poll)).said).toEqual({ state: 'waiting' });
    await s.call('POST', '/api/link/approve', { body: { token }, cookie });
    expect((await s.program('POST', '/api/link/poll', poll)).said).toEqual({
      state: 'approved',
      email: 'owner@example.com',
    });
    // Not in the account before the computer finishes the handshake.
    expect((await s.call('GET', '/api/me', { cookie })).said.computers).toEqual([]);

    const done = await s.program('POST', '/api/link/finish', poll);
    expect(done.said).toMatchObject({ email: 'owner@example.com', name: 'Desk' });
    expect(done.said.key).toMatch(/^[\w-]{16}\.[\w-]{43}$/);
    const me = await s.call('GET', '/api/me', { cookie });
    expect(me.said.computers).toMatchObject([
      { name: 'Desk', platform: 'Windows', version: '0.1.0', online: true },
    ]);
    // The connect token and what the computer proves itself with are used up and kept nowhere.
    expect((await s.program('POST', '/api/link/finish', poll)).status).toBe(410);
    const kept = JSON.stringify((await s.env.DB.prepare('SELECT * FROM computers').all()).results);
    expect(kept).not.toContain((done.said.key as string).split('.')[1]);
  });

  it('shows a computer as off when it has not said it is there for five minutes', async () => {
    const s = site();
    const cookie = await s.signIn('owner@example.com');
    const key = await linked(s, cookie);
    s.later(5 * MINUTE + 1);
    expect((await s.call('GET', '/api/me', { cookie })).said.computers[0].online).toBe(false);
    const ping = await s.program('POST', '/api/computer/ping', { version: '0.2.0' }, key);
    expect(ping.said).toEqual({ email: 'owner@example.com', name: 'Desk', hooks: false });
    expect((await s.call('GET', '/api/me', { cookie })).said.computers[0]).toMatchObject({
      online: true,
      version: '0.2.0',
    });
  });

  it('tells a computer that was removed on the site, and one with a wrong key, the same', async () => {
    const s = site();
    const cookie = await s.signIn('owner@example.com');
    const key = await linked(s, cookie);
    const [id, secret] = key.split('.');
    const wrong = await s.program('POST', '/api/computer/ping', {}, `${id}.${'x'.repeat(43)}`);
    expect([wrong.status, wrong.said.linked]).toEqual([401, false]);
    const me = await s.call('GET', '/api/me', { cookie });
    await s.call('POST', `/api/computers/${me.said.computers[0].id}`, {
      body: { name: 'Office' },
      cookie,
    });
    expect((await s.program('POST', '/api/computer/ping', {}, key)).said.name).toBe('Office');
    await s.call('DELETE', `/api/computers/${id}`, { cookie });
    const gone = await s.program('POST', '/api/computer/ping', {}, `${id}.${secret}`);
    expect([gone.status, gone.said.linked]).toEqual([401, false]);
  });

  it('lets the computer leave by itself', async () => {
    const s = site();
    const cookie = await s.signIn('owner@example.com');
    const key = await linked(s, cookie);
    expect((await s.program('DELETE', '/api/computer', undefined, key)).status).toBe(200);
    expect((await s.call('GET', '/api/me', { cookie })).said.computers).toEqual([]);
  });

  it('never shows or gives one account the computers and codes of another', async () => {
    const s = site();
    const owner = await s.signIn('owner@example.com');
    const other = await s.signIn('other@example.com');
    await linked(s, owner);
    const id = (await s.call('GET', '/api/me', { cookie: owner })).said.computers[0].id;
    expect((await s.call('GET', '/api/me', { cookie: other })).said.computers).toEqual([]);
    const rename = await s.call('POST', `/api/computers/${id}`, {
      body: { name: 'Mine now' },
      cookie: other,
    });
    expect(rename.status).toBe(404);
    await s.call('DELETE', `/api/computers/${id}`, { cookie: other });
    expect((await s.call('GET', '/api/me', { cookie: owner })).said.computers).toHaveLength(1);
    // A connect token that one account confirmed is not valid for another.
    const start = await s.newLink('Laptop');
    await s.call('POST', '/api/link/approve', { body: { token: start.said.token }, cookie: owner });
    const taken = await s.call('POST', '/api/link/approve', {
      body: { token: start.said.token },
      cookie: other,
    });
    expect(taken.status).toBe(404);
    expect((await s.program('POST', '/api/link/poll', { poll: start.said.poll })).said.email).toBe(
      'owner@example.com',
    );
  });

  it('counts invalid connect tokens and stops after ten in an hour', async () => {
    const s = site();
    const cookie = await s.signIn('owner@example.com');
    const start = await s.newLink();
    const wrongToken = 'a'.repeat(32);
    for (let i = 0; i < 10; i++) {
      const no = await s.call('POST', '/api/link/look', { body: { token: wrongToken }, cookie });
      expect(no.status).toBe(404);
    }
    const stopped = await s.call('POST', '/api/link/look', { body: { token: wrongToken }, cookie });
    expect(stopped.status).toBe(429);
    // A valid token still works: only guessing is stopped.
    const right = await s.call('POST', '/api/link/look', {
      body: { token: start.said.token },
      cookie,
    });
    expect(right.status).toBe(200);
  });

  it('lets a connect token work for 10 minutes and needs a sign-in to use it', async () => {
    const s = site();
    const cookie = await s.signIn('owner@example.com');
    const start = await s.newLink();
    const nobody = await s.call('POST', '/api/link/look', { body: { token: start.said.token } });
    expect([nobody.status, nobody.said.ways]).toEqual([401, { email: true, google: true }]);
    s.later(10 * MINUTE + 1);
    const late = await s.call('POST', '/api/link/look', {
      body: { token: start.said.token },
      cookie,
    });
    expect(late.status).toBe(404);
    expect((await s.program('POST', '/api/link/poll', { poll: start.said.poll })).status).toBe(410);
  });

  it('answers a computer only when no web page is asking', async () => {
    const s = site();
    const cookie = await s.signIn('owner@example.com');
    const key = await linked(s, cookie);
    const page = { Origin: 'https://evil.example', Authorization: `Bearer ${key}` };
    for (const [method, path] of [
      ['POST', '/api/link/start'],
      ['POST', '/api/link/poll'],
      ['POST', '/api/link/finish'],
      ['POST', '/api/computer/ping'],
      ['DELETE', '/api/computer'],
    ] as const) {
      const no = await s.call(method, path, { page: false, headers: page });
      expect(no.status).toBe(403);
    }
  });

  it('refuses a computer that does not say what it is', async () => {
    const s = site();
    for (const body of [
      { name: '', platform: 'Windows', version: '1', publicKey: KEY },
      { name: 'Desk', platform: 'Windows', version: '1', publicKey: 'short' },
      { name: 'x'.repeat(61), platform: 'Windows', version: '1', publicKey: KEY },
    ])
      expect((await s.program('POST', '/api/link/start', body)).status).toBe(400);
  });
});

describe('sign-ins and the account itself', () => {
  it('signs one browser out from another, and this one by itself', async () => {
    const s = site();
    const here = await s.signIn('owner@example.com');
    s.later(2 * MINUTE);
    const there = await s.signIn('owner@example.com');
    const list = (await s.call('GET', '/api/me', { cookie: here })).said.sessions;
    expect(list).toHaveLength(2);
    const other = list.find((x: Said) => !x.current);
    await s.call('DELETE', `/api/sessions/${other.id}`, { cookie: here });
    expect((await s.call('GET', '/api/me', { cookie: there })).status).toBe(401);
    const out = await s.call('POST', '/api/sign-out', { cookie: here });
    expect(out.res.headers.get('Set-Cookie')).toContain('Max-Age=0');
    expect((await s.call('GET', '/api/me', { cookie: here })).status).toBe(401);
  });

  it('ends a sign-in 30 days after its last use', async () => {
    const s = site();
    const cookie = await s.signIn('owner@example.com');
    s.later(29 * 24 * 60 * MINUTE);
    expect((await s.call('GET', '/api/me', { cookie })).status).toBe(200);
    s.later(29 * 24 * 60 * MINUTE);
    expect((await s.call('GET', '/api/me', { cookie })).status).toBe(200);
    s.later(31 * 24 * 60 * MINUTE);
    expect((await s.call('GET', '/api/me', { cookie })).status).toBe(401);
  });

  it('deletes the account with everything that belongs to it', async () => {
    const s = site();
    const cookie = await s.signIn('owner@example.com');
    const start = await s.newLink();
    await s.call('POST', '/api/link/approve', { body: { token: start.said.token }, cookie });
    const { said } = await s.program('POST', '/api/link/finish', { poll: start.said.poll });
    await s
      .newLink('Second')
      .then((l) => s.call('POST', '/api/link/approve', { body: { token: l.said.token }, cookie }));
    expect((await s.call('DELETE', '/api/me', { cookie })).status).toBe(200);
    for (const table of ['accounts', 'sessions', 'computers', 'links', 'email_codes', 'tries'])
      expect([table, (await s.env.DB.prepare(`SELECT * FROM ${table}`).all()).results]).toEqual([
        table,
        [],
      ]);
    expect((await s.program('POST', '/api/computer/ping', {}, said.key)).status).toBe(401);
  });
});

describe('the pages around it', () => {
  it('lets only the page of the account run a script, and never keeps a copy of it', async () => {
    const s = site();
    for (const path of ['/app', '/app/board', '/link']) {
      const { res } = await s.call('GET', path);
      expect(await res.text()).toBe('page /app');
      expect(res.headers.get('Content-Security-Policy')).toContain("script-src 'self'");
      expect(res.headers.get('Content-Security-Policy')).toContain("connect-src 'self'");
      expect(res.headers.get('Content-Security-Policy')).toContain(
        'frame-src https://*.projectbot.me',
      );
      expect(res.headers.get('Cache-Control')).toBe('no-store');
    }
    const home = await s.call('GET', '/privacy');
    expect(home.res.headers.get('Content-Security-Policy')).toBeNull();
  });

  it('has the account under one name only', async () => {
    const s = site();
    const res: Response = await handle(new Request('https://www.projectbot.me/api/me'), s.env);
    expect(res.status).toBe(404);
    // With a name for every computer, any other name under the site's reaches the Worker too.
    const named = { ...s.env, SITE_HOST: 'projectbot.me' };
    const at = async (address: string) =>
      ((await handle(new Request(address), named)) as Response).status;
    expect(await at('https://other.projectbot.me/app')).toBe(404);
    expect(await at('https://other.projectbot.me/api/ways')).toBe(404);
    expect(await at('https://projectbot.me/api/ways')).toBe(200);
    expect(await at('https://www.projectbot.me/privacy')).toBe(301);
  });

  it('says that accounts are not set up while the site has no database', async () => {
    const s = site({ DB: undefined });
    const ways = await s.call('GET', '/api/ways');
    expect(ways.said).toEqual({ email: false, google: false });
    expect((await s.call('GET', '/api/me')).status).toBe(503);
    expect((await s.newLink()).status).toBe(503);
  });

  it('says which ways to sign in are ready', async () => {
    const s = site({ EMAIL: undefined, GOOGLE_WEB_CLIENT_SECRET: undefined });
    expect((await s.call('GET', '/api/ways')).said).toEqual({ email: false, google: false });
    const no = await s.call('POST', '/api/sign-in/email', { body: { email: 'a@b.example' } });
    expect(no.status).toBe(503);
    const google = await s.call('GET', '/auth/google');
    expect(google.res.headers.get('Location')).toBe(`${ORIGIN}/app?problem=google`);
  });
});
