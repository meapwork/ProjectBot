import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { normaliseCapture, PreviewCapture } from '../previewCapture.js';
import { PreviewStreams } from '../previewStream.js';
import { VaultKey } from '../vault/key.js';
import { accountRequests, browserArgs, findBrowser } from '../chromium.js';
import { BrowserEngine } from './engine.js';
import { preparePage } from './page.js';
import { botHome, BotBrowsers, profileHome, temporaryHome } from './service.js';

it('keeps the proxy on the bot browser and the 2x switches on the stream', () => {
  const bot = browserArgs('bot', {
    kind: 'bot',
    proxyPort: 8080,
    width: 1280,
    height: 800,
  });
  const stream = browserArgs('stream', { kind: 'stream' });
  const capture = browserArgs('capture', { kind: 'capture' });
  for (const args of [bot, stream, capture]) {
    expect(args.join(' ')).not.toMatch(/--remote-debugging-port|--no-sandbox/);
    expect(args).toContain('--deny-permission-prompts');
  }
  expect(bot).toEqual(
    expect.arrayContaining([
      '--proxy-server=http://127.0.0.1:8080',
      '--proxy-bypass-list=<-loopback>',
      '--disable-quic',
      '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
    ]),
  );
  expect(stream).toContain('--force-device-scale-factor=2');
  expect(stream).toContain('--disable-smooth-scrolling');
  expect([...bot, ...capture].join(' ')).not.toContain('force-device-scale-factor');
  expect([...stream, ...capture].join(' ')).not.toContain('proxy-server');
});

