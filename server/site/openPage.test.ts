// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://studio.example.test/__pb/open"}
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// The opening page as served. Only the transport is simulated here. open.test.ts drives
// the real Tunnel, including the signature checks, against the app and the site's relay.
const source = (name: string) => readFileSync(`deploy/site/public/${name}.js`, 'utf8');
const page = source('open').replace(/^import .* from '.\/tunnel.js';$/m, '');
const account = source('app');
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const content = () => document.body.textContent;
const frame = () => document.querySelector('iframe');
const opened = () => document.body.classList.contains('opened');
const header = '<header class="topbar"><a class="brand"><img><span>ProjectBot</span></a></header>';

/** jsdom doesn't download the app for us. Its document may load before React mounts. */
async function loadFrame(html = header) {
  return loadDocument(`<div id="root">${html}</div>`);
}
async function loadDocument(html: string, path?: string) {
  const view = frame()!;
  if (path) view.contentWindow!.history.replaceState(null, '', path);
  const doc = view.contentDocument!;
  doc.open();
  doc.write(`<!doctype html>${html}`);
  doc.close();
  await tick();
  view.dispatchEvent(new Event('load'));
  return doc;
}
const button = (name: string) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent === name);
const pending = () => new Promise<never>(() => {});
const stall = (signal: AbortSignal) =>
  new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  localStorage.clear();
  document.body.className = '';
  document.body.innerHTML = '<main id="open"></main><main id="app"></main>';
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

function context() {
  return {
    document,
    localStorage,
    sessionStorage,
    URL,
    URLSearchParams,
    AbortController,
    clearInterval,
    clearTimeout,
    setInterval,
    setTimeout,
    history: { replaceState: vi.fn() },
    window: Object.assign(new EventTarget(), {
      parent: { postMessage: vi.fn() },
      isSecureContext: true,
    }),
  };
}

function setup() {
  const sockets: Socket[] = [];
  class Socket {
    readyState = 0;
    onopen = () => {};
    onclose = (_event: { code: number }) => {};
    onmessage = (_event: { data: string }) => {};
    send = vi.fn();
    close = vi.fn(() => {
      this.readyState = 3;
    });
    constructor() {
      sockets.push(this);
    }
    async open() {
      this.readyState = 1;
      this.onopen();
      await tick();
    }
    drop(code = 1006) {
      this.readyState = 3;
      this.onclose({ code });
    }
  }
  const hello = vi.fn(async () => {});
  const enter = vi.fn(async (_input: { code?: string }): Promise<{ t: string; why?: string }> => ({
    t: 'ok',
  }));
  const gone = vi.fn();
  const request = vi.fn();
  class Tunnel {
    hello = hello;
    enter = enter;
    gone = gone;
    request = request;
  }
  const claim = vi.fn();
  const serviceWorker = Object.assign(new EventTarget(), {
    controller: {} as object | null,
    register: vi.fn(async () => ({})),
    ready: Promise.resolve({ active: { postMessage: claim } }),
  });
  const fetch = vi.fn(async (_path: string, _opts: RequestInit) => ({
    ok: true,
    json: async () => ({ name: 'Studio', key: 'known' }),
  }));
  const env = {
    ...context(),
    location: new URL('https://studio.example.test/__pb/open#ticket|/bots?chat=7'),
    fetch,
    WebSocket: Socket,
    Tunnel,
    fingerprintOf: async () => 'letters',
    navigator: { userAgent: 'A browser', serviceWorker },
  };
  async function start() {
    runInNewContext(page, env);
    await tick();
  }
  return { ...env, start, sockets, hello, enter, gone, request, serviceWorker, claim };
}

