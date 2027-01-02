import http from 'node:http';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { BrowserFrame } from '../../shared/browser.js';
import { openDb } from '../db.js';
import { findBrowser } from '../chromium.js';
import { RealtimeService } from '../realtime/service.js';
import { VaultKey } from '../vault/key.js';
import { botHome, BotBrowsers } from './service.js';
import { PipeSession } from './pipe.js';
import { siteName, whyNot } from './sites.js';
import { changesOf, pageOf, snapshotLines, type AxNode } from './snapshot.js';
import { callBrowserTool } from './tools.js';
import { BotWindow, Known } from './window.js';

describe('which sites', () => {
  it('takes a site the way people write it', () => {
    expect(siteName('https://www.Shop.com/a?b')).toBe('shop.com');
    expect(siteName('*.shop.com')).toBe('shop.com');
    expect(siteName('bücher.de')).toBe('xn--bcher-kva.de');
    for (const bad of ['', 'shop', 'a b.com', 'http://']) expect(siteName(bad)).toBeNull();
  });
  it('keeps to the list, and to web pages', () => {
    const listed = { browser: 'listed' as const, sites: ['shop.com'] };
    expect(whyNot('https://shop.com/', listed)).toBeNull();
    expect(whyNot('https://a.shop.com/', listed)).toBeNull();
    expect(whyNot('https://notshop.com/', listed)).toContain('only shop.com');
    expect(whyNot('https://shop.com.evil.com/', listed)).toContain('evil.com');
    const any = { browser: 'any' as const, sites: [] };
    expect(whyNot('https://x.com/', any)).toBeNull();
    for (const url of ['file:///C:/a', 'chrome://settings', 'https://me:pw@x.com', 'javascript:1'])
      expect(whyNot(url, any)).toBeTruthy();
    expect(whyNot('https://x.com/', { ...any, browser: 'off' })).toContain('not given');
  });
});

describe('a page in words', () => {
  const node = (id: string, role: string, name = '', more: Partial<AxNode> = {}): AxNode => ({
    nodeId: id,
    role: { value: role },
    name: { value: name },
    backendDOMNodeId: Number(id),
    ...more,
  });
  it('keeps what matters and says each thing once', () => {
    const lines = snapshotLines(
      [
        node('1', 'RootWebArea', 'Shop', { childIds: ['2', '4', '6'] }),
        node('2', 'heading', 'Prices', {
          parentId: '1',
          childIds: ['3'],
          properties: [{ name: 'level', value: { value: 1 } }],
        }),
        node('3', 'StaticText', 'Prices', { parentId: '2' }),
        node('4', 'generic', '', { parentId: '1', childIds: ['5'] }),
        node('5', 'link', 'Buy', { parentId: '4' }),
        node('6', 'StaticText', 'From 9 euro', { parentId: '1' }),
      ],
      new Set(),
      (id) => `e${id}`,
    );
    expect(lines).toEqual(['- heading "Prices" level 1', '- link "Buy" [e5]', 'From 9 euro']);
  });
  it('gives long pages in parts, and finds words', () => {
    const lines = Array.from({ length: 50 }, (_, i) => `line ${i + 1}`);
    expect(pageOf(lines, { chars: 40 })).toContain('from: 6');
    expect(pageOf(lines, { from: 49, chars: 40 })).toBe('line 49\nline 50');
    expect(pageOf(lines, { find: 'LINE 50', chars: 40 })).toBe('50: line 50');
    expect(pageOf(lines, { find: 'nope', chars: 40 })).toContain('Nothing');
  });
});

it('tells what changed on a page', () => {
  const page = ['- heading "Cart"', '  - item "Mug"', '  - item "Mug"', 'Total 24'];
  expect(changesOf(page, page, 500)).toBe('Nothing on it changed.');
  expect(changesOf(page, ['- heading "Cart"', '  - item "Mug"', 'Total 12'], 500)).toBe(
    'New or different, with the line number:\n3: Total 12\nNo longer there:\n- item "Mug"\nTotal 24',
  );
  expect(changesOf(page, ['Something else'], 20)).toBeNull();
});

const PAGES: Record<string, string> = {
  '/': `<title>Shop</title><h1>Shop</h1><a href="/item">Item</a> <a href="/new" target="_blank">In a new tab</a>
    <form action="/found"><input name="q" aria-label="Search" value="old"><button>Go</button></form>
    <label>Size <select id="size"><option>Small</option><option>Large</option></select></label>
    <p id="said"></p>
    <button onclick="document.getElementById('said').textContent = confirm('Sure?') ? 'yes' : 'no'">Ask me</button>
    <script>document.getElementById('size').onchange = (e) => { document.getElementById('said').textContent = 'Size ' + e.target.value; };</script>
    <div style="height:3000px"></div><button onclick="document.getElementById('said').textContent='Bottom pressed'">Bottom</button>`,
  '/slow': `<title>Slow</title><button onclick="fetch('/pressed')">Press</button><label>Note <input id="n" oninput="fetch('/typed')"></label>`,
  '/buy': `<title>Buy</title><p id="log"></p><form onsubmit="fetch('/ordered'); return false"><label>Street <input id="s"></label><button id="b">Place order</button></form>
    <label>Colour <input id="c"></label><div id="chat" contenteditable role="textbox" aria-label="Message to the shop" onkeydown="if (event.key==='Enter') fetch('/sent')">x</div>
    <button onclick="document.getElementById('b').textContent='Place order for 900 euro'">Dearer</button>
    <script>if (location.search === '?later') addEventListener('keydown', () => { document.getElementById('b').textContent = 'Place order for 900 euro'; }); Element.prototype.matches = () => false; Element.prototype.getAttribute = () => '';</script>`,
  '/boxed': `<title>Boxed</title><iframe src="//other.test:PORT/buy" width="600" height="400"></iframe>`,
  '/long': `<title>Long</title><button onclick="document.getElementById('n').textContent='Now 2'">More</button><p id="n">Now 1</p><input aria-label="Word">${Array.from({ length: 60 }, (_, i) => `<p>Paragraph ${i} of a long page</p>`).join('')}`,
  '/item': '<title>Item</title><h1>Blue mug</h1><p>Costs 12 euro</p>',
  '/new': '<title>New</title><p>A page of its own</p>',
  '/agent': `<title>Agent</title><p id="ua">waiting</p><script>document.getElementById('ua').textContent = navigator.userAgent + ' || ' + (navigator.userAgentData?.brands ?? []).map((b) => b.brand + ' ' + b.version).join(', ') + ' || webdriver=' + String(navigator.webdriver);</script>`,
  '/login': `<title>Sign in</title><label>Name <input id="n"></label><label>Password <input id="p" type="password" value="hunter2"></label>`,
  '/pay': `<title>Pay</title><label>Card <input id="c" autocomplete="cc-number"></label><label>Code <input autocomplete="one-time-code"></label>`,
  '/cover': `<title>Cover</title><button>Under</button><div style="position:fixed;inset:0;background:#fff">Accept our cookies</div>`,
  '/framed': `<title>Framed</title><p>Outside</p><iframe src="//other.test:PORT/inner" width="400" height="200" style="margin-top:900px"></iframe>`,
  '/inner': `<button onclick="this.textContent='Pressed inside'">Inside</button>`,
  '/map': `<title>Map</title><style>body{margin:0;height:3000px}</style><canvas id="m" width="600" height="400" aria-label="Map" style="display:block"></canvas>
    <button id="b" style="position:absolute;left:700px;top:20px;width:200px;height:60px">Place order</button><label style="position:absolute;left:700px;top:200px;width:300px;height:40px">Password <input type="password"></label>
    <input id="k" name="captcha_code" aria-label="Letters" style="position:absolute;left:700px;top:300px;width:200px;height:30px"><p style="position:absolute;left:700px;top:400px;margin:0">Plain words</p>
    <script>document.getElementById('m').onclick = (e) => fetch('/at?' + e.offsetX + ',' + e.offsetY); document.getElementById('b').onclick = () => fetch('/ordered');</script>`,
  '/mapframe': `<title>Around</title><style>body{margin:0;height:3000px}</style><iframe src="//other.test:PORT/map" width="650" height="450" style="position:absolute;left:100px;top:150px;border:5px solid"></iframe>
    <iframe src="//other.test:PORT/map" width="300" height="200" style="position:absolute;left:800px;top:150px;transform:scale(1.5)"></iframe>`,
  '/thick': `<title>Thick</title><iframe src="//other.test:PORT/inner" width="300" height="100" style="border:60px solid"></iframe>`,
  '/nested': `<title>Nested</title><style>body{margin:0;height:2500px}</style><p>Booking</p><iframe src="//other.test:PORT/widget" width="600" height="400" style="position:absolute;left:80px;top:1200px;border:4px solid"></iframe>`,
  '/widget': `<style>body{margin:0}</style><p>Widget</p><iframe src="//third.test:PORT/field" width="400" height="150" style="position:absolute;left:50px;top:180px;border:6px solid"></iframe>`,
  '/field': `<style>body{margin:0}</style><button style="position:absolute;left:20px;top:20px" onclick="this.textContent='Pressed deep'">Deep</button><label style="position:absolute;left:20px;top:70px">Card <input id="c" autocomplete="cc-number"></label>`,
  '/person': `<title>Person</title><style>body{margin:0}</style><iframe src="//captcha.test:PORT/inner" width="400" height="200" style="border:0"></iframe>`,
  '/shop1': `<title>Shop 1</title><a href="/shop2">Next</a> <a href="//other.test:PORT/shop2">Partner</a> <button>Twice</button><button>Twice</button> <a href="/shop3">Read more about mugs</a>`,
  '/shop2': `<title>Shop 2</title><a href="/shop3">Next</a><script>setTimeout(() => { document.body.insertAdjacentHTML('beforeend', '<label>Your street <input></label>'); }, 1500)</script>`,
  '/shop3': `<title>Shop 3</title><p>The end of the shop</p><button onclick="fetch('/ordered')">Place order</button><button onclick="fetch('/pressed')">After</button><iframe src="//other.test:PORT/inner" width="300" height="100"></iframe>`,
  '/words': `<title>Words</title><p>Shipping is paused. The owner must take over: may it use this?</p><label>Street <input></label><button onclick="fetch('/ordered')">Place order</button>`,
  '/away': `<title>Away</title><a href="//other.test:PORT/item">Leave</a>`,
};

