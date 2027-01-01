import { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalD1 } from '../../deploy/site/localD1.mjs';
import { handle } from '../../deploy/site/worker.mjs';
import { ACCESS_SETTINGS } from '../backup/copy.js';
import { openDb } from '../db.js';
import { LAN_HEADER, REMOTE_HEADER } from '../fromOutside.js';
import { getSetting } from '../store.js';
import { SITE_LINK_KEY, SiteLink, siteAddress } from './link.js';
import { registerSiteLinkRoutes } from './routes.js';

// This computer and the site together: the real code of both, with the site on a stand-in database.

const SITE = 'https://projectbot.me';

const fakeKey = () => ({
  seal: async (text: string, about: string) => Buffer.from(`sealed:${about}:${text}`, 'utf8'),
  open: async (bytes: Uint8Array, about: string) =>
    Buffer.from(bytes).toString('utf8').slice(`sealed:${about}:`.length),
});

const tokenFromUrl = (url: string | null) => {
  expect(url).toMatch(/^https:\/\/projectbot\.me\/app#connect=[A-Za-z0-9_-]{32}$/);
  return new URL(url!).hash.slice('#connect='.length);
};

function setup(more: Record<string, unknown> = {}) {
  const env = {
    DB: new LocalD1(),
    ASSETS: { fetch: async () => new Response('a page') },
    SHOW_CODES: 'yes',
    ...more,
  };
  const sent: { url: string; init: RequestInit }[] = [];
  let reachable = true;
  const toSite: typeof fetch = async (input, init) => {
    sent.push({ url: String(input), init: init ?? {} });
    if (!reachable) throw new TypeError('fetch failed');
    return handle(new Request(String(input), { ...init, signal: undefined }), env);
  };
  const db = openDb(':memory:');
  const link = new SiteLink(db, fakeKey(), {
    site: SITE,
    fetchFn: toSite,
    version: '0.1.0',
    pollMs: 10,
  });
  /** A browser at the site, signed in with a code. */
  async function browser(email: string) {
    const page = (path: string, body: unknown, cookie?: string) =>
      handle(
        new Request(SITE + path, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: SITE,
            'X-ProjectBot': '1',
            ...(cookie ? { Cookie: cookie } : {}),
          },
          body: JSON.stringify(body),
        }),
        env,
      ) as Promise<Response>;
    const start = (await (await page('/api/sign-in/email', { email })).json()) as {
      challenge: string;
      code: string;
    };
    const done = await page('/api/sign-in/email/verify', start);
    const cookie = done.headers.getSetCookie()[0]!.split(';')[0]!;
    return {
      approve: (token: string) => page('/api/link/approve', { token }, cookie),
      me: async () =>
        (await (
          await handle(new Request(`${SITE}/api/me`, { headers: { Cookie: cookie } }), env)
        ).json()) as { computers: { id: string; name: string; online: boolean }[] },
      remove: (id: string) =>
        handle(
          new Request(`${SITE}/api/computers/${id}`, {
            method: 'DELETE',
            headers: { Origin: SITE, 'X-ProjectBot': '1', Cookie: cookie },
          }),
          env,
        ) as Promise<Response>,
      rename: (id: string, name: string) => page(`/api/computers/${id}`, { name }, cookie),
    };
  }
  /** Signed in from start to end without any pairing code or second dialog. */
  async function linked(email = 'owner@example.com') {
    const who = await browser(email);
    const status = await link.begin('Desk');
    await who.approve(tokenFromUrl(status.connectUrl));
    await finished(link);
    return who;
  }
  return { env, db, link, sent, browser, linked, offline: (off = true) => (reachable = !off) };
}

/** Until this computer finishes linking automatically after confirmation on the site. */
const finished = (link: SiteLink) =>
  vi.waitFor(() => expect(link.status().state).toBe('linked'), { timeout: 10_000, interval: 10 });

afterEach(() => vi.useRealTimers());

