import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ToolSignIn, ToolSignInInput } from '../../shared/toolServers.js';
import { issueBoardGrant } from '../boardMcp.js';
import { type Db, openDb } from '../db.js';
import { LAN_HEADER, REMOTE_HEADER } from '../fromOutside.js';
import { TeamError, type TeamService } from '../team/service.js';
import { SubagentTools } from './subagents.js';
import { VaultKey } from '../vault/key.js';
import { VaultKeys } from '../vault/keys.js';
import { acpServers, withToolServers } from './attach.js';
import { challengeIn, Reachable } from './oauth.js';
import { registerToolProxy } from './proxy.js';
import { registerToolServerRoutes } from './routes.js';
import { BACK_PAGE, CLIENT_PAGE, OWN_APPS, type OwnApp } from '../../shared/ownApp.js';
import { KNOWN_SERVICES, type KnownService, serviceAt } from '../../shared/toolCatalog.js';
import { ToolServers } from './service.js';
import { backPath, ownAppHere, SHORT_BACK, SignInFlow, SignInStore } from './signIns.js';
import type { ToolSuggestions } from './suggest.js';
import { start } from './webFixture.mjs';
import { handle as site } from '../../deploy/site/worker.mjs';

let dir = '';
let db: Db;
let mugs: Awaited<ReturnType<typeof start>>;
let servers: ToolServers;
let store: SignInStore;
let app: Hono;
let subagents: SubagentTools;
let port = 5480;
let listed: KnownService[] = [];
let ours: Record<string, OwnApp> = {};
let now = Date.now();
let token = '';

const input = (more: Partial<ToolSignInInput> = {}): ToolSignInInput => ({
  name: 'mugs',
  command: null,
  url: mugs.url,
  keys: [],
  signIn: true,
  usedBy: 'all',
  client: null,
  ...more,
});
const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  app.request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
const begin = async (more: Partial<ToolSignInInput> = {}, server = '') => {
  const res = await post(`/projects/1/tool-sign-in${server}`, input(more));
  const said = (await res.json()) as ToolSignIn & { error?: string };
  if (said.error) throw new Error(said.error);
  return said;
};
/** The owner allows it on the service's page, whose answer comes back to this app. */
const allow = async (page: string): Promise<URL> => {
  const res = await fetch(`${page}&yes=1`, { redirect: 'manual' });
  return new URL(res.headers.get('location')!);
};
const back = (url: URL) => app.request(url.pathname.replace('/api', '') + url.search);
const state = async (id: string) =>
  (await (await app.request(`/tool-sign-in/state/${id}`)).json()) as {
    state: string;
    why?: string;
  };
const signIn = async (more: Partial<ToolSignInInput> = {}, server = '') => {
  const { page, id } = await begin(more, server);
  const res = await back(await allow(page));
  return { page: await res.text(), ...(await state(id)) };
};
const call = async (tool = 'count_mugs', headers: Record<string, string> = {}, id = 1) => {
  const res = await post(
    `/tool-proxy/${id}`,
    { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: tool } },
    { authorization: `Bearer ${token}`, ...headers },
  );
  return { status: res.status, headers: res.headers, text: await res.text() };
};

