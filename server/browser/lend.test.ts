import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { openDb } from '../db.js';
import { LAN_HEADER, REMOTE_HEADER } from '../fromOutside.js';
import { findBrowser } from '../previewCapture.js';
import { insertProject } from '../store.js';
import { migrateTeam } from '../team/schema.js';
import { TeamError } from '../team/service.js';
import { VaultKey } from '../vault/key.js';
import { SignInLending } from './lend.js';
import { registerLendingRoutes } from './lendRoutes.js';
import { addProfile } from './profiles.js';
import { BotBrowsers, profileHome } from './service.js';
import { goesTo, type Cookie } from './signIn.js';

const cookie = (over: Partial<Cookie>): Cookie => ({
  name: 'a',
  value: 'b',
  domain: 'www.shop.com',
  path: '/',
  secure: true,
  httpOnly: true,
  expires: -1,
  ...over,
});

it('knows which cookies go to an address', () => {
  expect(goesTo(cookie({}), 'www.shop.com')).toBe(true);
  expect(goesTo(cookie({}), 'shop.com')).toBe(false);
  expect(goesTo(cookie({ domain: '.shop.com' }), 'www.shop.com')).toBe(true);
  expect(goesTo(cookie({ domain: '.shop.com' }), 'myshop.com')).toBe(false);
  expect(goesTo(cookie({ domain: 'mail.shop.com' }), 'www.shop.com')).toBe(false);
  const within = (topLevelSite: string) =>
    cookie({ partitionKey: { topLevelSite, hasCrossSiteAncestor: false } });
  expect(goesTo(within('https://shop.com'), 'www.shop.com')).toBe(true);
  expect(goesTo(within('https://news.com'), 'www.shop.com')).toBe(false);
});