it('returns to the account when the site sends headers but never finishes the ticket reply', async () => {
  const app = setup();
  app.fetch.mockImplementationOnce(async (_, opts) => ({
    ok: true,
    json: () => stall(opts.signal!),
  }));
  await app.start();
  expect(content()).toContain('Checking your sign-in');
  await tick(15000);
  expect(content()).toContain('site could not be reached');
  expect(button('Try again')).toBeUndefined();
  button('Go to your account')!.click();
  expect(app.window.parent.postMessage).toHaveBeenCalledWith(
    { t: 'pb-account' },
    'https://example.test',
  );
  expect(app.sockets).toHaveLength(0);
});

it.each(['socket', 'hello', 'access', 'registration', 'activation'])(
  'recovers from a silent %s without replaying the ticket',
  async (stage) => {
    const app = setup();
    let release = () => {};
    if (stage === 'hello') app.hello.mockImplementationOnce(pending);
    if (stage === 'access') app.enter.mockImplementationOnce(pending);
    if (stage === 'registration') app.serviceWorker.register.mockImplementationOnce(pending);
    if (stage === 'activation')
      app.serviceWorker.ready = new Promise((resolve) => {
        release = () => resolve({ active: { postMessage: app.claim } });
      });
    await app.start();
    const first = app.sockets[0]!;
    if (stage !== 'socket') await first.open();
    await tick(15000);
    expect(first.close).toHaveBeenCalledOnce();
    expect(app.gone).toHaveBeenCalledOnce();
    expect(content()).toContain('Could not open Studio');
    button('Try again')!.click();
    first.drop(4006);
    release();
    await tick();
    expect(frame()).toBeNull();
    await app.sockets[1]!.open();
    await tick(3000);
    expect(app.fetch).toHaveBeenCalledOnce();
    expect(app.sockets).toHaveLength(2);
    expect(document.querySelectorAll('iframe')).toHaveLength(1);
    expect(frame()?.getAttribute('src')).toBe('/bots?chat=7');
    expect(opened()).toBe(false);
    await loadFrame();
    expect(opened()).toBe(true);
  },
);

it('takes a request to claim the page only from the opening page', () => {
  const claim = vi.fn(async () => {});
  const waitUntil = vi.fn();
  const self = Object.assign(new EventTarget(), { clients: { claim } });
  runInNewContext(source('open-sw'), { self, URL });
  const send = (path: string, t: string) => {
    const source = { url: new URL(path, location.origin).href };
    const event = Object.assign(new Event('message'), { source, data: { t }, waitUntil });
    self.dispatchEvent(event);
  };
  send('/bots', 'claim');
  send('/__pb/open', 'awake');
  expect(claim).not.toHaveBeenCalled();
  send('/__pb/open#/bots', 'claim');
  expect(claim).toHaveBeenCalledOnce();
  expect(waitUntil).toHaveBeenCalledWith(claim.mock.results[0]!.value);
});

it('waits for the worker to control this page before asking for the app', async () => {
  const app = setup();
  app.serviceWorker.controller = null;
  await app.start();
  await app.sockets[0]!.open();
  expect(app.claim).toHaveBeenCalledWith({ t: 'claim' });
  expect(frame()).toBeNull();
  app.serviceWorker.controller = {};
  app.serviceWorker.dispatchEvent(new Event('controllerchange'));
  await tick();
  expect(frame()?.getAttribute('src')).toBe('/bots?chat=7');
  expect(app.enter).toHaveBeenCalledOnce();
});

it('lets a late controller claim finish only the current connection', async () => {
  const app = setup();
  app.serviceWorker.controller = null;
  await app.start();
  await app.sockets[0]!.open();
  await tick(15000);
  expect(content()).toContain('Could not open Studio');
  button('Try again')!.click();
  app.serviceWorker.controller = {};
  app.serviceWorker.dispatchEvent(new Event('controllerchange'));
  await tick();
  expect(frame()).toBeNull();
  await app.sockets[1]!.open();
  expect(frame()?.getAttribute('src')).toBe('/bots?chat=7');
  expect(app.fetch).toHaveBeenCalledOnce();
});

const missedPage = '<html data-pb-missed><body>Reload this tab</body></html>';