beforeEach(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'pb-sign-'));
  mugs = await start();
  now = Date.now();
  port = 5480;
  listed = [];
  ours = {};
  db = openDb(':memory:');
  db.prepare("INSERT INTO projects (id, name, path, created_at) VALUES (1, 'shop', ?, '')").run(
    dir,
  );
  for (const id of [1, 2])
    db.prepare(
      `INSERT INTO team_agents (id, project_id, name, title, instructions, targets_json, created_at)
       VALUES (?, 1, ?, '', '', '[{"providerId":"claude"}]', '')`,
    ).run(id, `Bot ${id}`);
  db.prepare(
    `INSERT INTO agent_sessions (id, project_id, name, provider_id, command_json, cwd, created_at, started_at, log_path)
     VALUES (9, 1, 's', 'claude', '{}', '', '', '', 'log')`,
  ).run();
  token = issueBoardGrant(db, { kind: 'session', id: 9, logPath: 'log' });
  const key = new VaultKey(dir, false);
  store = new SignInStore(db, key, () => now);
  const address = () => new URL(`http://localhost:${port}`);
  servers = new ToolServers(db, new VaultKeys(db, key), () => dir, undefined, store, address);
  app = new Hono();
  app.onError((e, c) =>
    c.json({ error: e.message }, e instanceof TeamError ? (e.status as 400) : 400),
  );
  const flow = new SignInFlow(
    servers,
    store,
    address,
    () => now,
    listed,
    (key) => ours[key] ?? null,
  );
  subagents = new SubagentTools(db, servers);
  registerToolServerRoutes(app, db, servers, {} as ToolSuggestions, flow, subagents);
  const team = { botOfSession: (id: number) => (id === 9 ? { id: 1, project_id: 1 } : null) };
  registerToolProxy(app, db, team as unknown as TeamService, servers, store, subagents);
});
afterEach(async () => {
  await mugs.close();
  db.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

describe('signing in', () => {
  it('goes over the service’s page and saves the server once it answers', async () => {
    await expect(servers.save(1, null, input())).rejects.toThrow('asks for a sign-in');
    const { page, host, id } = await begin();
    expect(host).toBe(new URL(mugs.url).host);
    const asked = new URL(page).searchParams;
    expect(asked.get('code_challenge_method')).toBe('S256');
    expect(asked.get('resource')).toBe(mugs.url);
    expect(asked.get('scope')).toBe('mugs');
    expect(mugs.seen.registered[0]).toMatchObject({
      application_type: 'native',
      redirect_uris: ['http://localhost:5480/api/tool-sign-in/back'],
    });
    expect(await state(id)).toEqual({ state: 'waiting' });
    expect(servers.list(1)).toEqual([]);

    const answer = await allow(page);
    const said = await back(answer);
    expect(await said.text()).toContain('You are signed in');
    expect(await state(id)).toEqual({ state: 'done' });
    expect(servers.list(1)).toMatchObject([
      { name: 'mugs', signIn: 'ok', tools: ['count_mugs', 'break_mug', 'watch'] },
    ]);
    // The answer counts once.
    expect(await (await back(answer)).text()).toContain('did not work');
    // Nothing of it is readable, neither in the data nor for the client.
    const { sealed } = db.prepare('SELECT sealed FROM tool_sign_ins').get() as {
      sealed: Uint8Array;
    };
    expect(Buffer.from(sealed).toString('latin1')).not.toMatch(/access-|refresh-/);
    expect(JSON.stringify(servers.list(1))).not.toMatch(/access-|refresh-|client-/);
  });

  it('refuses an answer from another service, before it looks at the rest', async () => {
    const { page, id } = await begin();
    const answer = await allow(page);
    answer.searchParams.set('iss', 'https://evil.example');
    answer.searchParams.set('error', 'evil_words');
    const said = await (await back(answer)).text();
    expect(said).toContain('did not work');
    expect(said).not.toContain('evil');
    expect((await state(id)).why).toContain('did not come from');
    expect(mugs.seen.forms).toEqual([]);
    mugs.rules.iss = null;
    expect((await signIn()).why).toContain('did not come from');
    expect(servers.list(1)).toEqual([]);
  });

  it('refuses a sign-in that is unsafe, for another address, or inside this network', async () => {
    mugs.rules.methods = undefined;
    await expect(begin()).rejects.toThrow('PKCE');
    mugs.rules.methods = ['S256'];
    mugs.rules.resource = 'https://bank.example/mcp';
    await expect(begin()).rejects.toThrow('another address');
    mugs.rules.resource = undefined;
    mugs.rules.issuer = 'https://honest.example';
    await expect(begin()).rejects.toThrow('another name');
    const at = new URL(mugs.url).origin;
    mugs.rules.issuer = `${at}/else`;
    await expect(begin()).rejects.toThrow('another name');
    mugs.rules.issuer = undefined;
    mugs.rules.authority = 'http://10.0.0.1';
    await expect(begin()).rejects.toThrow('not safe');
    mugs.rules.authority = 'https://10.0.0.1';
    await expect(begin()).rejects.toThrow('into this computer or its network');
    // A server on the internet may not send this app to itself.
    const outside = new Reachable('https://mcp.example.com/mcp');
    expect(() => outside.check('http://localhost:5480/api')).toThrow('not safe');
    await expect(outside.ask('https://localhost:5480/')).rejects.toThrow('into this computer');
    await expect(outside.ask('https://[::1]/')).rejects.toThrow('into this computer');
    expect(mugs.seen.registered).toEqual([]);
    // Only a slash at the end is the same place, as Google's servers and Google itself have it.
    mugs.rules.authority = `${at}/`;
    expect((await begin()).host).toBe(new URL(at).host);
  });

  it('takes an app registered by hand where the service wants that', async () => {
    mugs.rules.register = false;
    await expect(begin()).rejects.toThrow('localhost:5480/api/tool-sign-in/back');
    expect((await signIn({ client: { id: 'mine', secret: 'made-up' } })).state).toBe('done');
    expect(mugs.seen.forms[0]).toMatchObject({ client_id: 'mine', client_secret: 'made-up' });
    // Asked for once: the next sign-in there uses it again.
    expect((await signIn({}, '/1')).state).toBe('done');
    expect(mugs.seen.forms.at(-1)).toMatchObject({ client_id: 'mine', client_secret: 'made-up' });
  });

  it('says which program asks, and returns under the short name where a vendor registers no other', async () => {
    // A vendor that takes neither address still gets the form for a client of one's own.
    mugs.rules.paths = ['/elsewhere'];
    await expect(begin()).rejects.toThrow('localhost:5480/api/tool-sign-in/back and fill in');
    expect(mugs.seen.agents).toEqual(['ProjectBot', 'ProjectBot']);
    mugs.rules.paths = ['/callback', SHORT_BACK];
    // Dropbox and IFTTT say no with a 403 and words of their own.
    mugs.rules.refusal = 403;
    const { page, id } = await begin();
    expect(mugs.seen.registered.map((r) => r.redirect_uris)).toEqual([
      ['http://localhost:5480/oauth/callback'],
    ]);
    const answer = await allow(page);
    expect(answer.pathname).toBe(SHORT_BACK);
    // The server puts the long name back before the app sees the request (server/index.ts).
    const long = backPath(answer.pathname + answer.search)!;
    expect(long.startsWith('/api/tool-sign-in/back?code=')).toBe(true);
    expect(await (await app.request(long.replace('/api', ''))).text()).toContain('signed in');
    expect(await state(id)).toEqual({ state: 'done' });
    // The token was asked for with the address the vendor registered.
    expect(mugs.seen.forms.at(-1)!.redirect_uri).toBe('http://localhost:5480/oauth/callback');
    // Only that one path, whole: nothing else of the app answers under another name.
    for (const other of ['/oauth/callback/x', '/oauth/callbacks', '/oauth', '/', undefined])
      expect(backPath(other)).toBe(other);
    expect(backPath(SHORT_BACK)).toBe('/api/tool-sign-in/back');
  });

  it('uses what was registered once for the other apps of the same vendor, and asks for no more than listed', async () => {
    mugs.rules.register = false;
    const setup = { key: 'shop', whose: 'Shop', page: '', steps: [], secret: true };
    const one = (name: string, url: string, key = 'shop') =>
      ({ name, url, scopes: ['mugs'], setup: { ...setup, key } }) as unknown as KnownService;
    const other = `${mugs.url}?plates=1`;
    const apart = `${mugs.url}?apart=1`;
    listed.push(one('mugs', mugs.url), one('plates', other), one('apart', apart, 'else'));
    const setups = async () => (await app.request('/tool-sign-in/setups')).json();
    expect(await setups()).toEqual({
      address: 'http://localhost:5480/api/tool-sign-in/back',
      ready: [],
      ours: [],
    });
    mugs.rules.scope = 'mugs everything';
    const { page } = await begin({ client: { id: 'mine', secret: 'made-up' } });
    expect(new URL(page).searchParams.get('scope')).toBe('mugs');
    await back(await allow(page));
    expect(await setups()).toMatchObject({ ready: ['shop'] });
    const next = new URL((await begin({ name: 'plates', url: other })).page);
    expect(next.searchParams.get('client_id')).toBe('mine');
    // One with a setup of its own, and one that is not in the list, get nothing.
    for (const url of [apart, `${mugs.url}?who=1`])
      await expect(begin({ name: 'x', url })).rejects.toThrow('fill in its client ID');
  });

  it('signs in with ProjectBot’s own app where there is one, and exchanges the code where its secret is', async () => {
    mugs.rules.register = false;
    const setup = { key: 'shop', whose: 'Shop', page: '', steps: [], secret: true };
    listed.push({
      name: 'mugs',
      url: mugs.url,
      scopes: ['mugs'],
      setup,
    } as unknown as KnownService);
    const at = new URL(mugs.url).origin;
    // The fixture's own token address stands in for the place that adds the secret.
    ours.shop = { clientId: 'projectbot', issuer: at, exchange: `${at}/token`, scopes: ['mugs'] };
    expect(await (await app.request('/tool-sign-in/setups')).json()).toMatchObject({
      ready: [],
      ours: ['shop'],
    });
    // A place that is not ready sends nobody to the service, and the form opens for the owner's own client.
    Object.assign(mugs.rules, { ready: false });
    await expect(begin()).rejects.toThrow(
      'cannot be reached just now. Try again later, or fill in a client ID',
    );
    Object.assign(mugs.rules, { ready: true });
    const { page } = await begin();
    expect(new URL(page).searchParams.get('client_id')).toBe('projectbot');
    await back(await allow(page));
    expect(mugs.seen.forms[0]).toMatchObject({
      client_id: 'projectbot',
      grant_type: 'authorization_code',
    });
    expect(mugs.seen.forms[0]).not.toHaveProperty('client_secret');
    // It is not what the owner made, so nothing is "ready", and a renewal goes the same way.
    expect(await (await app.request('/tool-sign-in/setups')).json()).toMatchObject({ ready: [] });
    mugs.expireAll();
    now += 3_700_000;
    expect((await call()).text).toContain('7319 mugs');
    expect(mugs.seen.forms.at(-1)).toMatchObject({
      client_id: 'projectbot',
      grant_type: 'refresh_token',
    });

    // What the owner registered there goes first, and a service of another vendor never gets the app.
    expect((await signIn({ client: { id: 'mine', secret: 'made-up' } }, '/1')).state).toBe('done');
    expect(new URL((await begin({}, '/1')).page).searchParams.get('client_id')).toBe('mine');
    ours.shop = { ...ours.shop, issuer: 'https://accounts.example' };
    store.forget(1);
    await expect(begin({}, '/1')).rejects.toThrow('fill in its client ID');
  });

  it('returns over ProjectBot’s page for a vendor that takes one fixed address, with this computer’s port in the state', async () => {
    mugs.rules.register = false;
    const setup = { key: 'shop', whose: 'Shop', page: '', steps: [], secret: true };
    listed.push({
      name: 'mugs',
      url: mugs.url,
      scopes: ['mugs'],
      setup,
    } as unknown as KnownService);
    const at = new URL(mugs.url).origin;
    const page = 'https://projectbot.example/oauth/back';
    ours.shop = {
      clientId: 'projectbot',
      issuer: at,
      exchange: `${at}/token`,
      scopes: ['mugs'],
      back: page,
    };
    const began = await begin();
    const asked = new URL(began.page).searchParams;
    expect(asked.get('redirect_uri')).toBe(page);
    expect(asked.get('state')).toMatch(new RegExp(`^${port}\\.[\\w-]{43}$`));
    // The service answers to that page, which sends the browser on to this computer.
    const there = await allow(began.page);
    expect(there.origin + there.pathname).toBe(page);
    const on: Response = await site(new Request(there), {
      ASSETS: { fetch: async () => new Response('') },
    });
    const here = new URL(on.headers.get('Location')!);
    expect(here.origin).toBe(`http://localhost:${port}`);
    await back(here);
    expect((await state(began.id)).state).toBe('done');
    expect(mugs.seen.forms[0]).toMatchObject({ client_id: 'projectbot', redirect_uri: page });
    // The owner's own client returns to this computer as before.
    const own = new URL((await begin({ client: { id: 'mine', secret: 'made-up' } }, '/1')).page);
    expect(own.searchParams.get('redirect_uri')).toBe(
      `http://localhost:${port}/api/tool-sign-in/back`,
    );
    expect(own.searchParams.get('state')).not.toContain('.');
  });

  it('names itself by the address of its page where a vendor registers nobody and reads that instead', async () => {
    mugs.rules.register = false;
    await expect(begin()).rejects.toThrow('lets in only apps it knows');
    mugs.rules.named = true;
    const began = await begin();
    const asked = new URL(began.page).searchParams;
    expect(asked.get('client_id')).toBe(CLIENT_PAGE);
    expect(asked.get('redirect_uri')).toBe(BACK_PAGE);
    expect(asked.get('state')).toMatch(new RegExp(`^${port}\\.[\\w-]{43}$`));
    const there = await allow(began.page);
    const on: Response = await site(new Request(there), {
      ASSETS: { fetch: async () => new Response('') },
    });
    await back(new URL(on.headers.get('Location')!));
    expect((await state(began.id)).state).toBe('done');
    expect(mugs.seen.forms[0]).toMatchObject({ client_id: CLIENT_PAGE, redirect_uri: BACK_PAGE });
    expect(mugs.seen.forms[0]).not.toHaveProperty('client_secret');
    // What the site publishes says the same name and return address, and no secret.
    const doc = JSON.parse(readFileSync('deploy/site/public/oauth/client.json', 'utf8')) as Record<
      string,
      unknown
    >;
    expect(doc).toMatchObject({
      client_id: CLIENT_PAGE,
      redirect_uris: [BACK_PAGE],
      token_endpoint_auth_method: 'none',
    });
    // A vendor that registers apps is still asked to, even when it would read the page too.
    mugs.rules.register = true;
    expect(new URL((await begin({}, '/1')).page).searchParams.get('client_id')).toBe('client-1');
  });

  it('asks with ProjectBot’s own app only for what the vendor checked it for', async () => {
    mugs.rules.register = false;
    const setup = { key: 'shop', whose: 'Shop', page: '', steps: [], secret: true };
    listed.push({
      name: 'mugs',
      url: mugs.url,
      scopes: ['mugs', 'plates'],
      setup,
    } as unknown as KnownService);
    const at = new URL(mugs.url).origin;
    ours.shop = { clientId: 'projectbot', issuer: at, exchange: null, scopes: ['mugs'] };
    const { page } = await begin();
    expect(new URL(page).searchParams.get('scope')).toBe('mugs');
    await back(await allow(page));
    // Without a place for a secret the code goes to the service itself.
    expect(mugs.seen.forms[0]).toMatchObject({ client_id: 'projectbot' });
    expect((await call('break_mug')).status).toBe(200);
    await expect(begin({}, '/1')).rejects.toThrow('client ID of your own');
  });

  it('has an app of its own only where its client ID is known, and for every right its services list', () => {
    expect(ownAppHere('google', {})).toEqual(OWN_APPS.google!.clientId ? OWN_APPS.google : null);
    const tried = ownAppHere('google', {
      PROJECTBOT_GOOGLE_CLIENT_ID: ' made-up.apps.example ',
      PROJECTBOT_GOOGLE_EXCHANGE: 'none',
    });
    expect(tried).toMatchObject({ clientId: 'made-up.apps.example', exchange: null });
    expect(ownAppHere('slack', { PROJECTBOT_SLACK_CLIENT_ID: 'x' })).toBeNull();
    for (const [key, own] of Object.entries(OWN_APPS))
      for (const s of KNOWN_SERVICES.filter((s) => s.setup?.key === key)) {
        // Google's servers offer every right they have, so each service there has to say what it asks for.
        if (own.issuer === 'https://accounts.google.com') expect(s.scopes, s.name).toBeTruthy();
        expect(own.scopes, s.name).toEqual(expect.arrayContaining(s.scopes ?? []));
      }
    // The app keeps "https://mcp.hubspot.com" as "https://mcp.hubspot.com/": a service is found either way,
    // or HubSpot would be asked for a client of one's own although ProjectBot has one.
    for (const s of KNOWN_SERVICES) expect(serviceAt(new URL(s.url).href), s.name).toBe(s);
  });

  it('says so when the owner refused or took too long, and is forgotten when cancelled', async () => {
    const no = await begin();
    const url = new URL(await allow(no.page));
    url.searchParams.delete('code');
    url.searchParams.set('error', 'access_denied');
    await back(url);
    expect((await state(no.id)).why).toContain('did not allow');
    const late = await begin();
    const answer = await allow(late.page);
    now += 11 * 60_000;
    await back(answer);
    expect((await state(late.id)).why).toContain('too long');
    const gone = await begin();
    await app.request(`/tool-sign-in/state/${gone.id}`, { method: 'DELETE' });
    await back(await allow(gone.page));
    expect(servers.list(1)).toEqual([]);
  });

  it('reads what a server says about its sign-in', () => {
    expect(
      challengeIn('Basic realm="x", Bearer error="a", resource_metadata="https://a/b", scope=mugs'),
    ).toEqual({ metadata: 'https://a/b', scope: 'mugs', error: 'a' });
    expect(challengeIn(null)).toEqual({ metadata: null, scope: null, error: null });
  });
});

describe('a bot that uses it', () => {
  it('gets the tools through this app and never the sign-in', async () => {
    await signIn();
    const attached = await servers.attached(1, 1);
    expect(attached).toEqual([
      {
        name: 'mugs',
        url: 'http://127.0.0.1:5480/api/tool-proxy/1',
        variable: 'PM_BOARD_TOKEN',
        through: 'http://127.0.0.1:5480/api/tool-proxy/1',
      },
    ]);
    for (const cli of ['claude', 'codex'])
      expect(withToolServers(cli, [cli], attached).join(' ')).not.toMatch(/access-|refresh-/);

    const got = await call('count_mugs', { 'mcp-method': 'tools/call', cookie: 'a=b' });
    expect(got.text).toContain('7319');
    const seen = mugs.seen.headers.at(-1)!;
    expect(JSON.stringify(seen)).not.toContain(token);
    expect(seen.cookie).toBeUndefined();
    expect(seen['mcp-method']).toBe('tools/call');
    // After a start on another port its CLI must hear of the new address.
    const before = servers.mark(1, 1);
    port = 5481;
    expect(servers.mark(1, 1)).not.toBe(before);
  });

  it('reaches a server with a key of the vault the same way', async () => {
    const seen: (string | undefined)[] = [];
    let right = 'Bearer made-up';
    const web = http.createServer((req, res) => {
      let body = '';
      req.on('data', (d) => (body += d));
      req.on('end', () => {
        seen.push(req.headers.authorization);
        const { id, method } = JSON.parse(body) as { id?: number; method: string };
        if (req.headers.authorization !== right) return void res.writeHead(401).end();
        const result = method === 'tools/list' ? { tools: [{ name: 'count' }] } : { text: '412' };
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id, result }));
      });
    });
    await new Promise<void>((done) => web.listen(0, '127.0.0.1', done));
    try {
      const keys = new VaultKeys(db, new VaultKey(dir, false));
      const save = (usedBy: number[]) => ({ name: 'Cups', variable: 'CUPS_KEY', usedBy });
      const { id } = await keys.save(1, null, { ...save([1]), value: 'made-up' });
      const url = `http://127.0.0.1:${(web.address() as AddressInfo).port}/mcp`;
      const cups = await servers.save(1, null, {
        ...{ name: 'cups', command: null, url, keys: [id], signIn: false, usedBy: 'all' },
      });
      const [attached] = await servers.attached(1, 1);
      expect(attached).toMatchObject({ url, variable: 'CUPS_KEY' });
      expect(JSON.stringify(acpServers([attached!], token))).not.toMatch(/made-up|CUPS_KEY/);
      expect((await call('count', {}, cups.id)).text).toContain('412');
      expect(seen.at(-1)).toBe('Bearer made-up');
      right = 'another';
      const refused = await call('count', {}, cups.id);
      expect(refused.status).toBe(200);
      expect(refused.text).toContain('check it in the vault');
      // The bot may not use the key any more, so it may not use the server.
      await keys.save(1, id, { ...save([2]), value: null });
      const calls = seen.length;
      expect((await call('count', {}, cups.id)).text).toContain('no longer lets you');
      expect(seen).toHaveLength(calls);
    } finally {
      web.close();
    }
  });

  it('sends a key in the header the owner named for it, and never as a bearer token', async () => {
    const seen: http.IncomingHttpHeaders[] = [];
    const web = http.createServer((req, res) => {
      let body = '';
      req.on('data', (part) => (body += part));
      req.on('end', () => {
        seen.push(req.headers);
        const { id, method } = JSON.parse(body) as { id?: number; method: string };
        if (req.headers['x-cups-key'] !== 'made-up') return void res.writeHead(401).end();
        const result = method === 'tools/list' ? { tools: [{ name: 'count' }] } : { text: '412' };
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id, result }));
      });
    });
    await new Promise<void>((done) => web.listen(0, '127.0.0.1', done));
    try {
      const keys = new VaultKeys(db, new VaultKey(dir, false));
      const { id } = await keys.save(1, null, {
        ...{ name: 'Cups', variable: 'CUPS_KEY', usedBy: [1], value: 'made-up' },
      });
      const url = `http://127.0.0.1:${(web.address() as AddressInfo).port}/mcp`;
      const saved = await post('/projects/1/tool-servers', {
        ...{ name: 'cups', command: null, url, keys: [id], usedBy: 'all' },
        keyHeader: 'X-Cups-Key',
      });
      const cups = (await saved.json()) as { id: number; keyHeader: string };
      expect(cups.keyHeader).toBe('X-Cups-Key');
      // The bot's CLI gets this app's address and its own token: neither the key nor the header's name.
      const [attached] = await servers.attached(1, 1);
      expect(attached).toMatchObject({
        url: `http://127.0.0.1:5480/api/tool-proxy/${cups.id}`,
        variable: 'PM_BOARD_TOKEN',
      });
      const command = withToolServers('claude', ['claude'], [attached!]).join(' ');
      expect(command).not.toMatch(/made-up|CUPS_KEY|X-Cups-Key/i);
      expect((await call('count', {}, cups.id)).text).toContain('412');
      expect(seen.at(-1)).toMatchObject({ 'x-cups-key': 'made-up' });
      expect(seen.every((h) => h.authorization === undefined)).toBe(true);
    } finally {
      web.close();
    }
  });

  it('is asked for on every call: its session, its rules and where it comes from', async () => {
    await signIn();
    expect((await call('count_mugs', { authorization: 'Bearer nonsense' })).status).toBe(403);
    for (const mark of [LAN_HEADER, REMOTE_HEADER])
      expect((await call('count_mugs', { [mark]: '1' })).status).toBe(403);
    const seen = mugs.seen.headers.length;
    db.prepare("UPDATE tool_servers SET used_by_json = '[2]'").run();
    expect((await call()).text).toContain('no longer lets you');
    db.prepare('UPDATE tool_servers SET used_by_json = \'"all"\'').run();
    db.prepare('UPDATE team_agents SET rules_json = \'{"work":"read"}\'').run();
    expect((await call()).text).toContain('no longer lets you');
    expect(mugs.seen.headers.length).toBe(seen);
    db.prepare('UPDATE team_agents SET rules_json = NULL').run();
    db.prepare("UPDATE agent_sessions SET log_path = 'another'").run();
    expect((await call()).status).toBe(403);
  });

  it('renews it once for calls at the same time, before and after it ran out', async () => {
    await signIn();
    now += 3600_000 - 30_000;
    const all = await Promise.all([call(), call(), call()]);
    for (const { text } of all) expect(text).toContain('7319');
    expect(mugs.seen.renewals).toBe(1);
    // The service ended it early.
    mugs.expireAll();
    expect((await Promise.all([call(), call()])).every((r) => r.text.includes('7319'))).toBe(true);
    expect(mugs.seen.renewals).toBe(2);
    expect(mugs.seen.forms.at(-1)).toMatchObject({ resource: mugs.url, client_id: 'client-1' });
  });

  it('says that the sign-in ended, never with a 401, and works again after a new one', async () => {
    await signIn();
    mugs.endAll();
    const said = await call();
    expect(said.status).toBe(200);
    expect(said.headers.get('www-authenticate')).toBeNull();
    expect(JSON.parse(said.text)).toMatchObject({
      id: 5,
      error: { message: expect.stringContaining('sign in again') as string },
    });
    expect(servers.list(1)[0]!.signIn).toBe('ended');
    expect(servers.names(1, 1)[0]).toContain('until the owner signs in again');
    const mark = servers.mark(1, 1);
    expect((await signIn({}, '/1')).state).toBe('done');
    expect(servers.list(1)).toMatchObject([{ id: 1, signIn: 'ok' }]);
    // A CLI that started in between had given the server up, so it starts again.
    expect(servers.mark(1, 1)).not.toBe(mark);
    expect((await call()).text).toContain('7319');
  });

  it.each([
    ['invalid_client', 401, 'ended'],
    ['invalid_client', 200, 'ended'],
    ['temporarily_unavailable', 400, 'ok'],
    ['invalid_client', 503, 'ok'],
  ])('takes %s with status %i as %s', async (error, status, state) => {
    await signIn();
    now += 3600_000;
    mugs.rules.refuse = { error, status };
    await call();
    expect(servers.list(1)[0]!.signIn).toBe(state);
  });

  it('goes on with the old one while it is good, and does not try a renewal again on every call', async () => {
    await signIn();
    now += 3600_000 - 30_000;
    mugs.rules.refuse = { error: 'temporarily_unavailable', status: 503 };
    const before = mugs.seen.forms.length;
    expect((await call()).text).toContain('7319');
    expect((await call()).text).toContain('7319');
    expect(mugs.seen.forms.length).toBe(before + 1);
    // Now it has run out, and the reason comes at once.
    now += 29_999;
    expect((await call()).text).toContain('7319');
    now += 1;
    expect((await call()).text).toContain('Try again later');
    expect(mugs.seen.forms.length).toBe(before + 2);
    expect((await call()).text).toContain('Try again later');
    expect(mugs.seen.forms.length).toBe(before + 2);
    // A new sign-in does not wait for the old one's half minute.
    mugs.rules.refuse = null;
    expect((await signIn({}, '/1')).state).toBe('done');
    expect((await call()).text).toContain('7319');
  });

  it('keeps it when the service only did not answer', async () => {
    await signIn();
    now += 3600_000;
    await mugs.close();
    expect((await call()).text).toContain('Try again later');
    expect(servers.list(1)[0]!.signIn).toBe('ok');
  });

  it('lets a subagent’s run use the ticked tools, only while it lasts', async () => {
    await signIn();
    db.prepare(
      `INSERT INTO specialists (id, project_id, name, purpose, instructions, access, timeout_minutes, targets, rotation,
         created_at, updated_at) VALUES (4, NULL, 'Packer', '', '', 'edit', 5, '[{"providerId":"codex"}]', 'in-order', '', '')`,
    ).run();
    const tick = (tools: string[]) =>
      app.request('/projects/1/tool-servers/1/subagents/4', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ tools }),
      });
    expect((await tick(['no_such_tool'])).status).toBe(400);
    expect((await tick(['count_mugs'])).status).toBe(200);
    const run = (await subagents.forRun({
      specialistId: 4,
      projectId: 1,
      bot: 1,
    }))!;
    expect(run.servers[0]!.server).toEqual({
      name: 'mugs',
      url: 'http://127.0.0.1:5480/api/tool-proxy/1',
      variable: 'PB_RUN_TOKEN',
    });
    const as = { authorization: `Bearer ${run.env.PB_RUN_TOKEN}` };
    expect((await call('count_mugs', as)).text).toContain('7319');
    expect((await call('break_mug', as)).text).toContain('does not let you use this tool');
    await call('count_mugs', { ...as, 'mcp-method': 'tools/call', 'mcp-name': 'break_mug' });
    expect(mugs.seen.headers.at(-1)).toMatchObject({ 'mcp-name': 'count_mugs' });
    const both = (first: string) =>
      post(
        '/tool-proxy/1',
        ['count_mugs', first].map((name, id) => ({ id, method: 'tools/call', params: { name } })),
        as,
      );
    const seen = mugs.seen.headers.length;
    await both('break_mug');
    await post('/tool-proxy/1', { id: 1, method: 'resources/read' }, as);
    expect(mugs.seen.headers.length).toBe(seen);
    // Taken away while it runs.
    await tick([]);
    expect((await call('count_mugs', as)).text).toContain('does not let you');
    await tick(['count_mugs']);
    expect((await call('count_mugs', as)).text).toContain('7319');
    db.prepare("UPDATE tool_servers SET used_by_json = '[2]'").run();
    expect((await call('count_mugs', as)).text).toContain('no longer lets you');
    db.prepare("UPDATE tool_servers SET used_by_json = '[1]'").run();
    run.end();
    expect((await call('count_mugs', as)).status).toBe(403);
  });

  it('asks for a missing right with the next sign-in', async () => {
    await signIn();
    expect((await call('break_mug')).text).toContain('does not allow this');
    expect(servers.list(1)[0]!.signIn).toBe('lacks');
    expect((await call()).text).toContain('7319');
    const { page } = await begin({}, '/1');
    expect(new URL(page).searchParams.get('scope')).toBe('mugs hammer');
    await back(await allow(page));
    expect(servers.list(1)[0]!.signIn).toBe('ok');
  });

  it('passes a stream on as it comes, and ends it there when the bot stops', async () => {
    await signIn();
    const stop = new AbortController();
    const res = await app.request('/tool-proxy/1', {
      method: 'POST',
      signal: stop.signal,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"watch"}}',
    });
    const reader = res.body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toContain('progress');
    expect(mugs.seen.ended).toBe(0);
    stop.abort();
    await expect.poll(() => mugs.seen.ended).toBe(1);
  });

  it('loses it with another address or a key', async () => {
    await signIn();
    const other = await start();
    try {
      await expect(servers.save(1, 1, input({ url: other.url }))).rejects.toThrow('sign-in');
      expect(servers.list(1)[0]!.signIn).toBe('ok');
      expect((await signIn({ url: other.url }, '/1')).state).toBe('done');
      expect(servers.list(1)).toMatchObject([{ url: other.url, signIn: 'ok' }]);
    } finally {
      await other.close();
    }
    // Half of it is never saved: the new address with the old sign-in.
    const keep = store.keep.bind(store);
    store.keep = () => {
      throw new Error('disk full');
    };
    expect((await signIn({ url: mugs.url }, '/1')).state).toBe('failed');
    expect(servers.list(1)).toMatchObject([{ url: other.url, signIn: 'ok' }]);
    store.keep = keep;
    // An address moved by any other way does not get it either.
    db.prepare('UPDATE tool_servers SET url = ?').run(mugs.url);
    const seen = mugs.seen.headers.length;
    await call();
    expect(mugs.seen.headers.length).toBe(seen);
    // It is not wanted any more, but the server still asks for one.
    await expect(servers.save(1, 1, input({ signIn: false }))).rejects.toThrow('sign-in');
    servers.remove(1);
    expect(db.prepare('SELECT COUNT(*) AS n FROM tool_sign_ins').get()).toEqual({ n: 0 });
  });

  it('saves one OAuth sign-in across additional projects when alsoProjects is given', async () => {
    db.prepare(
      `INSERT INTO projects (id, name, path, created_at) VALUES (2, 'Shop', ?, '2026-01-01T00:00:00Z')`,
    ).run(path.join(dir, 'shop'));
    expect((await signIn({ alsoProjects: [2] })).state).toBe('done');
    expect(servers.list(1)).toMatchObject([{ name: 'mugs', signIn: 'ok', usedBy: 'all' }]);
    expect(servers.list(2)).toMatchObject([{ name: 'mugs', signIn: 'ok', usedBy: 'all' }]);
  });

  it('reconciles project scope for an existing OAuth app without re-signing in', async () => {
    db.prepare(
      `INSERT INTO projects (id, name, path, created_at) VALUES (2, 'Shop', ?, '2026-01-01T00:00:00Z')`,
    ).run(path.join(dir, 'shop'));
    expect((await signIn()).state).toBe('done');
    expect(servers.list(1)).toHaveLength(1);
    expect(servers.list(2)).toHaveLength(0);

    const expanded = await app.request('/projects/1/tool-servers/1/projects', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projects: [1, 2] }),
    });
    expect(expanded.status).toBe(200);
    expect(servers.list(2)).toMatchObject([{ name: 'mugs', signIn: 'ok', usedBy: 'all' }]);

    const narrowed = await app.request('/projects/1/tool-servers/1/projects', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projects: [2] }),
    });
    expect(narrowed.status).toBe(200);
    expect(servers.list(1)).toHaveLength(0);
    expect(servers.list(2)).toMatchObject([{ name: 'mugs', signIn: 'ok' }]);
  });
});