vi.setConfig({ hookTimeout: 30_000 });
describe.skipIf(!findBrowser())('between two computers', { timeout: 90_000 }, () => {
  let site: http.Server;
  let port = 0;
  const hits: string[] = [];
  const open: { browsers: BotBrowsers; db: ReturnType<typeof openDb>; dir: string }[] = [];

  beforeAll(async () => {
    site = http.createServer((req, res) => {
      hits.push(`${req.headers.host}${req.url}`);
      res.setHeader('content-type', 'text/html');
      if (req.url === '/in')
        res.setHeader('set-cookie', [
          'who=secret-value; HttpOnly; SameSite=Lax',
          'wide=yes; Domain=shop.test; Max-Age=99999',
        ]);
      const script =
        req.url === '/in'
          ? 'localStorage.setItem("token", "stored-value")'
          : 'document.body.append(" token:" + localStorage.getItem("token"))';
      res.end(`<body><p>cookies: ${req.headers.cookie ?? 'none'}</p><script>${script}</script>`);
    });
    await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
    port = (site.address() as AddressInfo).port;
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    for (const { browsers, db, dir } of open.splice(0)) {
      await browsers.close();
      db.close();
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  });
  afterAll(() => void site.close());

  function computer(project: string) {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'pb-lend-'));
    mkdirSync(dir, { recursive: true });
    const db = openDb(':memory:');
    migrateTeam(db);
    const projectId = insertProject(db, project, `C:/${project}`);
    const key = new VaultKey(dir, false);
    const make = () =>
      new BotBrowsers({
        dataDir: dir,
        key,
        rules: () => ({ browser: 'any', sites: [] }),
        resume: () => undefined,
        proxy: {
          lookup: async () => ['127.0.0.1'],
          allow: (_address, at) => at === port,
        },
      });
    const time = { now: Date.now() };
    const me = {
      browsers: make(),
      db,
      dir,
      projectId,
      time,
      lending: null as unknown as SignInLending,
      visit: (p: string, host = 'www.shop.test') =>
        me.browsers.window({ threadId: 1, projectId }).open(`http://${host}:${port}${p}`, false),
      restart: async () => {
        await me.browsers.close();
        me.browsers = make();
        me.lending = new SignInLending(db, me.browsers, () => time.now, true);
      },
    };
    me.lending = new SignInLending(db, me.browsers, () => time.now, true);
    open.push(me);
    return me;
  }
  const at = () => `http://www.shop.test:${port}`;
  /** The bot has not touched it for a while. */
  const quiet = (c: ReturnType<typeof computer>) => c.browsers.closeThread(1);

  it('stays signed in when the browser closes, also without an end to the cookie', async () => {
    const home = computer('garden');
    await home.visit('/in');
    // The last thread closes, and the browser with it.
    await home.browsers.closeThread(1);
    expect(await home.visit('/')).toContain('who=secret-value');
    await home.restart();
    expect(await home.visit('/')).toContain('who=secret-value');
    await home.browsers.closeThread(1);
    const kept = path.join(home.dir, 'bot-browser', `project-${home.projectId}`, 'session.locked');
    expect(readFileSync(kept).includes('secret-value')).toBe(false);
  });

  it('takes one website along, keeps it over a restart, and takes it back', async () => {
    const said = vi.spyOn(console, 'error');
    const [home, server] = [computer('garden'), computer('shop')];
    await home.visit('/in', 'other.test');
    await home.visit('/in');
    await server.visit('/in', 'kept.test');
    await quiet(server);

    expect(await home.lending.sites(home.projectId)).toContainEqual({
      site: at(),
      profile: null,
      covers: ['shop.test'],
    });
    const asked = server.lending.ask(server.projectId);
    const sent = await home.lending.send(home.projectId, asked.code, at(), 7);
    expect(sent).toMatchObject({ check: asked.check, leftOut: false });
    expect(sent.other).toContain('shop on ');
    expect(Buffer.from(sent.text.slice(8), 'base64url').toString()).not.toContain('secret-value');

    const before = hits.length;
    const got = await server.lending.receive(server.projectId, ` ${sent.text}\n`, false);
    expect(got).toMatchObject({ received: { site: at(), direction: 'received' }, leftOut: false });
    // Nothing was asked of the website for it.
    expect(hits.slice(before)).toEqual([]);
    const page = await server.visit('/');
    expect(page).toContain('who=secret-value');
    expect(page).toContain('wide=yes');
    expect(page).toContain('token:stored-value');
    expect(await server.visit('/', 'other.test')).toContain('cookies: none');
    // It worked once.
    await expect(server.lending.receive(server.projectId, sent.text, true)).rejects.toThrow(
      'run out',
    );

    await server.restart();
    expect(await server.visit('/')).toContain('who=secret-value');
    // A page that is open while it is taken back does not keep the sign-in.
    const [row] = server.lending.list(server.projectId);
    await server.lending.remove(row!.id);
    const after = await server.visit('/');
    expect(after).toContain('cookies: none');
    expect(after).toContain('token:null');
    expect(await server.visit('/', 'kept.test')).toContain('who=secret-value');
    // Here it goes on.
    expect(await home.visit('/')).toContain('who=secret-value');

    for (const c of [home, server])
      expect(JSON.stringify(c.db.prepare('SELECT * FROM lent_sign_ins').all())).not.toMatch(
        /secret-value|stored-value/,
      );
    expect(JSON.stringify(said.mock.calls)).not.toMatch(/secret-value|stored-value/);
  });

  it('takes one from a profile into a profile, and leaves the browser beside it alone', async () => {
    const [home, server] = [computer('garden'), computer('shop')];
    const add = (c: typeof home) => addProfile(c.db, c.projectId, 'Shop') as number;
    const [from, to] = [add(home), add(server)];
    const visit = (c: typeof home, id: number, p: string) =>
      c.browsers
        .window({ threadId: 2, projectId: c.projectId, home: profileHome(id) })
        .open(`http://www.shop.test:${port}${p}`, false);
    await visit(home, from, '/in');
    expect(await home.lending.sites(home.projectId, [from])).toMatchObject([
      { site: at(), profile: from },
    ]);
    const { code } = server.lending.ask(server.projectId);
    await expect(home.lending.send(home.projectId, code, at(), 7)).rejects.toThrow('Open the');
    const { text } = await home.lending.send(home.projectId, code, at(), 7, from);
    await server.lending.receive(server.projectId, text, false, to);
    expect(server.lending.list(server.projectId)).toMatchObject([{ profile: 'Shop' }]);
    expect(await visit(server, to, '/')).toContain('who=secret-value');
    expect(await server.visit('/')).toContain('cookies: none');
    await server.lending.remove(server.lending.list(server.projectId)[0]!.id);
    expect(await visit(server, to, '/')).toContain('cookies: none');
  });

  it('asks before it replaces, and ends when its time is over', async () => {
    const [home, server] = [computer('garden'), computer('shop')];
    await home.visit('/in');
    await server.visit('/');
    await server.visit('/in');
    const { code } = server.lending.ask(server.projectId);
    const { text } = await home.lending.send(home.projectId, code, at(), 1);
    await quiet(server);
    expect(await server.lending.receive(server.projectId, text, false)).toEqual({ replaces: at() });
    expect(await server.lending.receive(server.projectId, text, true)).toHaveProperty('received');
    server.time.now += 86_400_000 + 1000;
    // An older one that cannot be removed now does not keep this one.
    server.db
      .prepare(
        "INSERT INTO lent_sign_ins (id, project_id, direction, site, other, at, until) VALUES (-1, ?, 'received', 'bad.com', '', '', '2000')",
      )
      .run(server.projectId);
    const drop = server.browsers.dropSite.bind(server.browsers);
    vi.spyOn(server.browsers, 'dropSite').mockImplementation((id, site) =>
      site.includes('bad') ? Promise.reject(new Error('busy')) : drop(id, site),
    );
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await server.lending.sweep();
    server.db.exec('DELETE FROM lent_sign_ins WHERE id = -1');
    expect(server.lending.list(server.projectId)).toEqual([]);
    expect(await server.visit('/')).toContain('cookies: none');
  });

  it('refuses what is late, altered, for somebody else, or for more than its website', async () => {
    const [home, server] = [computer('garden'), computer('shop')];
    await home.visit('/in');
    const ask = () => server.lending.ask(server.projectId).code;
    const send = (code: string) => home.lending.send(home.projectId, code, at(), 1);
    const receive = (text: string) => server.lending.receive(server.projectId, text, true);

    const first = await send(ask());
    ask(); // A newer code.
    await expect(receive(first.text)).rejects.toThrow('not made for the code');
    const second = await send(ask());
    const sealed = JSON.parse(Buffer.from(second.text.slice(8), 'base64url').toString());
    sealed.c = `${sealed.c.slice(0, -4)}${sealed.c.endsWith('AAAA') ? 'BBBB' : 'AAAA'}`;
    const altered = `pblend1.${Buffer.from(JSON.stringify(sealed)).toString('base64url')}`;
    await expect(receive(altered)).rejects.toThrow('not made for the code');
    server.time.now += 11 * 60_000;
    await expect(receive(second.text)).rejects.toThrow('run out');
    home.time.now = server.time.now;
    await expect(send('pbask1.abc')).rejects.toThrow('not a code');
    const code = ask();
    home.time.now += 11 * 60_000;
    await expect(send(code)).rejects.toThrow('run out');
    home.time.now = server.time.now;
    await expect(home.lending.send(home.projectId, code, 'bank.com', 1)).rejects.toThrow(
      'Open the',
    );

    // A sender that is not ours.
    vi.spyOn(home.browsers, 'takeSite').mockResolvedValue({
      cookies: [cookie({ domain: '.bank.com' })],
      storage: [],
      leftOut: false,
    });
    await expect(receive((await send(ask())).text)).rejects.toThrow('more than one website');
  });

  it('waits while a bot uses the browser', async () => {
    const [home, server] = [computer('garden'), computer('shop')];
    await home.visit('/in');
    await server.visit('/');
    const { text } = await home.lending.send(
      home.projectId,
      server.lending.ask(server.projectId).code,
      at(),
      1,
    );
    await expect(server.lending.receive(server.projectId, text, true)).rejects.toThrow(
      'using the browser',
    );
    await quiet(server);
    // The same text still counts.
    expect(await server.lending.receive(server.projectId, text, true)).toHaveProperty('received');
  });

  it('is not for LAN devices, and sends nothing for a remote one', async () => {
    const home = computer('garden');
    const app = new Hono();
    app.onError((e, c) =>
      c.json({ error: e.message }, e instanceof TeamError ? (e.status as 400) : 400),
    );
    registerLendingRoutes(app, home.db, home.lending);
    const base = `/projects/${home.projectId}/lent-sign-ins`;
    const status = async (method: string, p: string, headers: Record<string, string>) =>
      (
        await app.request(p, {
          method,
          headers: { 'content-type': 'application/json', ...headers },
        })
      ).status;
    const lan = { [LAN_HEADER]: '1' };
    const remote = { ...lan, [REMOTE_HEADER]: '1' };
    for (const [method, p] of [
      ['GET', base],
      ['GET', `${base}/sites`],
      ['POST', `${base}/ask`],
      ['POST', `${base}/send`],
      ['POST', `${base}/receive`],
      ['DELETE', '/lent-sign-ins/1'],
    ] as const)
      expect(await status(method, p, lan)).toBe(403);
    expect(await status('GET', `${base}/sites`, remote)).toBe(403);
    expect(await status('POST', `${base}/send`, remote)).toBe(403);
    expect(await status('POST', `${base}/ask`, remote)).toBe(200);
    expect(readdirSync(home.dir)).not.toContain('bot-browser');
  });

  it('says so when no bot would find the sign-in', async () => {
    const home = computer('garden');
    const app = new Hono();
    app.onError((e, c) => c.json({ error: e.message }, (e as TeamError).status as 400));
    const browsers = [
      { id: null, name: '', usedBy: [] as string[] },
      { id: 4, name: 'Shop', usedBy: [] as string[] },
    ];
    registerLendingRoutes(app, home.db, home.lending, () => browsers);
    const post = async (what: string, body: object = {}) => {
      const res = await app.request(`/projects/${home.projectId}/lent-sign-ins/${what}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      return `${res.status} ${await res.text()}`;
    };
    expect(await post('ask')).toMatch(/^409 .*No bot here shares/);
    browsers[1]!.usedBy = ['Atlas'];
    expect(await post('ask')).toMatch(/^200/);
    // Only the profile has a bot.
    expect(await post('receive', { text: 'x' })).toMatch(/^409 .*No bot uses that browser/);
    expect(await post('receive', { text: 'x', profile: 5 })).toMatch(/^404 .*gone/);
    expect(await post('receive', { text: 'x', profile: 4 })).toMatch(/^400 .*not made for/);
  });
});