describe.skipIf(!findBrowser())('Preview over the private browser pipe', () => {
  const cleanup: (() => Promise<void> | void)[] = [];
  afterEach(async () => {
    for (const close of cleanup.splice(0).reverse()) await close();
  });

  function folder() {
    const root = mkdtempSync(path.join(os.tmpdir(), 'pb-engine-'));
    cleanup.push(() =>
      rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }),
    );
    return root;
  }

  async function serve(handler: http.RequestListener) {
    const server = http.createServer(handler);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    cleanup.push(() => {
      server.close();
      server.closeAllConnections();
    });
    return (server.address() as AddressInfo).port;
  }

  it('settles pending calls on a closed page without ending another tab', async () => {
    const engine = await BrowserEngine.launch(findBrowser()!, folder(), { kind: 'capture' });
    cleanup.push(() => engine.close());
    const first = await engine.createPage();
    const other = await engine.createPage();
    await first.session.send('Runtime.runIfWaitingForDebugger');
    await other.session.send('Runtime.runIfWaitingForDebugger');
    const pending = first.session.send('Runtime.evaluate', {
      expression: 'new Promise(() => {})',
      awaitPromise: true,
    });
    const settled = expect(pending).rejects.toThrow();
    await engine.closeTarget(first.id);
    await settled;
    expect(first.session.ended).toBe(true);
    expect(
      (await other.session.send('Runtime.evaluate', { expression: '1 + 1' })).result,
    ).toMatchObject({ value: 2 });
  });

  it('identifies ProjectBot on sign-in requests and leaves the redirect and page identity alone', async () => {
    const received = new Map<string, { agent: string; cookie?: string; data: string }>();
    const record = async (req: http.IncomingMessage) => {
      let data = '';
      for await (const part of req) data += part;
      received.set(req.url!, {
        agent: req.headers['user-agent']!,
        cookie: req.headers.cookie,
        data,
      });
    };
    const other = await serve(async (req, res) => {
      await record(req);
      res.end('Returned');
    });
    const provider = await serve(async (req, res) => {
      await record(req);
      if (req.url === '/blocked') return res.end('Should never arrive');
      if (req.url === '/submit') return res.end('OK');
      if (req.url === '/done') {
        res.writeHead(302, { location: `http://127.0.0.1:${other}/back` }).end();
        return;
      }
      res.setHeader('Set-Cookie', 'visit=yes; HttpOnly; Path=/');
      res.setHeader('Content-Type', 'text/html');
      res.end(`<script>fetch('/submit', { method: 'POST', body: navigator.userAgent })
        .then(() => location.assign('/done'))</script>`);
    });
    const origin = `http://127.0.0.1:${provider}`;
    expect(accountRequests.origin).toBe('https://accounts.google.com');
    expect(accountRequests.product).toMatch(/^ProjectBot\/\d+\.\d+\.\d+/);
    const engine = await BrowserEngine.launch(findBrowser()!, folder(), { kind: 'capture' });
    cleanup.push(() => engine.close());
    const page = await engine.createPage();
    await preparePage(page, {
      identify: { ...accountRequests, origin },
      document: (url) => !url.endsWith('/blocked'),
    });
    await page.session.send('Runtime.runIfWaitingForDebugger');
    await page.session.send('Page.navigate', { url: origin + '/login' });
    await vi.waitFor(() => expect(received.has('/back')).toBe(true), { timeout: 5000 });
    for (const path of ['/login', '/submit', '/done']) {
      expect(received.get(path)?.agent).toContain(accountRequests.product);
    }
    expect(received.get('/submit')?.cookie).toBe('visit=yes');
    expect(received.get('/submit')?.data).toBe(received.get('/back')?.agent);
    expect(received.get('/back')?.agent).not.toContain('ProjectBot/');
    await page.session.send('Page.navigate', { url: origin + '/blocked' });
    expect(received.has('/blocked')).toBe(false);
  });

  it('hands a cross-site sign-in popup to the owner and returns to the signed-in page', async () => {
    const requests: string[] = [];
    const port = await serve((req, res) => {
      requests.push(req.url!);
      res.setHeader('content-type', 'text/html');
      if (req.url === '/provider') {
        res.end(`<title>Sign in</title><form><input autofocus type="password"></form>
          <script>document.querySelector('form').onsubmit = event => {
            event.preventDefault();
            if (document.querySelector('input').value === 'test-only') {
              opener.postMessage('done', 'http://shop.test:${port}');
              close();
            }
          }</script>`);
      } else if (req.url === '/finish?code=sample-code&state=sample-state') {
        res.setHeader('set-cookie', 'signed=yes; Path=/; HttpOnly');
        res.end(`<title>Welcome</title><h1>Signed in</h1><p id="page"></p>
          <script>document.querySelector("p").textContent = location.href + " " + encodeURIComponent(location.href)</script>`);
      } else if (req.headers.cookie === 'signed=yes') {
        res.end('<title>Account</title><h1>Signed in</h1>');
      } else {
        res.end(`<title>Shop</title>
          <button onclick="window.open('http://id.test:${port}/provider')">Log in</button>
          <script>onmessage = e => {
            if (e.origin === 'http://id.test:${port}' && e.data === 'done')
              location.assign('/finish?code=sample-code&state=sample-state#access_token=sample-token');
          }</script>`);
      }
    });
    const resume = vi.fn();
    const sites = ['shop.test', 'id.test'];
    const bots = new BotBrowsers({
      dataDir: folder(),
      rules: () => ({ browser: 'listed', sites }),
      resume,
      proxy: {
        lookup: async (host) => (['shop.test', 'id.test'].includes(host) ? ['127.0.0.1'] : []),
        allow: (address, target) => address === '127.0.0.1' && target === port,
      },
    });
    cleanup.push(() => bots.close());
    const shop = `http://shop.test:${port}/`;
    const openLogin = async (threadId: number) => {
      const bot = bots.window({ projectId: 1, threadId });
      await bot.open(shop, false);
      // A sign-in can start from any tab, including the first of several.
      await bot.open(shop + 'other', true);
      const page = await bot.tab(1, false);
      const ref = /button "Log in" \[(e\d+)\]/.exec(page)![1]!;
      return bot.click(ref);
    };
    sites.pop();
    expect(await openLogin(1)).toContain('only shop.test');
    expect(requests).not.toContain('/provider');
    sites.push('id.test');
    expect(await openLogin(2)).toContain('Sign in');
    const bot = bots.find(2)!;
    expect(bot.state().tabs).toHaveLength(3);
    expect(bot.state().tabs[2]?.active).toBe(true);
    bot.askOwner('Sign in here', true);
    await bot.take('owner');
    const loginView = bot.state().inputId;
    await expect(bot.read({})).rejects.toThrow('owner is using');
    await expect(bot.picture64()).rejects.toThrow('owner is using');
    await bot.input([
      { type: 'text', text: 'test-only' },
      { type: 'key', kind: 'down', key: 'Enter', code: 'Enter', keyCode: 13, modifiers: 0 },
    ]);
    await vi.waitFor(
      () => {
        expect(bot.state().tabs).toHaveLength(2);
        expect(bot.state().tabs[0]?.active).toBe(true);
        expect(bot.state().title).toBe('Welcome');
      },
      { timeout: 5000 },
    );
    await expect(bot.input([{ type: 'text', text: 'too late' }], loginView)).rejects.toThrow(
      'page changed',
    );
    expect(resume).not.toHaveBeenCalled();
    await bot.take('bot');
    expect(resume).toHaveBeenCalledTimes(1);
    const result = await bot.read({});
    expect(JSON.stringify([result, bot.state(), resume.mock.calls])).not.toMatch(
      /test-only|sample-code|sample-state|sample-token/,
    );
    expect(result).toContain('Signed in');
    await expect(bot.picture64()).rejects.toThrow('sign-in');
    expect(await bots.window({ projectId: 1, threadId: 3 }).open(shop, false)).toContain(
      'Signed in',
    );
  });

  it('shares named sign-ins between threads, restores dedicated ones and forgets temporary sessions', async () => {
    const dataDir = folder();
    const key = new VaultKey(dataDir, false);
    const port = await serve((req, res) => {
      if (req.url === '/login')
        res.setHeader('Set-Cookie', [
          'session=yes; HttpOnly; Path=/',
          'saved=yes; Path=/; Max-Age=3600',
        ]);
      res.setHeader('content-type', 'text/html');
      res.end(`<h1>${req.headers.cookie ?? 'Guest'}</h1><p></p>
        <script>if(location.pathname === '/login') localStorage.setItem('active','Local session');
          document.querySelector('p').textContent = localStorage.getItem('active') || 'No storage';</script>`);
    });
    const browsers = new BotBrowsers({
      dataDir,
      key,
      rules: () => ({ browser: 'any', sites: [] }),
      resume: () => undefined,
      proxy: {
        lookup: async (host) => (host === 'shop.test' ? ['127.0.0.1'] : []),
        allow: (address, target) => address === '127.0.0.1' && target === port,
      },
    });
    cleanup.push(() => browsers.close());
    const visit = (threadId: number, home: string, login = false) =>
      browsers
        .window({ projectId: 1, threadId, home })
        .open(`http://shop.test:${port}/${login ? 'login' : ''}`, false);
    const shared = profileHome(3);
    const own = botHome(1);
    const guest = temporaryHome(1);
    expect(await visit(1, shared, true)).toContain('Guest');
    expect(await visit(2, shared)).toContain('session=yes');
    expect(await visit(1, own, true)).toContain('Guest');
    expect(await visit(1, guest)).toContain('No storage');
    await visit(1, guest, true);
    expect(await visit(1, guest)).toContain('session=yes');
    expect(await visit(2, shared)).toContain('Local session');
    await browsers.tidy();
    expect(existsSync(path.join(dataDir, 'bot-browser', guest, 'session.locked'))).toBe(false);
    // Start again while the old browser is still closing.
    const closed = browsers.closeThread(1);
    const fresh = await visit(1, guest);
    await closed;
    expect(fresh).toContain('Guest');
    expect(fresh).toContain('No storage');
    const restored = await visit(1, own);
    expect(restored).toContain('session=yes');
    expect(restored).toContain('saved=yes');
    expect(restored).toContain('Local session');
    expect(browsers.find(2)!.state().tabs).toHaveLength(1);
  });

  it('keeps website, streamed Preview and picker cookies separate even on the same test host', async () => {
    const dir = folder();
    const requests = new Map<string, string>();
    const port = await serve((req, res) => {
      const path = req.url!;
      requests.set(path, req.headers.cookie ?? '');
      res.setHeader('content-type', 'text/html');
      if (path === '/bot' || path === '/preview')
        res.setHeader('set-cookie', 'who=' + path.slice(1) + '; Path=/; HttpOnly');
      res.end('<title>Ready</title><p>Ready</p>');
    });
    const bots = new BotBrowsers({
      dataDir: dir,
      rules: () => ({ browser: 'any', sites: [] }),
      resume: () => undefined,
      proxy: { allow: (host, target) => host === '127.0.0.1' && target === port },
    });
    cleanup.push(() => bots.close());
    const bot = bots.window({ projectId: 1, threadId: 1 });
    const base = `http://127.0.0.1:${port}`;
    await bot.open(base + '/bot', false);
    const streams = new PreviewStreams(
      new PreviewCapture(dir, undefined, 'stream'),
      () => new Set(),
    );
    cleanup.push(() => streams.closeAll());
    const { id } = await streams.open({ port, width: 640, height: 400, path: '/preview' });
    await vi.waitFor(() => expect(streams.get(id).state.title).toBe('Ready'), { timeout: 5000 });
    expect(requests.get('/preview')).toBe('');
    await streams.navigate(id, { action: 'go', path: '/still-preview' });
    await vi.waitFor(() => expect(requests.get('/still-preview')).toBe('who=preview'));
    await streams.closeAll();
    expect(streams.count).toBe(0);
    const picker = new PreviewCapture(dir);
    cleanup.push(() => picker.close());
    await picker.capture({
      port,
      path: '/capture',
      width: 640,
      height: 400,
      scrollX: 0,
      scrollY: 0,
    });
    expect(requests.get('/capture')).toBe('');
    await bot.open(base + '/still-bot', false);
    expect(requests.get('/still-bot')).toBe('who=bot');
  });

  it('captures static HTML with scripts off, then renders a live page at 1x', async () => {
    const dir = folder();
    const requests: string[] = [];
    const port = await serve((req, res) => {
      requests.push(req.url!);
      res.setHeader('content-type', 'text/html');
      res.end('<div id="live" style="width:48px;height:32px">Live</div>');
    });
    const picker = new PreviewCapture(dir);
    cleanup.push(() => picker.close());
    const request = normaliseCapture(
      {
        port,
        path: '/',
        width: 680,
        height: 400,
        scrollX: 0,
        scrollY: 0,
        selector: '#live',
      },
      new Set(),
    );
    const shot = await picker.capture({
      ...request,
      selector: '#picked',
      html: '<div id="picked" style="width:25px;height:18px">Hi</div><script>document.body.remove()</script>',
    });
    expect(shot.png.subarray(1, 4).toString()).toBe('PNG');
    expect(shot.png.readUInt32BE(16)).toBe(680);
    expect(shot.element).toMatchObject({ width: 25, height: 18 });
    expect(requests).not.toContain('/');
    expect((await picker.capture(request)).element).toMatchObject({ width: 48, height: 32 });
    expect(requests).toContain('/');
    expect(
      existsSync(path.join(dir, 'capture-browser', `p${process.pid}`, 'DevToolsActivePort')),
    ).toBe(false);
  });

  it('delivers frames, types, and refuses a reserved subframe and an off-app redirect', async () => {
    const dir = folder();
    const forbidden: string[] = [];
    const other = await serve((req, res) => {
      forbidden.push(req.url!);
      res.end('Unexpected');
    });
    const port = await serve((req, res) => {
      const elsewhere = `http://127.0.0.1:${other}`;
      if (req.url === '/away')
        return res.writeHead(302, { location: elsewhere + '/redirect' }).end();
      res.setHeader('content-type', 'text/html');
      res.end(`<title>Example</title><input autofocus oninput="document.title=this.value">
        <iframe src="${elsewhere}/frame"></iframe><script>alert("ok")</script>`);
    });
    const browser = new PreviewCapture(dir, undefined, 'stream');
    const streams = new PreviewStreams(browser, () => new Set([other]));
    cleanup.push(() => browser.close());
    const { id } = await streams.open({ port, width: 640, height: 400, scale: 2 });
    cleanup.push(() => streams.close(id));
    const stream = streams.get(id);
    await vi.waitFor(
      () => {
        expect(stream.state.title).toBe('Example');
        expect(stream.frame?.length).toBeGreaterThan(100);
      },
      { timeout: 10_000 },
    );
    expect(
      existsSync(path.join(dir, 'stream-browser', `p${process.pid}`, 'DevToolsActivePort')),
    ).toBe(false);
    await streams.input(id, { events: [{ type: 'text', text: 'Typed' }] });
    await stream.refresh();
    expect(stream.state.title).toBe('Typed');
    await streams.navigate(id, { action: 'go', path: '/away' });
    await vi.waitFor(() => expect(stream.state.loading).toBe(false), { timeout: 5000 });
    expect(forbidden).toEqual([]);
    await streams.close(id);
    expect(streams.count).toBe(0);
  });
});