it('reopens only the missed page without another ticket or connection', async () => {
  const app = setup();
  await app.start();
  await app.sockets[0]!.open();
  const first = frame()!;
  await loadDocument(missedPage);
  expect(opened()).toBe(false);
  expect(frame()).not.toBe(first);
  expect(frame()?.getAttribute('src')).toBe('/bots?chat=7');
  first.dispatchEvent(new Event('load'));
  await loadFrame();
  expect(opened()).toBe(true);
  expect(app.sockets).toHaveLength(1);
  expect(app.fetch).toHaveBeenCalledOnce();
  expect(app.enter).toHaveBeenCalledOnce();
  expect(app.request).not.toHaveBeenCalled();
});

it('recovers a later navigation at the new address including its query and fragment', async () => {
  const app = setup();
  await app.start();
  await app.sockets[0]!.open();
  await loadFrame();
  const path = '/projects/4?tab=files#notes';
  await loadDocument(missedPage, path);
  expect(opened()).toBe(false);
  expect(frame()?.getAttribute('src')).toBe(path);
  await loadFrame();
  expect(opened()).toBe(true);
  expect(app.sockets).toHaveLength(1);
});

it.each(['/api/me', '/__pb/enter'])('does not retry a marked reply for %s', async (path) => {
  const app = setup();
  await app.start();
  await app.sockets[0]!.open();
  await loadDocument(missedPage, path);
  expect(frame()).toBeNull();
  button('Try again')!.click();
  await app.sockets[1]!.open();
  expect(frame()?.getAttribute('src')).toBe('/bots?chat=7');
  expect(app.fetch).toHaveBeenCalledOnce();
});

it('offers a fresh connection after two misses without showing the failed page', async () => {
  const app = setup();
  await app.start();
  await app.sockets[0]!.open();
  await loadDocument(missedPage);
  await loadDocument(missedPage);
  expect(opened()).toBe(false);
  expect(frame()).toBeNull();
  expect(content()).toContain('Could not open Studio');
  expect(button('Go to your account')).toBeDefined();
  await tick(20000);
  expect(app.sockets).toHaveLength(1);
  button('Try again')!.click();
  await app.sockets[1]!.open();
  expect(frame()?.getAttribute('src')).toBe('/bots?chat=7');
  await loadFrame();
  expect(opened()).toBe(true);
  expect(app.fetch).toHaveBeenCalledOnce();
});

it('never presents raw JSON or retries an unmarked reply', async () => {
  const app = setup();
  await app.start();
  await app.sockets[0]!.open();
  await loadDocument('<pre>{"error":"There is nothing at this address"}</pre>');
  expect(opened()).toBe(false);
  expect(frame()).toBeNull();
  expect(content()).not.toContain('There is nothing');
  expect(button('Try again')).toBeDefined();
  expect(app.sockets).toHaveLength(1);
});

it('stops retrying a dropped first connection and never retries a refusal', async () => {
  const app = setup();
  await app.start();
  app.sockets[0]!.drop();
  await tick(3000);
  app.sockets[1]!.drop();
  await tick(30000);
  expect(app.sockets).toHaveLength(2);
  button('Try again')!.click();
  app.sockets[2]!.drop(4006);
  await tick(30000);
  expect(content()).toContain('sign-in ended');
  expect(button('Try again')).toBeUndefined();
  expect(app.sockets).toHaveLength(3);
});

it('never tries the socket after the site changed the remembered key', async () => {
  const app = setup();
  localStorage.setItem('pb.key', 'another');
  await app.start();
  await tick(30000);
  expect(content()).toContain('not the computer');
  expect(app.sockets).toHaveLength(0);
  expect(button('Try again')).toBeUndefined();
});

it('does not turn a failed proof into an automatic retry or send a code', async () => {
  const app = setup();
  app.hello.mockRejectedValueOnce(new Error('rejected'));
  await app.start();
  await app.sockets[0]!.open();
  app.sockets[0]!.drop();
  await tick(30000);
  expect(content()).toContain('did not prove');
  expect(app.enter).not.toHaveBeenCalled();
  expect(app.sockets).toHaveLength(1);
});