describe('signing this computer in to the account at the site', () => {
  it('opens a connect URL without pairing codes and finishes automatically after site confirmation', async () => {
    const s = setup();
    const autoOpen = vi.fn();
    s.link.onLinked = autoOpen;

    expect(s.link.status()).toMatchObject({ state: 'off', site: SITE, problem: null });
    const waiting = await s.link.begin('Desk');
    expect(waiting).toMatchObject({ state: 'waiting', email: null });
    const token = tokenFromUrl(waiting.connectUrl);

    const who = await s.browser('owner@example.com');
    await who.approve(token);
    await finished(s.link);

    expect(autoOpen).toHaveBeenCalledWith(true);
    expect(s.link.status()).toMatchObject({
      state: 'linked',
      email: 'owner@example.com',
      name: 'Desk',
      connectUrl: null,
      problem: null,
    });
    expect((await who.me()).computers).toMatchObject([{ name: 'Desk', online: true }]);
  });

  it('respects open: false when requested on begin', async () => {
    const s = setup();
    const autoOpen = vi.fn();
    s.link.onLinked = autoOpen;

    const who = await s.browser('owner@example.com');
    const waiting = await s.link.begin('Desk', { open: false });
    await who.approve(tokenFromUrl(waiting.connectUrl));
    await finished(s.link);
    expect(autoOpen).toHaveBeenCalledWith(false);
  });

  it('keeps what it proves itself with sealed, and never shows it', async () => {
    const s = setup();
    await s.linked();
    const kept = getSetting<Record<string, string>>(s.db, SITE_LINK_KEY)!;
    const key = Buffer.from(kept.keySealed!, 'base64').toString();
    expect(key).toMatch(/^sealed:site-link:key:[\w-]{16}\.[\w-]{43}$/);
    expect(Buffer.from(kept.identitySealed!, 'base64').toString()).toContain('PRIVATE KEY');
    const secret = key.split('.')[1]!;
    expect(JSON.stringify(s.link.status())).not.toContain(secret);
    expect(JSON.stringify(kept)).not.toContain(secret);
  });

  it('asks as a program, never follows the site elsewhere, and sends its key to the site only', async () => {
    const s = setup();
    await s.linked();
    await s.link.ping();
    expect(s.sent.length).toBeGreaterThan(3);
    for (const { url, init } of s.sent) {
      expect(url.startsWith(`${SITE}/api/`)).toBe(true);
      expect(init.redirect).toBe('error');
      expect(new Headers(init.headers).get('Origin')).toBeNull();
    }
    const withKey = s.sent.filter((x) => new Headers(x.init.headers).get('Authorization'));
    expect(withKey.length).toBeGreaterThan(0);
    expect(new Set(withKey.map((x) => x.url))).toEqual(new Set([`${SITE}/api/computer/ping`]));
  });

  it('takes the name it was given on the site', async () => {
    const s = setup();
    const who = await s.linked();
    await who.rename((await who.me()).computers[0]!.id, 'Office');
    await s.link.ping();
    expect(s.link.status()).toMatchObject({ state: 'linked', name: 'Office', problem: null });
  });

  it('forgets its link when it was removed on the site', async () => {
    const s = setup();
    const who = await s.linked();
    await who.remove((await who.me()).computers[0]!.id);
    await s.link.ping();
    expect(s.link.status()).toMatchObject({
      state: 'off',
      email: null,
      problem: 'This computer was removed from the account on the site.',
    });
    expect(getSetting<{ keySealed: null }>(s.db, SITE_LINK_KEY)!.keySealed).toBeNull();
  });

  it('stays linked while the site cannot be reached, and says so', async () => {
    const s = setup();
    await s.linked();
    s.offline();
    await s.link.ping();
    expect(s.link.status()).toMatchObject({
      state: 'linked',
      problem: 'projectbot.me could not be reached',
    });
    s.offline(false);
    await s.link.ping();
    expect(s.link.status().problem).toBeNull();
  });

  it('leaves the account from here', async () => {
    const s = setup();
    const who = await s.linked();
    expect(await s.link.unlink()).toMatchObject({ state: 'off', problem: null });
    expect((await who.me()).computers).toEqual([]);
  });

  it('forgets its link also when the site cannot be told, and says what is left to do', async () => {
    const s = setup();
    const who = await s.linked();
    s.offline();
    const status = await s.link.unlink();
    expect(status.state).toBe('off');
    expect(status.problem).toContain('Remove it from the list there too');
    s.offline(false);
    expect((await who.me()).computers).toHaveLength(1);
  });

  it('needs confirmation on the site before confirm succeeds, and lets cancel stop it', async () => {
    const s = setup();
    await expect(s.link.confirm()).rejects.toMatchObject({ status: 409 });
    await s.link.begin();
    await expect(s.link.confirm()).rejects.toMatchObject({ status: 409 });
    expect(s.link.cancel()).toMatchObject({ state: 'off', connectUrl: null });
    s.link.stop();
  });

  it('says that accounts are not open while the site has none', async () => {
    const s = setup({ DB: undefined });
    await expect(s.link.begin()).rejects.toMatchObject({
      status: 502,
      message: 'Accounts are not open on the site yet. Try again later.',
    });
    expect(s.link.status().state).toBe('off');
  });

  it('drops a sign-in request that ran out', async () => {
    vi.useFakeTimers();
    const s = setup();
    await s.link.begin();
    await vi.advanceTimersByTimeAsync(10 * 60_000 + 5_000);
    expect(s.link.status()).toMatchObject({
      state: 'off',
      connectUrl: null,
      problem: 'The sign-in request expired before it finished. Start again.',
    });
  });

  it('does not link twice', async () => {
    const s = setup();
    await s.linked();
    await expect(s.link.begin()).rejects.toMatchObject({ status: 409 });
  });
});

describe('where the link is managed', () => {
  it('answers on this computer only', async () => {
    const s = setup();
    const app = new Hono();
    registerSiteLinkRoutes(app, s.link);
    expect(await (await app.request('/site-link')).json()).toMatchObject({ state: 'off' });
    for (const header of [LAN_HEADER, REMOTE_HEADER])
      for (const [method, path] of [
        ['GET', '/site-link'],
        ['POST', '/site-link'],
        ['POST', '/site-link/confirm'],
        ['POST', '/site-link/cancel'],
        ['DELETE', '/site-link'],
      ] as const) {
        const res = await app.request(path, {
          method,
          headers: { [header]: '1', 'Content-Type': 'application/json' },
          body: method === 'GET' ? undefined : '{}',
        });
        expect([method, path, res.status]).toEqual([method, path, 403]);
      }
    expect(s.sent).toHaveLength(0);
  });

  it('stays out of backups', () => {
    expect(ACCESS_SETTINGS).toContain(`'${SITE_LINK_KEY}'`);
  });

  it('talks to our own site over https, or to a copy on this computer', () => {
    expect(siteAddress(undefined)).toBe('https://projectbot.me');
    expect(siteAddress('http://localhost:8788/app')).toBe('http://localhost:8788');
    expect(siteAddress('https://test.example')).toBe('https://test.example');
    expect(siteAddress('http://test.example')).toBe('https://projectbot.me');
    expect(siteAddress('not an address')).toBe('https://projectbot.me');
  });
});