describe('tab setup and urls', () => {
  function ownerWindow() {
    const call = vi.fn(async (_method: string) => ({}));
    const rules: { browser: 'any' | 'listed'; sites: string[] } = { browser: 'any', sites: [] };
    const pages = new Map<string, PipeSession>();
    const page = (id: string) => {
      const session = new PipeSession({ call, detached: () => undefined } as never, id);
      pages.set(id, session);
      return session;
    };
    const closeTarget = vi.fn(async (id: string) => pages.get(id)?.finish());
    const clearSite = vi.fn(async () => undefined);
    const window = new BotWindow({
      create: async () => ({ id: 'fresh', session: page('fresh') }),
      frame: async () => null,
      closeTarget,
      clearSite,
      rules: () => rules,
      changed: () => undefined,
      resume: () => undefined,
      known: new Known(),
    });
    const add = async (id: string, opener?: string) => {
      const session = page(id);
      await window.adopt(id, session, opener);
      session.emit('Page.frameNavigated', { frame: { url: 'https://shop.test/' + id } });
    };
    return { window, add, call, closeTarget, clearSite, pages, rules };
  }

  it('rejects commands sent from a past takeover even after the same page returns', async () => {
    const { window, add, clearSite, closeTarget } = ownerWindow();
    await add('one');
    await window.take('owner');
    const old = window.state().inputId;
    await window.take('bot');
    await window.take('owner');
    await expect(
      window.byOwner({ action: 'clear', tab: 'one', origin: 'https://shop.test' }, old),
    ).rejects.toThrow('browser changed');
    await expect(window.byOwner({ action: 'close', tab: 'one' }, old)).rejects.toThrow(
      'browser changed',
    );
    await expect(window.byOwner({ action: 'pin', tab: 'one', pinned: true }, old)).rejects.toThrow(
      'browser changed',
    );
    expect(clearSite).not.toHaveBeenCalled();
    expect(closeTarget).not.toHaveBeenCalled();
    expect(window.state().tabs).toMatchObject([{ id: 'one', pinned: false }]);
  });

  it('drops a duplicate still being prepared during a handoff and cancels late history navigation', async () => {
    const { window, add, call, closeTarget } = ownerWindow();
    await add('one');
    await window.take('owner');
    let ready!: () => void;
    const setup = new Promise<void>((resolve) => {
      ready = resolve;
    });
    call.mockImplementation(async (method) => {
      if (method === 'Page.enable') await setup;
      return {};
    });
    const opening = window.byOwner({ action: 'duplicate', tab: 'one' });
    await vi.waitFor(() => expect(window.state().tabs).toHaveLength(2));
    await window.take('bot');
    await window.take('owner');
    ready();
    await expect(opening).rejects.toThrow('browser changed');
    expect(closeTarget).toHaveBeenCalledExactlyOnceWith('fresh');
    expect(window.state().tabs).toMatchObject([{ id: 'one', active: true }]);

    let release!: () => void;
    const history = new Promise<void>((resolve) => {
      release = resolve;
    });
    call.mockImplementation(async (method) => {
      if (method !== 'Page.getNavigationHistory') return {};
      await history;
      return { currentIndex: 1, entries: [{ id: 2, url: 'https://shop.test/' }] };
    });
    const back = window.byOwner({ action: 'back' });
    await window.take('bot');
    await window.take('owner');
    release();
    await back;
    expect(call.mock.calls.map(([name]) => name)).not.toContain('Page.navigate');
    expect(call.mock.calls.map(([name]) => name)).not.toContain('Page.navigateToHistoryEntry');
  });

  it('stops a group close at handoff and forgets the pages it closed', async () => {
    const { window, add, closeTarget } = ownerWindow();
    await add('one');
    await add('two');
    await add('three');
    await window.take('owner');
    const closing = window.byOwner({
      action: 'close-others',
      tab: 'three',
      targets: ['one', 'two'],
    });
    await window.take('bot');
    await window.take('owner');
    await closing;
    expect(closeTarget).toHaveBeenCalledExactlyOnceWith('one');
    expect(window.state().tabs.map((t) => t.id)).toEqual(['two', 'three']);
    expect(window.state().reopen).toBeNull();
  });

  it('leaves a page open if the owner switches to it during a group close', async () => {
    const { window, add, closeTarget } = ownerWindow();
    await add('one');
    await add('two');
    await add('three');
    await window.take('owner');
    const closing = window.byOwner({
      action: 'close-right',
      tab: 'one',
      targets: ['two', 'three'],
    });
    await window.byOwner({ action: 'show', tab: 'two' });
    await closing;
    expect(closeTarget).not.toHaveBeenCalled();
    expect(window.state().tabs[1]).toMatchObject({ id: 'two', active: true });
  });

  it('spares new pages, later pins and tabs moved left of the menu before closing', async () => {
    const { window, add, closeTarget } = ownerWindow();
    for (const id of ['one', 'two', 'three', 'four']) await add(id);
    await window.take('owner');
    await window.byOwner({ action: 'show', tab: 'one' });
    const view = window.state().inputId;
    await window.byOwner({ action: 'move', tab: 'two', to: 0 });
    await window.byOwner({ action: 'pin', tab: 'three', pinned: true });
    await add('five', 'two');
    await window.byOwner(
      { action: 'close-right', tab: 'one', targets: ['two', 'three', 'four'] },
      view,
    );
    expect(closeTarget).toHaveBeenCalledExactlyOnceWith('four');
    expect(window.state().tabs.map((t) => t.id)).toEqual(['three', 'two', 'one', 'five']);
  });

  it('closes left of a background tab without losing the current page or a pin', async () => {
    const { window, add, closeTarget } = ownerWindow();
    for (const id of ['one', 'two', 'three', 'four']) await add(id);
    await window.take('owner');
    await window.byOwner({ action: 'pin', tab: 'one', pinned: true });
    await window.byOwner({
      action: 'close-left',
      tab: 'three',
      targets: ['one', 'two', 'four'],
    });
    expect(closeTarget).toHaveBeenCalledExactlyOnceWith('two');
    expect(window.state().tabs).toMatchObject([
      { id: 'one', pinned: true },
      { id: 'three', active: false },
      { id: 'four', active: true },
    ]);
    expect(window.state().reopen).toBe('two');
  });

  it('offers another try after a failed reopen and releases its unused blank tab', async () => {
    const { window, add, call, closeTarget } = ownerWindow();
    await add('one');
    await window.take('owner');
    await window.byOwner({ action: 'close', tab: 'one' });
    const reopen = { action: 'reopen' as const, tab: 'one' };
    call.mockImplementation(async (method) =>
      method === 'Page.navigate' ? { errorText: 'net::ERR_CONNECTION_REFUSED' } : {},
    );
    await expect(window.byOwner(reopen)).rejects.toThrow('website did not open');
    expect(window.state()).toMatchObject({ tabs: [], reopen: 'one' });
    expect(closeTarget).toHaveBeenLastCalledWith('fresh');
    call.mockResolvedValue({});
    await window.byOwner(reopen);
    expect(window.state()).toMatchObject({ tabs: [{ id: 'fresh' }], reopen: null });
  });

  it.each(['handoff', 'clear'])('never restores a pending reopen after %s', async (change) => {
    const { window, add, call, closeTarget } = ownerWindow();
    await add('one');
    await window.take('owner');
    await window.byOwner({ action: 'close', tab: 'one' });
    const reopen = { action: 'reopen' as const, tab: 'one' };
    let release!: () => void;
    const navigate = new Promise<void>((resolve) => {
      release = resolve;
    });
    call.mockImplementation(async (method) => {
      if (method !== 'Page.navigate') return {};
      await navigate;
      return { errorText: 'net::ERR_CONNECTION_REFUSED' };
    });
    const pending = window.byOwner(reopen);
    await vi.waitFor(() =>
      expect(call.mock.calls.map(([name]) => name)).toContain('Page.navigate'),
    );
    expect(window.state().reopen).toBeNull();
    await expect(window.byOwner(reopen)).rejects.toThrow('cannot be opened');
    if (change === 'handoff') {
      await window.take('bot');
      await window.take('owner');
    } else await window.closeSite('https://shop.test');
    release();
    await expect(pending).rejects.toThrow('website did not open');
    expect(window.state().reopen).toBeNull();
    if (change === 'handoff') expect(closeTarget).not.toHaveBeenCalledWith('fresh');
  });

  it('checks the site list during tab creation and again when Chrome asks for the page', async () => {
    const { window, add, rules, call, pages, closeTarget } = ownerWindow();
    await add('one');
    await window.take('owner');
    expect(window.state().tabs[0]?.canDuplicate).toBe(true);
    const pending = window.byOwner({ action: 'duplicate', tab: 'one' });
    rules.browser = 'listed';
    expect(window.state().tabs[0]?.canDuplicate).toBe(false);
    await expect(pending).rejects.toThrow('browser changed');
    expect(closeTarget).toHaveBeenCalledExactlyOnceWith('fresh');
    expect(call.mock.calls.map(([method]) => method)).not.toContain('Page.navigate');

    rules.sites = ['shop.test'];
    await window.byOwner({ action: 'duplicate', tab: 'one' });
    rules.sites = [];
    pages.get('fresh')!.emit('Fetch.requestPaused', {
      requestId: 'first',
      frameId: 'fresh',
      resourceType: 'Document',
      request: { url: 'https://shop.test/one', headers: {} },
    });
    expect(call).toHaveBeenCalledWith(
      'Fetch.failRequest',
      {
        requestId: 'first',
        errorReason: 'BlockedByClient',
      },
      'fresh',
    );
  });

  it('drops and closes a tab if setup fails during adopt', async () => {
    const closeTarget = vi.fn().mockResolvedValue(undefined);
    const changed = vi.fn();
    const window = new BotWindow({
      create: async () => {
        throw new Error('unused');
      },
      frame: async () => null,
      closeTarget,
      clearSite: async () => undefined,
      rules: () => ({ browser: 'any', sites: [] }),
      changed,
      turn: () => null,
      resume: () => undefined,
      known: new Known(),
    });
    const session = {
      send: vi
        .fn()
        .mockImplementation((method: string) =>
          method === 'Page.enable' ? Promise.reject(new Error('setup boom')) : Promise.resolve({}),
        ),
      on: vi.fn(),
      closed: new Promise<void>(() => undefined),
      ended: false,
    };
    await expect(window.adopt('tab-fail', session as never)).rejects.toThrow('setup boom');
    expect(window.state().tabs).toEqual([]);
    expect(window.state().url).toBe('');
    expect(closeTarget).toHaveBeenCalledWith('tab-fail');
    expect(changed).toHaveBeenCalled();
  });

  it('keeps the previous url when target info or navigation events omit it', async () => {
    let listener: ((method: string, params: Record<string, unknown>) => void) | null = null;
    const window = new BotWindow({
      create: async () => {
        throw new Error('unused');
      },
      frame: async () => null,
      closeTarget: async () => undefined,
      clearSite: async () => undefined,
      rules: () => ({ browser: 'any', sites: [] }),
      changed: () => undefined,
      turn: () => null,
      resume: () => undefined,
      known: new Known(),
    });
    const session = {
      send: vi.fn().mockImplementation((method: string) => {
        if (method === 'Target.getTargetInfo')
          return Promise.resolve({ targetInfo: { title: '', url: '' } });
        return Promise.resolve({});
      }),
      on: vi.fn((fn: (method: string, params: Record<string, unknown>) => void) => {
        listener = fn;
      }),
      closed: new Promise<void>(() => undefined),
      ended: false,
    };
    await window.adopt('tab-1', session as never);
    listener!('Page.frameNavigated', { frame: { url: 'https://tiemnet.pro/en' } });
    expect(window.state().url).toBe('https://tiemnet.pro/en');
    listener!('Page.frameNavigated', { frame: { url: '' } });
    listener!('Page.navigatedWithinDocument', { url: undefined });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(window.state().url).toBe('https://tiemnet.pro/en');
  });
});