it('allows time to type an old computer’s code and discards late submissions', async () => {
  const app = setup();
  app.enter.mockResolvedValueOnce({ t: 'no', why: 'code' }).mockImplementationOnce(pending);
  await app.start();
  await app.sockets[0]!.open();
  await tick(30000);
  app.sockets[0]!.onmessage({ data: 'pong' });
  const form = document.querySelector('form')!;
  form.querySelector('input')!.value = '123456';
  form.requestSubmit();
  form.requestSubmit();
  await tick(15000);
  button('Try again')!.click();
  await app.sockets[1]!.open();
  form.requestSubmit();
  expect(app.enter.mock.calls.map(([a]) => a.code)).toEqual([undefined, '123456', undefined]);
  expect(frame()).not.toBeNull();
});

it('reveals the first page and its dot together at the right edge and centre of the text', async () => {
  const app = setup();
  await app.start();
  await app.sockets[0]!.open();
  const focus = vi.spyOn(frame()!, 'focus');
  expect(opened()).toBe(false);
  expect(content()).toContain('Loading ProjectBot');
  expect(document.querySelector('#open .spin')).not.toBeNull();
  // Downloading the app may take longer than a connection step.
  await tick(16000);
  const doc = await loadFrame('');
  expect(opened()).toBe(false);
  doc.getElementById('root')!.innerHTML =
    header + '<div class="app-main"><main aria-busy="true"></main></div>';
  const word = doc.querySelector('.brand span')!;
  const rect = vi.spyOn(word, 'getBoundingClientRect').mockReturnValue(new DOMRect(48, 16, 80, 20));
  await tick(300);
  expect(opened()).toBe(false);
  doc.querySelector('main')!.outerHTML = '<main><div aria-busy="true"></div></main>';
  await tick(300);
  expect(opened()).toBe(false);
  expect(focus).not.toHaveBeenCalled();
  doc.querySelector('main')!.innerHTML = '<h1>Projects</h1>';
  await tick(300);
  expect(opened()).toBe(true);
  const bar = document.querySelector<HTMLElement>('.bar')!;
  expect(bar.hidden).toBe(false);
  expect(bar.querySelector('.bar-dot.live')).not.toBeNull();
  expect(bar.style.getPropertyValue('--bar-left')).toBe('128px');
  expect(bar.style.getPropertyValue('--bar-top')).toBe('26px');
  rect.mockReturnValue(new DOMRect(108, 12, 79.5, 19));
  app.window.dispatchEvent(new Event('resize'));
  expect(bar.style.getPropertyValue('--bar-left')).toBe('187.5px');
  expect(bar.style.getPropertyValue('--bar-top')).toBe('21.5px');
  doc.querySelector('header')!.classList.add('is-searching');
  await tick(300);
  expect(bar.hidden).toBe(true);
  doc.querySelector('header')!.classList.remove('is-searching');
  await tick(300);
  expect(bar.hidden).toBe(false);
  expect(focus).toHaveBeenCalledOnce();
});

it('ignores a late first page after the sign-in ends', async () => {
  const app = setup();
  await app.start();
  await app.sockets[0]!.open();
  const view = frame()!;
  app.sockets[0]!.drop(4006);
  view.dispatchEvent(new Event('load'));
  await tick(600);
  expect(content()).toContain('sign-in ended');
  expect(opened()).toBe(false);
});