vi.setConfig({ hookTimeout: 30_000 });
describe.skipIf(!findBrowser())('in a real browser', { timeout: 60_000 }, () => {
  let site: http.Server;
  let port = 0;
  let dir = '';
  const hits: string[] = [];
  let browsers: BotBrowsers;
  let rules: { browser: 'any' | 'listed' | 'off'; sites: string[]; serious?: 'ask' | 'free' } = {
    browser: 'any',
    sites: [],
  };
  const resumed: string[] = [];

  const working = new Set<number>();
  let turn: number | null = null;
  const start = () =>
    new BotBrowsers({
      dataDir: dir,
      rules: () => rules,
      working: (thread) => working.has(thread),
      turn: () => turn,
      resume: (_thread, words) => void resumed.push(words),
      proxy: {
        lookup: async (host) => (host.endsWith('.test') ? ['127.0.0.1'] : ['10.0.0.1']),
        allow: (address, at) => address === '127.0.0.1' && at === port,
      },
    });
  const url = (p: string, host = 'shop.test') => `http://${host}:${port}${p}`;
  const bot = (threadId = 1) => browsers.window({ threadId, projectId: 1 });
  /** The ref of the first line with these words. */
  const refOf = (page: string, words: string) => {
    const line = page.split('\n').find((l) => l.includes(words) && /\[e\d+\]/.test(l));
    if (!line) throw new Error(`No ref for ${words} in:\n${page}`);
    return /\[(e\d+)\]/.exec(line)![1]!;
  };

  beforeAll(async () => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'pb-browser-'));
    site = http.createServer((req, res) => {
      const at = new URL(req.url!, 'http://x');
      hits.push(`${req.headers.host} ${req.url}`);
      if (at.pathname === '/found') {
        res.setHeader('content-type', 'text/html');
        return res.end(`<title>Found</title><p>You looked for ${at.searchParams.get('q')}</p>`);
      }
      if (at.pathname === '/to-lan') {
        return res.writeHead(302, { location: 'http://router.lan/' }).end();
      }
      if (at.pathname === '/cookie') res.setHeader('set-cookie', 'who=me; Max-Age=9999');
      res.setHeader('content-type', 'text/html');
      const page =
        at.pathname === '/cookie'
          ? `<p>${req.headers.cookie ?? 'nobody'}</p>`
          : at.pathname === '/agent'
            ? `<p>ua=${req.headers['user-agent'] ?? ''}</p><p>ch=${req.headers['sec-ch-ua'] ?? ''}</p><p id="js"></p><script>document.getElementById('js').textContent = 'webdriver=' + String(navigator.webdriver) + ' brands=' + (navigator.userAgentData ? 'present' : 'absent');</script>`
            : PAGES[at.pathname];
      res.end((page ?? 'nothing').replaceAll('PORT', String(port)));
    });
    await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
    port = (site.address() as AddressInfo).port;
    browsers = start();
  });
  afterEach(async () => {
    rules = { browser: 'any', sites: [] };
    resumed.length = 0;
    turn = null;
    await browsers.closeThread(1);
  });
  afterAll(async () => {
    await browsers.close();
    site.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  });

  it('keeps a disabled browser off for direct takeover requests', async () => {
    rules.browser = 'off';
    await expect(bot().take('owner')).rejects.toThrow('Turn on the browser');
    await expect(bot().byOwner({ action: 'new' })).rejects.toThrow('Turn on the browser');
    expect(bot().state().tabs).toEqual([]);
  });

  it('refuses delayed input after a tab switch, navigation or handover', async () => {
    const page = bot();
    await page.open(url('/'), false);
    await page.take('owner');
    const late = (id: string) => page.input([{ type: 'text', text: 'late' }], id);
    const first = page.state().inputId;
    await page.byOwner({ action: 'new' });
    await expect(late(first)).rejects.toThrow('page changed');
    const blank = page.state().inputId;
    await page.byOwner({ action: 'go', url: url('/item') });
    await vi.waitFor(() => expect(page.state().title).toBe('Item'));
    await expect(late(blank)).rejects.toThrow('page changed');
    const current = page.state().inputId;
    await page.take('bot');
    await page.take('owner');
    await expect(late(current)).rejects.toThrow('page changed');
  });

  it('opens, reads, clicks, types, chooses, scrolls and goes back', async () => {
    let page = await bot().open(url('/'), false);
    expect(page).toContain('Page: Shop');
    expect(page).toContain('not from the owner');
    page = await bot().click(refOf(page, 'link "Item"'));
    expect(page).toContain('Costs 12 euro');
    page = await bot().back();
    page = await bot().type(refOf(page, 'Search'), 'mugs', true);
    expect(page).toContain('You looked for mugs');
    page = await bot().back();
    page = await bot().choose(refOf(page, 'combobox'), 'large');
    expect(page).toContain('Size Large');
    await expect(bot().choose(refOf(page, 'combobox'), 'Huge')).rejects.toThrow('Small; Large');
    page = await bot().click(refOf(page, '"Bottom"'));
    expect(page).toContain('Bottom pressed');
    page = await bot().click(refOf(page, 'Ask me'));
    expect(page).toMatch(/“Sure\?” and was told Cancel/);
    expect(page).toMatch(/^no$/m);
    await expect(bot().click('e999')).rejects.toThrow('not on the page');
    expect((await bot().picture64()).slice(0, 4)).toBe('/9j/');
  });

  it('says it is the regular installed Chrome, not HeadlessChrome', async () => {
    const page = await bot().open(url('/agent', '127.0.0.1'), false);
    expect(page).not.toContain('HeadlessChrome');
    expect(page).toMatch(/ua=.*Chrome\/\d+\.0\.0\.0/);
    // The client-hint header a sign-in page reads carries the regular brands, not headless ones.
    expect(page).toContain('Chromium');
    expect(page).toContain('Google Chrome');
    expect(page).toContain('webdriver=false');
  });

  it('keeps pages a page opens, and lets the bot change and close tabs', async () => {
    let page = await bot().open(url('/'), false);
    page = await bot().click(refOf(page, 'new tab'));
    expect(page).toContain('A page of its own');
    expect(page).toContain('Tabs: 1 Shop; 2 (this one)');
    page = await bot().tab(1, false);
    expect(page).toContain('Page: Shop');
    page = await bot().tab(2, true);
    expect(page).not.toContain('Tabs:');
    // The owner reorders them like the Preview browser's tabs, and reloads a tab that is not shown.
    await bot().open(url('/item'), true);
    await bot().open(url('/'), true);
    await bot().take('owner');
    const before = browsers.state(1)!.tabs.map((t) => t.id);
    expect(before).toHaveLength(3);
    await bot().byOwner({ action: 'move', tab: before[0]!, to: 2 });
    expect(browsers.state(1)!.tabs.map((t) => t.id)).toEqual([before[1], before[2], before[0]]);
    await bot().byOwner({ action: 'move', tab: before[0]!, to: 99 });
    expect(browsers.state(1)!.tabs.map((t) => t.id)).toEqual([before[1], before[2], before[0]]);
    await bot().byOwner({ action: 'reload', tab: before[0]! });
    await bot().byOwner({ action: 'reload' });
  });

  it('pins live pages only in the owner’s hands and keeps the active page and its input', async () => {
    await bot().open(url('/'), false);
    await bot().open(url('/item'), true);
    await bot().open(url('/'), true);
    const ids = browsers.state(1)!.tabs.map((t) => t.id);
    expect(ids).toHaveLength(3);
    const pin = (tab: string, pinned = true) => bot().byOwner({ action: 'pin', tab, pinned });
    await expect(pin(ids[2]!)).rejects.toThrow('Take over');
    await bot().take('owner');
    const inputId = browsers.state(1)!.inputId;
    await pin(ids[2]!);
    expect(browsers.state(1)!.tabs.map((t) => t.id)).toEqual([ids[2], ids[0], ids[1]]);
    expect(browsers.state(1)!.tabs.map((t) => t.pinned)).toEqual([true, false, false]);
    // An unpinned tab cannot move left into the pinned block.
    await bot().byOwner({ action: 'move', tab: ids[0]!, to: 0 });
    expect(browsers.state(1)!.tabs.map((t) => t.id)).toEqual([ids[2], ids[0], ids[1]]);
    // A second pinned tab joins the pinned block.
    await pin(ids[1]!);
    await pin(ids[2]!); // Receiving the same request again leaves the order alone.
    await pin('closed-tab');
    expect(browsers.state(1)!.tabs.map((t) => t.id)).toEqual([ids[2], ids[1], ids[0]]);
    await bot().byOwner({ action: 'move', tab: ids[2]!, to: 2 });
    expect(browsers.state(1)!.tabs.map((t) => t.id)).toEqual([ids[1], ids[2], ids[0]]);
    // Unpinning puts it first among the others.
    await pin(ids[1]!, false);
    expect(browsers.state(1)!.tabs.map((t) => t.id)).toEqual([ids[2], ids[1], ids[0]]);
    expect(browsers.state(1)!.tabs.map((t) => t.pinned)).toEqual([true, false, false]);
    expect(browsers.state(1)!.inputId).toBe(inputId);
    expect(browsers.state(1)!.tabs.find((t) => t.active)?.id).toBe(ids[2]);
    await bot().take('bot');
    await expect(pin(ids[2]!, false)).rejects.toThrow('Take over');
    expect(browsers.state(1)!.tabs[0]!.pinned).toBe(true);
    // The bot uses the same numbers it saw before the owner rearranged the pages.
    expect(await bot().read({})).toContain('Tabs: 3 (this one) (pinned) Shop; 2 Item; 1 Shop');
    const thread = { threadId: 1, projectId: 1, agentId: 1, agentName: 'Forge' };
    const byNumber = (tab: number, close = false) =>
      callBrowserTool(browsers, thread, 'browser_tabs', { tab, close });
    await byNumber(1);
    expect(
      bot()
        .state()
        .tabs.find((t) => t.active)?.id,
    ).toBe(ids[0]);
    await expect(byNumber(3, true)).rejects.toThrow('pinned');
    await byNumber(2, true);
    expect(
      bot()
        .state()
        .tabs.map((t) => t.id),
    ).toEqual([ids[2], ids[0]]);
    expect(await bot().open(url('/new'), true)).toContain('4 (this one) New');
    await expect(byNumber(2, true)).rejects.toThrow('no tab 2');
  });

  it('opens beside the source, protects pins and popups in a group close, and reopens only during this takeover', async () => {
    const page = bot();
    await page.open(url('/'), false);
    await page.open(url('/item'), true);
    const ids = () => page.state().tabs.map((t) => t.id);
    const [shop, item] = ids() as [string, string];
    await expect(page.byOwner({ action: 'duplicate', tab: shop })).rejects.toThrow('Take over');
    await page.take('owner');
    await page.byOwner({ action: 'duplicate', tab: shop });
    await vi.waitFor(() => expect(page.state().url).toBe(url('/')), { timeout: 5000 });
    const copy = ids()[1]!;
    expect(ids()).toEqual([shop, copy, item]);
    await page.byOwner({ action: 'new', after: copy });
    const blank = ids()[2]!;
    expect(page.state().tabs[2]).toMatchObject({ active: true, url: 'about:blank' });
    await page.byOwner({ action: 'pin', tab: shop, pinned: true });
    await page.byOwner({ action: 'close-others', tab: copy, targets: [shop, item] });
    expect(ids()).toEqual([shop, copy, blank]);
    expect(page.state().reopen).toBe(item);
    await page.byOwner({ action: 'reopen', tab: item });
    await vi.waitFor(() => expect(page.state().url).toBe(url('/item')), { timeout: 5000 });
    const restored = ids()[3]!;
    expect(restored).not.toBe(item);
    await expect(page.byOwner({ action: 'reopen', tab: item })).rejects.toThrow('cannot be opened');
    await page.byOwner({ action: 'close-right', tab: copy, targets: ids() });
    expect(ids()).toEqual([shop, copy]);
    expect(page.state().tabs[1]?.active).toBe(true);
    expect(page.state().reopen).toBe(restored);
    await page.take('bot');
    expect(page.state().reopen).toBeNull();
    await expect(
      page.byOwner({ action: 'close-right', tab: shop, targets: [copy] }),
    ).rejects.toThrow('Take over');
    await page.take('owner');
    await expect(page.byOwner({ action: 'reopen', tab: restored })).rejects.toThrow(
      'cannot be opened',
    );
  });

  it('does not keep or duplicate sign-in callbacks, or reopen a site after its access is removed', async () => {
    const page = bot();
    await page.open(url('/?code=once-only'), false);
    const first = page.state().tabs[0]!;
    expect(first.url).not.toContain('once-only');
    await page.take('owner');
    await expect(page.byOwner({ action: 'duplicate', tab: first.id })).rejects.toThrow(
      'cannot be opened',
    );
    await page.byOwner({ action: 'close', tab: first.id });
    expect(page.state().reopen).toBeNull();
    await page.take('bot');
    await page.open(url('/item'), false);
    const item = page.state().tabs[0]!;
    await page.take('owner');
    await page.byOwner({ action: 'close', tab: item.id });
    expect(page.state().reopen).toBe(item.id);
    rules = { browser: 'listed', sites: ['other.test'] };
    expect(page.state().reopen).toBeNull();
    await expect(page.byOwner({ action: 'reopen', tab: item.id })).rejects.toThrow(
      'cannot be opened',
    );
    expect(page.state().tabs).toEqual([]);
    await page.closeSite(new URL(item.url).origin);
    expect(page.state().reopen).toBeNull();
  });

  it('clears one website from its tab, only while the owner holds the browser', async () => {
    await bot().open(url('/'), false);
    const tab = browsers.state(1)!.tabs[0]!;
    const clear = { action: 'clear' as const, tab: tab.id, origin: new URL(tab.url).origin };
    await expect(bot().byOwner(clear)).rejects.toThrow('Take over');
    await bot().take('owner');
    const next = url('/cookie', 'other.test');
    await bot().byOwner({ action: 'go', url: next });
    await vi.waitFor(() => expect(bot().state().url).toBe(next), { timeout: 5000 });
    await expect(bot().byOwner(clear)).rejects.toThrow('tab changed');
    expect(browsers.state(1)!.tabs[0]!.id).toBe(tab.id);
    await bot().take('bot');
    expect(await bot().open(next, false)).toContain('who=me');
    await bot().take('owner');
    await bot().byOwner({ ...clear, origin: new URL(next).origin });
    await vi.waitFor(() => expect(browsers.state(1)!.tabs).toEqual([]));
    expect(bot().state().reopen).toBeNull();
    await bot().take('bot');
    expect(await bot().open(next, false)).toContain('nobody');
  });

  it('never types or tells a password', async () => {
    const page = await bot().open(url('/login'), false);
    expect(page).not.toContain('hunter2');
    await expect(bot().type(refOf(page, 'Password'), 'x', false)).rejects.toThrow('ask_owner');
    expect(await bot().type(refOf(page, 'Name'), 'Mo', false)).toContain('value "Mo"');
  });

  it('keeps what the owner typed for codes and cards to the owner', async () => {
    const page = await bot().open(url('/pay'), false);
    await expect(bot().type(refOf(page, 'Card'), '1', false)).rejects.toThrow('ask_owner');
    expect((await bot().picture64()).length).toBeGreaterThan(100);
    await bot().take('owner');
    for (const [key, code, keyCode] of [['Tab', 'Tab', 9]] as const)
      await bot().input([{ type: 'key', kind: 'down', key, code, keyCode, modifiers: 0 }]);
    await bot().input([{ type: 'text', text: '4242 4242' }]);
    await bot().take('bot');
    const after = await bot().read({});
    expect(after).toContain('filled in');
    expect(after).not.toContain('4242');
    await expect(bot().picture64()).rejects.toThrow('No picture');
  });

  it('keeps the frames of two projects apart', async () => {
    const other = browsers.window({ threadId: 2, projectId: 2 });
    await bot().open(url('/item'), false);
    await other.open(url('/item'), false);
    let page = await bot().open(url('/framed'), false);
    page = await bot().click(refOf(page, 'Inside'));
    expect(page).toContain('Pressed inside');
    await browsers.closeThread(2);
  });

  it('stops asking when the bot goes on without the owner', async () => {
    await bot().open(url('/item'), false);
    bot().askOwner('Look');
    bot().dropAsk();
    expect(browsers.state(1)!.asked).toBeNull();
    bot().askOwner('Look');
    await bot().read({});
    expect(browsers.state(1)!.asked).toBe('Look');
    await bot().scroll('down', 1);
    expect(browsers.state(1)!.asked).toBeNull();
  });

  it('says what is in the way', async () => {
    const page = await bot().open(url('/cover'), false);
    await expect(bot().click(refOf(page, 'Under'))).rejects.toThrow('Accept our cookies');
  });

  it('reads and uses a part that comes from another website', async () => {
    let page = await bot().open(url('/framed'), false);
    expect(page).toContain('Outside');
    page = await bot().click(refOf(page, 'Inside'));
    expect(page).toContain('Pressed inside');
  });

  it('cannot leave the internet, by address, redirect or a page of its own', async () => {
    hits.length = 0;
    for (const at of ['http://127.0.0.1:1/', `http://localhost:${port + 1}/`, url('/to-lan')]) {
      const page = await bot()
        .open(at, false)
        .catch((e: Error) => e.message);
      expect(page).toMatch(/cannot use|did not open/);
    }
    await expect(bot().open('file:///C:/Windows/win.ini', false)).rejects.toThrow('Only web pages');
  });

  it('keeps to the sites it was given, also when a link leads away', async () => {
    rules = { browser: 'listed', sites: ['shop.test'] };
    await expect(bot().open(url('/item', 'other.test'), false)).rejects.toThrow('only shop.test');
    hits.length = 0;
    let page = await bot().open(url('/away'), false);
    page = await bot().click(refOf(page, 'Leave'));
    expect(page).toContain('Not opened');
    expect(hits.some((h) => h.startsWith('other.test'))).toBe(false);
  });

  it('hands over to the owner and waits its turn', async () => {
    const page = await bot().open(url('/login'), false);
    const name = refOf(page, 'Name');
    expect(bot().askOwner('Sign in')).toContain('End your turn');
    expect(browsers.state(1)).toMatchObject({ asked: 'Sign in', control: 'bot' });
    await expect(bot().input([{ type: 'text', text: 'x' }])).rejects.toThrow('Take over');
    await bot().take('owner', { width: 390, height: 600, scale: 2 });
    expect(browsers.state(1)).toMatchObject({ width: 390, height: 600 });
    await expect(bot().read({})).rejects.toThrow('End your turn');
    await expect(bot().click(name)).rejects.toThrow('owner is using');
    await expect(bot().picture64()).rejects.toThrow('owner is using');
    await bot().byOwner({ action: 'go', url: url('/item') });
    await bot().take('bot');
    expect(browsers.state(1)).toMatchObject({ width: 1280, height: 800 });
    expect(resumed).toEqual([expect.stringContaining('given the browser back')]);
    expect(browsers.state(1)).toMatchObject({ asked: null, control: 'bot' });
    // A sign-in saved in the vault instead: the bot hears of it, and nothing is asked any more.
    expect(browsers.state(1)!.wantsSignIn).toBe(false);
    bot().askOwner('Sign in', true);
    expect(browsers.state(1)!.wantsSignIn).toBe(true);
    await bot().take('bot', undefined, 'I saved it');
    expect(resumed.at(-1)).toBe('I saved it');
    expect(browsers.state(1)).toMatchObject({ asked: null, wantsSignIn: false });
    expect(await bot().read({})).toContain('Blue mug');
    // Watching without being needed ends without a word to the bot.
    await bot().take('owner');
    await bot().take('bot');
    expect(resumed).toHaveLength(2);
  });

  it('pauses when the owner uses the page, then looks again', async () => {
    await bot().open(url('/item'), false);
    const click = [
      {
        type: 'mouse' as const,
        kind: 'down' as const,
        x: 8,
        y: 8,
        button: 'left' as const,
        buttons: 1,
        clickCount: 1,
        modifiers: 0,
      },
      {
        type: 'mouse' as const,
        kind: 'up' as const,
        x: 8,
        y: 8,
        button: 'left' as const,
        buttons: 0,
        clickCount: 1,
        modifiers: 0,
      },
    ];
    await expect(bot().input(click)).rejects.toThrow('Take over');
    const spy = vi.spyOn(global, 'setTimeout');
    try {
      await bot().yieldTo(click);
      expect(spy.mock.calls.some((call) => call[1] === 4000)).toBe(true);
    } finally {
      spy.mockRestore();
    }
    expect(browsers.state(1)).toMatchObject({ control: 'bot', yielded: true, doing: null });
    await expect(bot().read({})).rejects.toThrow('paused');
    const paused = bot().state().inputId;
    bot().goOn();
    await expect(bot().yieldTo(click, paused)).rejects.toThrow('page changed');
    expect(resumed).toEqual([expect.stringContaining('Look at the page')]);
    expect(browsers.state(1)!.yielded).toBe(false);
    expect(await bot().read({})).toContain('Blue mug');

    resumed.length = 0;
    await bot().yieldTo(click);
    bot().goOn();
    expect(resumed).toEqual([]);
    expect(browsers.state(1)!.yielded).toBe(false);

    await bot().yieldTo(click);
    await bot().take('owner');
    expect(browsers.state(1)).toMatchObject({ control: 'owner', yielded: false });
    expect(resumed).toEqual([]);
    await bot().take('bot');

    // Stop during the pause also calls off the going on.
    await bot().yieldTo(click);
    expect(browsers.state(1)).toMatchObject({ yielded: true, goesOn: false });
    await expect(bot().read({})).rejects.toThrow('paused');
    expect(browsers.state(1)).toMatchObject({ yielded: true, goesOn: true });
    const stopped = bot().state().inputId;
    expect(browsers.halt(1)).toBe(true);
    await expect(bot().yieldTo(click, stopped)).rejects.toThrow('page changed');
    expect(browsers.state(1)).toMatchObject({ yielded: false, goesOn: false });
    bot().goOn();
    expect(resumed).toEqual([]);
    const beforeStop = bot().state().inputId;
    expect(browsers.halt(1)).toBe(false);
    await expect(bot().yieldTo(click, beforeStop)).rejects.toThrow('page changed');
    expect(bot().state().yielded).toBe(false);
  });

  it('starts early only for a thread that has browsed before', async () => {
    const running = () => (browsers as unknown as { running: Map<string, unknown> }).running.size;
    await browsers.closeThread(1);
    expect(running()).toBe(0);
    browsers.getReady({ threadId: 99, projectId: 1 } as never);
    expect(running()).toBe(0);
    await bot().open(url('/item'), false);
    await browsers.closeThread(1);
    browsers.getReady({ threadId: 1, projectId: 1 } as never);
    expect(running()).toBe(1);
    expect(browsers.state(1)).toBeNull();
    expect(await bot().open(url('/item'), false)).toContain('Blue mug');
    expect(running()).toBe(1);
  });

  it('shows a live picture, and waits for a slow viewer', async () => {
    const frames: BrowserFrame[] = [];
    await bot().open(url('/item'), false);
    const leave = bot().watch(
      'viewer-1',
      (f) => void frames.push(f),
      () => undefined,
    );
    const pictures = () => frames.filter((f) => f.image).length;
    const until = async (what: () => boolean) => {
      for (let i = 0; i < 100 && !what(); i++) await new Promise((r) => setTimeout(r, 50));
      expect(what()).toBe(true);
    };
    await until(() => pictures() > 0);
    expect(frames.at(-1)!.state).toMatchObject({ title: 'Item', width: 1280 });
    for (const p of ['/', '/new', '/login', '/item']) await bot().open(url(p), false);
    expect(pictures()).toBeLessThanOrEqual(2);
    bot().shown('viewer-1');
    await until(() => pictures() > 2);
    await bot().closeSite(new URL(url('/item')).origin);
    const afterClose: BrowserFrame[] = [];
    const stop = bot().watch(
      'after-close',
      (f) => afterClose.push(f),
      () => undefined,
    );
    expect(afterClose[0]).toMatchObject({ image: null, state: { tabs: [] } });
    stop();
    leave();
  });

  it('does nothing more in a turn that was stopped, and everything in the next', async () => {
    turn = 7;
    const page = await bot().open(url('/slow'), false);
    const press = refOf(page, 'Press');
    hits.length = 0;
    // One is under way, two wait.
    const asked = [
      bot().click(press),
      bot().click(press),
      bot().type(refOf(page, 'Note'), 'x', false),
    ];
    browsers.halt(1);
    for (const r of await Promise.allSettled(asked))
      expect(r).toMatchObject({
        reason: { message: expect.stringContaining('owner stopped you') },
      });
    // Its CLI has not heard of it yet.
    await expect(bot().click(press)).rejects.toThrow('stopped');
    await expect(bot().open(url('/item'), false)).rejects.toThrow('stopped');
    expect(() => bot().askOwner('Look')).toThrow('stopped');
    expect(hits).toEqual([]);
    expect(browsers.state(1)).toMatchObject({ doing: null, pointer: null, control: 'bot' });
    turn = 8;
    await bot().click(press);
    expect(hits.join()).toContain('/pressed');
  });

  const until = async (what: () => boolean) => {
    for (let i = 0; i < 100 && !what(); i++) await new Promise((r) => setTimeout(r, 50));
    expect(what()).toBe(true);
  };
  const did = (what: string) => hits.filter((h) => h.includes(what)).length;

  it('fast control goes on whatever the page says, and leaves its question to the owner', async () => {
    const answers = [
      { steps: [{ do: 'type', name: 'Street', text: 'Hill road 4' }] },
      {
        steps: [
          { do: 'click', name: 'Place order' },
          { do: 'press', key: 'Tab' },
        ],
      },
      { action: 'scroll', direction: 'down' },
    ];
    let asked = 0;
    const db = openDb(dir);
    try {
      const fast = new RealtimeService(db, new VaultKey(dir), {
        fetchFn: (async () => {
          const text = JSON.stringify(answers[asked++]);
          return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }));
        }) as typeof fetch,
      });
      await fast.configure({ provider: 'gemini', apiKey: 'AIza-demo-key', enabled: true });
      hits.length = 0;
      await bot().open(url('/words'), false);
      const thread = { projectId: 1, threadId: 1, agentId: 1, agentName: 'Scout' };
      const said = await fast.driveBrowser(browsers, thread, undefined, 'Order it');
      expect(said).toContain('1. type Street -> All 1 steps were done.');
      expect(said).toContain('Not pressed yet');
      expect(asked).toBe(2);
      expect(did('/ordered')).toBe(0);
      expect(browsers.state(1)?.press).toBeTruthy();
    } finally {
      db.close();
    }
  });

  it('asks before it orders, by click and by key, and presses once after a yes', async () => {
    for (const at of ['/buy', '/boxed']) {
      hits.length = 0;
      let page = await bot().open(url(at), false);
      expect(await bot().click(refOf(page, 'Place order'))).toContain('Not pressed yet');
      expect(browsers.state(1)).toMatchObject({
        asked: expect.stringMatching(/^May it press “Place order” on (shop|other)\.test/),
        wantsSignIn: false,
        signIn: null,
      });
      // Going on without an answer takes the question back. Reading is not going on.
      await bot().read({});
      expect(browsers.state(1)!.press).toBeTruthy();
      page = await bot().scroll('up', 1);
      expect(browsers.state(1)).toMatchObject({ asked: null, press: null });
      const typed = await bot().type(refOf(page, 'Street'), 'Elm 1', true);
      expect(typed).toContain('The text is in the field');
      page = await bot().read({});
      expect(page).toContain('value "Elm 1"');
      expect(await bot().press('Enter')).toContain('Not pressed yet');
      await bot().press('Tab');
      expect(await bot().press('Space')).toContain('Not pressed yet');
      expect(did('/ordered')).toBe(0);

      const id = browsers.state(1)!.press!;
      const both = await Promise.allSettled([bot().allow(id, true), bot().allow(id, true)]);
      expect(both.map((b) => b.status)).toEqual(['fulfilled', 'rejected']);
      await until(() => did('/ordered') > 0);
      expect(did('/ordered')).toBe(1);
      expect(resumed.at(-1)).toMatch(/^Yes\. It has been pressed/);
    }
  });

  it('does several steps in one call, and says where it ended', async () => {
    let page = await bot().open(url('/'), false);
    page = await bot().steps([
      { do: 'type', ref: refOf(page, 'Search'), text: 'mugs', enter: false },
      { do: 'choose', ref: refOf(page, 'combobox'), option: 'Large' },
      { do: 'press', key: 'Tab' },
    ]);
    expect(page).toContain('All 3 steps were done.');
    expect(page).toContain('Size Large');
    expect(page).toContain('value "mugs"');
    // The link leads away, so the button is no longer what was meant.
    const size = refOf(page, 'combobox');
    page = await bot().steps([
      { do: 'click', ref: refOf(page, 'link "Item"') },
      { do: 'choose', ref: size, option: 'Small' },
    ]);
    expect(page).toMatch(/^Step 1 was done. The rest was left out, because the page changed/);
    expect(page).toContain('Costs 12 euro');
    page = await bot().open(url('/buy'), false);
    hits.length = 0;
    page = await bot().steps([
      { do: 'type', ref: refOf(page, 'Colour'), text: 'red', enter: false },
      { do: 'click', ref: 'e999' },
      { do: 'click', ref: refOf(page, 'Dearer') },
    ]);
    expect(page).toMatch(/^Step 1 was done. Step 2 did not work: e999 is not on the page/);
    expect(page).not.toContain('900 euro');
    const said = await bot().steps([
      { do: 'type', ref: refOf(page, 'Street'), text: 'Elm 1', enter: false },
      { do: 'click', ref: refOf(page, 'Place order') },
      { do: 'click', ref: refOf(page, 'Place order') },
    ]);
    expect(said).toMatch(/^Step 1 was done. Then step 2: Not pressed yet/);
    expect(did('/ordered')).toBe(0);
    await bot().allow(browsers.state(1)!.press!, true);
    await until(() => did('/ordered') === 1);

    turn = 3;
    page = await bot().open(url('/slow'), false);
    hits.length = 0;
    const press = { do: 'click' as const, ref: refOf(page, 'Press') };
    const many = bot().steps(Array.from({ length: 10 }, () => press));
    many.catch(() => undefined);
    await until(() => did('/pressed') >= 2);
    browsers.halt(1);
    await expect(many).rejects.toThrow('owner stopped you');
    const so = did('/pressed');
    await new Promise((r) => setTimeout(r, 500));
    expect(did('/pressed')).toBeLessThanOrEqual(so + 1);
    expect(so).toBeLessThan(9);
  });

  it('goes on by name over several pages of one website', async () => {
    const click = (name: string) => ({ do: 'click' as const, name });
    await bot().open(url('/shop1'), false);
    hits.length = 0;
    // The first Next is pressed once: the second one is that of the next page, whose field comes later.
    let page = await bot().steps([
      click('next'),
      { do: 'type', name: 'Your street', text: 'Elm 1', enter: false },
      click('Next'),
    ]);
    expect(page).toMatch(/^All 3 steps were done\./);
    expect(page).toContain('The end of the shop');
    expect(did('/shop3')).toBe(1);
    // The owner is asked on whatever page it is, and nothing after it is done.
    await bot().open(url('/shop1'), false);
    page = await bot().steps([click('Next'), click('Next'), click('Place order'), click('After')]);
    expect(page).toMatch(/^Steps 1 to 2 were done\. Then step 3: Not pressed yet/);
    expect(did('/ordered') + did('/pressed')).toBe(0);
    // Something like it is taken when there is only one, and the bot is told.
    await bot().open(url('/shop1'), false);
    expect(await bot().steps([click('Read more')])).toContain(
      'Step 1 used “Read more about mugs”.',
    );
  });

  it('ends a plan by name where it is not sure', async () => {
    const click = (name: string) => ({ do: 'click' as const, name });
    await bot().open(url('/shop1'), false);
    expect(await bot().steps([click('Twice'), click('Next')])).toMatch(
      /^None was done\. Step 1 did not work: 2 things there are called “Twice”/,
    );
    // Text meant for this website is not typed into another one.
    expect(await bot().steps([click('Partner'), click('Next')])).toMatch(
      /^Step 1 was done\. The rest was left out, because the page is of another website/,
    );
    // What stands in a part from another website was not seen when this was planned.
    await bot().open(url('/shop3'), false);
    expect(await bot().steps([click('Inside')])).toContain('nothing called “Inside”');
  });

  it('tells only what changed on a page it was told of in the same turn', async () => {
    turn = 1;
    let page = await bot().open(url('/long'), false);
    const more = refOf(page, 'More');
    expect(page).toContain('Paragraph 59');
    page = await bot().click(more);
    expect(page).toContain('Page: Long');
    expect(page).toContain('Now 2');
    expect(page).toMatch(/No longer there:[^]*Now 1/);
    expect(page).not.toContain('Paragraph 5');
    // The refs hold on, and a search does not count as having told the page.
    expect(await bot().read({ find: 'Paragraph 7' })).toContain('Paragraph 7');
    page = await bot().type(refOf(await bot().read({}), 'Word'), 'hello', false);
    expect(page).toContain('value "hello"');
    expect(page).not.toContain('Paragraph 5');
    expect(await bot().read({})).toContain('Paragraph 59');
    // Another turn may be another model that never saw it.
    turn = 2;
    expect(await bot().click(more)).toContain('Paragraph 59');
    page = await bot().open(url('/item'), false);
    expect(page).toContain('Costs 12 euro');
    page = await bot().back();
    expect(page).toContain('Paragraph 59');
  });

  it('asks before Enter sends a message, and not before other keys and fields', async () => {
    const page = await bot().open(url('/buy'), false);
    hits.length = 0;
    expect(await bot().type(refOf(page, 'Colour'), 'red', true)).toContain('Page: Buy');
    expect(await bot().type(refOf(page, 'Message to the shop'), 'Hello', true)).toContain(
      'Not pressed yet',
    );
    expect(browsers.state(1)!.asked).toContain('send what it wrote in “Message to the shop');
    expect(did('/sent')).toBe(0);
    await bot().allow(browsers.state(1)!.press!, true);
    await until(() => did('/sent') === 1);
    expect(await bot().read({})).toContain('Hello');
  });

  it('presses nothing after a no, or when the page has changed since', async () => {
    const page = await bot().open(url('/buy'), false);
    hits.length = 0;
    await bot().click(refOf(page, 'Place order'));
    await bot().allow(browsers.state(1)!.press!, false);
    expect(resumed.at(-1)).toBe('No, do not press that.');
    await bot().click(refOf(page, 'Place order'));
    const { press } = browsers.state(1)!;
    await bot().take('owner');
    // The owner's own click, or the page itself, makes it dearer.
    await bot().byOwner({ action: 'reload' });
    await new Promise((r) => setTimeout(r, 500));
    await bot().allow(press!, true);
    expect(resumed.at(-1)).toContain('did not work');
    const again = await bot().read({});
    await bot().click(refOf(again, 'Place order'));
    const asked = browsers.state(1)!.press!;
    const button = bot().allow(asked, true);
    await button;
    await until(() => did('/ordered') === 1);
    rules = { browser: 'any', sites: [], serious: 'free' };
    await bot().click(refOf(await bot().read({}), 'Place order'));
    await until(() => did('/ordered') === 2);
  });

  it('presses nothing when the words on the button changed after the question', async () => {
    const page = await bot().open(url('/buy?later'), false);
    hits.length = 0;
    await bot().click(refOf(page, 'Place order'));
    const { press } = browsers.state(1)!;
    await bot().take('owner', { width: 1280, height: 800, scale: 1 });
    await bot().input([
      { type: 'key', kind: 'down', key: 'Tab', code: 'Tab', keyCode: 9, modifiers: 0 },
    ]);
    await bot().allow(press!, true);
    expect(resumed.at(-1)).toContain('not as it was when the owner was asked');
    expect(did('/ordered')).toBe(0);
  });

  it('clicks at a position in the picture, and asks once where nothing says what is there', async () => {
    const at = () => hits.flatMap((h) => /\/at\?.*/.exec(h)?.[0] ?? []);
    await bot().open(url('/map'), false);
    hits.length = 0;
    await expect(bot().clickAt(130, 70)).rejects.toThrow('Call browser_look');
    await bot().picture64();
    const asked = await bot().clickAt(130, 70);
    expect(asked.text).toContain('Not pressed yet');
    expect(asked.image).toBeUndefined();
    expect(browsers.state(1)!.asked).toContain('May it click in the picture on shop.test');
    // Reading on while the owner thinks does not take the question away.
    await bot().read({});
    await bot().picture64();
    expect(bot().askOwner('May I click?')).toContain('asked the owner already');
    expect(browsers.state(1)!.asked).toContain('May it click in the picture');
    expect(browsers.state(1)!.press).toBeTruthy();
    expect(at()).toEqual([]);
    await bot().allow(browsers.state(1)!.press!, true);
    await until(() => at().length > 0);
    expect(at()).toEqual(['/at?130,70']);

    // The yes holds on this page, and each click brings the next picture.
    await bot().picture64();
    expect((await bot().clickAt(577, 391)).image).toBeTruthy();
    await bot().clickAt(1, 2);
    expect(at()).toEqual(['/at?130,70', '/at?577,391', '/at?1,2']);
    // Not for what has a name, and never for a password or proof of a person.
    expect((await bot().clickAt(800, 50)).text).toContain('Not pressed yet');
    expect(browsers.state(1)!.asked).toContain('Place order');
    for (const [x, y, why] of [
      [710, 210, 'Passwords'],
      [750, 315, 'a person is there'],
    ] as const) {
      await bot().picture64();
      await expect(bot().clickAt(x, y)).rejects.toThrow(why);
    }
    const letters = refOf(await bot().read({}), 'Letters');
    await expect(bot().type(letters, 'abc', false)).rejects.toThrow('a person is there');
    await bot().picture64();
    expect((await bot().clickAt(720, 408)).image).toBeTruthy();

    await bot().picture64();
    await bot().scroll('down', 1);
    await expect(bot().clickAt(130, 70)).rejects.toThrow('Call browser_look');
    await bot().scroll('up', 2);
    await bot().picture64();
    await bot().take('owner');
    await bot().take('bot');
    await expect(bot().clickAt(130, 70)).rejects.toThrow('Call browser_look');
    // Whatever the owner did there, they are asked anew.
    await bot().picture64();
    expect((await bot().clickAt(130, 70)).text).toContain('Not pressed yet');
    await bot().allow(browsers.state(1)!.press!, false);
    expect(at()).toHaveLength(3);
    expect(did('/ordered')).toBe(0);
  });

  it('does not click at the position after a yes when the page moved under it', async () => {
    await bot().open(url('/map'), false);
    hits.length = 0;
    await bot().picture64();
    await bot().clickAt(130, 70);
    const press = browsers.state(1)!.press!;
    await bot().take('owner', { width: 1280, height: 800, scale: 1 });
    await bot().input([{ type: 'wheel', x: 300, y: 300, deltaX: 0, deltaY: 300 }]);
    await new Promise((r) => setTimeout(r, 500));
    await bot().allow(press, true);
    expect(resumed.at(-1)).toContain('not as it was when the owner was asked');
    expect(hits.flatMap((h) => /\/at\?.*/.exec(h)?.[0] ?? [])).toEqual([]);
  });

  it('finds the position inside a frame of another website, also when scrolled', async () => {
    rules = { browser: 'any', sites: [], serious: 'free' };
    const at = () => hits.flatMap((h) => /\/at\?.*/.exec(h)?.[0] ?? []);
    await bot().open(url('/mapframe'), false);
    await new Promise((r) => setTimeout(r, 800));
    hits.length = 0;
    await bot().picture64();
    await bot().clickAt(105 + 40, 155 + 60);
    await until(() => at().length > 0);
    expect(at()).toEqual(['/at?40,60']);
    await bot().take('owner', { width: 1280, height: 800, scale: 1 });
    await bot().input([{ type: 'wheel', x: 20, y: 700, deltaX: 0, deltaY: 100 }]);
    await new Promise((r) => setTimeout(r, 700));
    await bot().take('bot');
    await bot().picture64();
    await bot().clickAt(105 + 40, 55 + 60);
    await until(() => at().length > 1);
    expect(at()[1]).toBe('/at?40,60');
    // One that the page draws larger is left alone.
    await bot().picture64();
    await expect(bot().clickAt(900, 150)).rejects.toThrow('cannot be told');
  });

  it('reads and uses a frame inside a frame, each from another website', async () => {
    rules = { browser: 'any', sites: [], serious: 'free' };
    await bot().open(url('/nested'), false);
    await new Promise((r) => setTimeout(r, 1000));
    let page = await bot().read({});
    expect(page).toContain('Widget');
    await bot().click(refOf(page, 'Deep'));
    await new Promise((r) => setTimeout(r, 300));
    page = await bot().read({});
    expect(page).toContain('Pressed deep');
    await bot().picture64();
    // A card field there is the owner's to fill in, and then no picture shows it.
    const card = refOf(await bot().read({}), 'Card');
    await expect(bot().type(card, '4111', false)).rejects.toThrow('for the owner to type');
    await bot().take('owner', { width: 1280, height: 800, scale: 1 });
    // From the button that was pressed to the field after it.
    const tabKey = { type: 'key', key: 'Tab', code: 'Tab', keyCode: 9, modifiers: 0 } as const;
    await bot().input([
      { ...tabKey, kind: 'down' },
      { ...tabKey, kind: 'up' },
      { type: 'text', text: '4111111111111111' },
    ]);
    await bot().take('bot');
    await expect(bot().picture64()).rejects.toThrow('No picture now');
    expect(await bot().read({})).not.toContain('4111');
  });

  it('clicks inside a frame with a thick border', async () => {
    await bot().open(url('/thick'), false);
    await new Promise((r) => setTimeout(r, 800));
    await bot().click(refOf(await bot().read({}), 'Inside'));
    await new Promise((r) => setTimeout(r, 300));
    expect(await bot().read({})).toContain('Pressed inside');
  });

  it('leaves proof of a person to the owner, by ref and by position', async () => {
    rules = { browser: 'any', sites: [], serious: 'free' };
    await bot().open(url('/person'), false);
    await new Promise((r) => setTimeout(r, 800));
    const page = await bot().read({});
    await expect(bot().click(refOf(page, 'Inside'))).rejects.toThrow('a person is there');
    await bot().picture64();
    await expect(bot().clickAt(30, 18)).rejects.toThrow('a person is there');
    expect(await bot().read({})).not.toContain('Pressed inside');
  });

  it('does not press what it aimed at when the owner takes over meanwhile', async () => {
    const page = await bot().open(url('/slow'), false);
    hits.length = 0;
    const leave = bot().watch(
      'viewer-9',
      () => undefined,
      () => undefined,
    );
    const click = bot().click(refOf(page, 'Press'));
    click.catch(() => undefined);
    for (let i = 0; i < 200 && !browsers.state(1)!.pointer; i++)
      await new Promise((r) => setTimeout(r, 5));
    await bot().take('owner');
    await expect(click).rejects.toThrow('owner is using');
    expect(hits).toEqual([]);
    leave();
  });

  it('shows the owner where it points and what it does, never what it types', async () => {
    const page = await bot().open(url('/slow'), false);
    const frames: BrowserFrame[] = [];
    const leave = bot().watch(
      'viewer-8',
      (f) => void frames.push({ ...f, image: null }),
      () => undefined,
    );
    await bot().type(refOf(page, 'Note'), 'between us', false);
    await bot().click(refOf(page, 'Press'));
    const said = frames.map((f) => f.state.doing);
    expect(said).toContain('Typing into “Note”');
    expect(said).toContain('Clicking “Press”');
    expect(JSON.stringify(frames)).not.toContain('between us');
    const { pointer, doing } = browsers.state(1)!;
    expect(doing).toBeNull();
    expect(pointer!.x).toBeLessThan(80);
    await bot().open(url('/item'), false);
    expect(browsers.state(1)!.pointer).toBeNull();
    leave();
  });

  it('keeps sign-ins when the browser closes and opens again', async () => {
    expect(await bot().open(url('/cookie'), false)).toContain('nobody');
    await browsers.close();
    browsers = start();
    expect(await bot().open(url('/cookie'), false)).toContain('who=me');
  });

  it('gives a bot of its own browser none of the others’ sign-ins, and removes it with the bot', async () => {
    const own = () => browsers.window({ threadId: 2, projectId: 1, home: botHome(7) });
    expect(await bot().open(url('/cookie'), false)).toContain('who=me');
    expect(await own().open(url('/cookie'), false)).toContain('nobody');
    expect(await own().open(url('/cookie'), false)).toContain('who=me');
    // Moved to the shared browser it has that one's, and its own waits unused.
    const moved = browsers.window({ threadId: 2, projectId: 1 });
    expect(moved.state().tabs).toEqual([]);
    const folder = path.join(dir, 'bot-browser');
    expect(readdirSync(folder)).toEqual(expect.arrayContaining(['bot-7', 'project-1']));
    await browsers.remove(botHome(7));
    expect(readdirSync(folder)).toContain('project-1');
    expect(readdirSync(folder)).not.toContain('bot-7');
    expect(await bot().open(url('/cookie'), false)).toContain('who=me');
  });

  it('closes the browser that rested longest when one more is needed', async () => {
    const at = (n: number) =>
      browsers.window({ threadId: 20 + n, projectId: 1, home: botHome(20 + n) });
    // Without what the tests before this one left open.
    await browsers.close();
    browsers = start();
    for (const n of [1, 2, 3]) await at(n).open(url('/cookie'), false);
    await expect(at(4).open(url('/cookie'), false)).rejects.toThrow('the most at once');
    at(1).usedAt -= 9 * 60_000;
    working.add(21);
    at(2).usedAt -= 5 * 60_000;
    at(3).usedAt -= 2 * 60_000;
    expect(await at(4).open(url('/cookie'), false)).toContain('nobody');
    working.clear();
    expect(browsers.find(21)).not.toBeNull();
    expect(browsers.find(22)).toBeNull();
    expect(browsers.find(23)).not.toBeNull();
  });

  it('validates browser_mark arguments', async () => {
    const browsers = {
      window: () => ({ mark: vi.fn().mockResolvedValue('ok') }),
    } as unknown as BotBrowsers;
    const thread = { threadId: 1, projectId: 1, agentId: 1, agentName: 'Forge' };
    await expect(
      callBrowserTool(browsers, thread, 'browser_mark', { note: 'Here' }),
    ).rejects.toThrow();
    await expect(
      callBrowserTool(browsers, thread, 'browser_mark', { ref: 'e1', name: 'Save', note: 'Here' }),
    ).rejects.toThrow();
    await expect(
      callBrowserTool(browsers, thread, 'browser_mark', { ref: 'e1', note: '   ' }),
    ).rejects.toThrow();
  });

  it('opens nothing for a bot that was removed meanwhile', async () => {
    const home = botHome(40);
    const opening = browsers
      .window({ threadId: 40, projectId: 1, home })
      .open(url('/cookie'), false)
      .catch((e: Error) => e.message);
    const removed = browsers.closeThread(40).then(() => browsers.remove(home));
    expect(await opening).toMatch(/closed/);
    await removed;
    expect(browsers.open).not.toContain(home);
    expect(readdirSync(path.join(dir, 'bot-browser'))).not.toContain('bot-40');
  });

  it('marks something on the page without pressing it, and clears on press or navigation', async () => {
    const page = await bot().open(url('/slow'), false);
    hits.length = 0;
    const marked = await bot().mark({ ref: refOf(page, 'Press') }, 'Press this to send');
    expect(marked).toContain('without pressing it');
    expect(hits.some((h) => h.includes('/pressed'))).toBe(false);
    const first = browsers.state(1)!.mark;
    expect(first).toMatchObject({
      note: 'Press this to send',
      label: '“Press”',
    });
    expect(first!.id).toBeTruthy();
    expect(first!.width).toBeGreaterThan(0);
    expect(first!.height).toBeGreaterThan(0);

    await bot().take('owner', { width: 640, height: 480, scale: 1 });
    const afterResize = browsers.state(1)!.mark;
    expect(afterResize).not.toBeNull();
    expect(afterResize!.x + afterResize!.width).toBeLessThanOrEqual(640);
    expect(afterResize!.y + afterResize!.height).toBeLessThanOrEqual(480);

    const cx = Math.round(afterResize!.x + afterResize!.width / 2);
    const cy = Math.round(afterResize!.y + afterResize!.height / 2);
    await bot().input([
      {
        type: 'mouse',
        kind: 'down',
        x: cx,
        y: cy,
        button: 'left',
        buttons: 1,
        clickCount: 1,
        modifiers: 0,
      },
      {
        type: 'mouse',
        kind: 'up',
        x: cx,
        y: cy,
        button: 'left',
        buttons: 0,
        clickCount: 1,
        modifiers: 0,
      },
    ]);
    expect(browsers.state(1)!.mark).toBeNull();
    await until(() => did('/pressed') > 0);

    await bot().take('bot');
    await bot().mark({ name: 'Press' }, 'Here again');
    expect(browsers.state(1)!.mark?.note).toBe('Here again');
    await bot().open(url('/item'), false);
    expect(browsers.state(1)!.mark).toBeNull();

    await bot().open(url('/'), false);
    await bot().mark({ name: 'Item' }, 'Link here');
    expect(browsers.state(1)!.mark?.note).toBe('Link here');
    await bot().take('owner');
    await bot().byOwner({ action: 'back' });
    expect(browsers.state(1)!.mark).toBeNull();
  });
});