it('preserves the same frame and forwards queued requests once after a missed heartbeat', async () => {
  const app = setup();
  await app.start();
  const first = app.sockets[0]!;
  await first.open();
  await loadFrame();
  const original = frame()!;
  await tick(25000);
  expect(first.send).toHaveBeenCalledWith('ping');
  first.onmessage({ data: 'pong' });
  await tick(25000);
  expect(first.close).not.toHaveBeenCalled();
  await tick(15000);
  expect(document.querySelector('.bar')!.textContent).toContain('again');
  expect(document.querySelector('.bar.away')).not.toBeNull();
  app.serviceWorker.dispatchEvent(
    new MessageEvent('message', { data: { t: 'fetch', born: '1' }, ports: [{} as MessagePort] }),
  );
  expect(app.request).not.toHaveBeenCalled();
  await tick(3000);
  await app.sockets[1]!.open();
  expect(app.request).toHaveBeenCalledOnce();
  expect(frame()).toBe(original);
  // Connected again: the pill beside the logo is green and names the computer (PB-116).
  expect(document.querySelector('.bar')!.textContent).toContain('Studio');
  expect(document.querySelector('.bar-dot.live')).not.toBeNull();
  expect(document.querySelector('.bar.away')).toBeNull();
});

it('stops waiting for a silent account lookup and lets the owner try again', async () => {
  const fetch = vi.fn((_: string, opts: RequestInit) => stall(opts.signal!));
  runInNewContext(account, { ...context(), location: new URL('https://example.test/app'), fetch });
  await tick(15000);
  expect(content()).toContain('site took too long');
  button('Try again')!.click();
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('keeps the most recent computer selection when an earlier ticket arrives late', async () => {
  let finish = () => {};
  const computers = ['a', 'b'].map((id) => ({ id, name: id, opens: true, online: true }));
  const fetch = async (path: string) => {
    if (path === '/api/me') return { ok: true, json: async () => ({ computers, sessions: [] }) };
    const id = path.split('/')[3];
    if (id === 'a')
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
    return {
      ok: true,
      json: async () => ({ address: `https://${id}.example.test/__pb/open`, ticket: id }),
    };
  };
  runInNewContext(account, { ...context(), location: new URL('https://example.test/app'), fetch });
  await tick();
  for (const open of document.querySelectorAll('button'))
    if (open.textContent === 'Open') open.click();
  await tick();
  finish();
  await tick();
  expect(frame()?.title).toBe('b');
  expect(sessionStorage.getItem('pb.open')).toBe('b');
  await tick(15000);
  button('Go to your account')!.click();
  await tick();
  expect(frame()).toBeNull();
  expect(sessionStorage.getItem('pb.open')).toBeNull();
  expect(content()).toContain('Your computers');
});

it('returns the Open button after a ticket timeout', async () => {
  const fetch = (path: string, opts: RequestInit) =>
    path === '/api/me'
      ? {
          ok: true,
          json: async () => ({
            computers: [{ name: 'Studio', id: 'a', opens: true }],
            sessions: [],
          }),
        }
      : stall(opts.signal!);
  runInNewContext(account, { ...context(), location: new URL('https://example.test/app'), fetch });
  await tick();
  button('Open')!.click();
  expect(button('Open')!.disabled).toBe(true);
  await tick(15000);
  expect(content()).toContain('site took too long');
  expect(button('Open')!.disabled).toBe(false);
  expect(frame()).toBeNull();
});

it.each(['off', 'out'])('honours an explicit %s reply even after a late close', async (why) => {
  const app = setup();
  app.enter.mockResolvedValueOnce({ t: 'no', why });
  await app.start();
  await app.sockets[0]!.open();
  app.sockets[0]!.drop();
  await tick(45000);
  expect(app.sockets).toHaveLength(1);
  expect(content()).toContain(why === 'off' ? 'does not let itself' : 'signed out');
  expect(frame()).toBeNull();
});

it('offers recovery when the browser refuses worker registration', async () => {
  const app = setup();
  app.serviceWorker.register.mockRejectedValueOnce(new Error('denied'));
  await app.start();
  await app.sockets[0]!.open();
  expect(content()).toContain('Allow site data');
  button('Try again')!.click();
  await app.sockets[1]!.open();
  expect(frame()).not.toBeNull();
});
