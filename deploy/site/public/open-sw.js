// Stands in front of every address of a computer's own place on the site (docs/WEB-APP.md, "Opening a
// computer"). The app that is shown there asks for its files and its data as it does at home. None of that
// exists on the site: each request is handed to the page that holds the sealed connection to the computer
// (open.js), and the computer's answer comes back the same way. The app's own files are kept in this browser
// as the computer last sent them, so that the next visit asks for less. Its data never is.

const SHELL = '/__pb/open';
/**
 * Which start of this worker asked. A browser may end a worker and start it again; what the one before had
 * open can no longer be heard, and the page lets go of it when it sees another name.
 */
const BORN = `${Date.now()}.${Math.random()}`;

/** Where the app's files are kept. Another number here lets go of what an older worker kept. */
const KEPT = 'pb-app-1';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) =>
  event.waitUntil(
    Promise.all([
      self.clients.claim(),
      caches
        .keys()
        .then((names) =>
          Promise.all(names.filter((name) => name !== KEPT).map((name) => caches.delete(name))),
        )
        .catch(() => {}),
    ]),
  ),
);
// A reload can leave the opening page without a controller even with this worker active.
// The other messages just keep the worker awake while an answer is still coming.
self.addEventListener('message', (event) => {
  if (
    event.data?.t === 'claim' &&
    event.source?.url &&
    new URL(event.source.url).pathname === SHELL
  )
    event.waitUntil(self.clients.claim());
});

async function shell() {
  const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  return (
    pages.find((page) => new URL(page.url).pathname === SHELL && page.frameType === 'top-level') ??
    pages.find((page) => new URL(page.url).pathname === SHELL) ??
    null
  );
}

const plain = (status, words) =>
  new Response(words, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });

/** One request to the computer. `more` are headers this worker adds to what the app asked with. */
async function through(request, more = []) {
  const page = await shell();
  if (!page) return plain(503, 'The connection to the computer is not open');
  const url = new URL(request.url);
  const body =
    request.method === 'GET' || request.method === 'HEAD'
      ? null
      : new Uint8Array(await request.arrayBuffer());
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    let feed = null;
    let over = false;
    const stream = new ReadableStream({
      start(controller) {
        feed = controller;
      },
      // The page that asked went away or stopped listening: the computer is told to stop too.
      cancel() {
        over = true;
        port1.postMessage({ t: 'stop' });
        port1.close();
      },
    });
    port1.onmessage = ({ data }) => {
      if (data.t === 'head') {
        const empty = [204, 205, 304].includes(data.status) || request.method === 'HEAD';
        try {
          resolve(
            new Response(empty ? null : stream, { status: data.status, headers: data.headers }),
          );
        } catch {
          resolve(plain(502, 'The computer answered with something a browser cannot show'));
        }
      } else if (data.t === 'chunk') {
        if (!over) feed.enqueue(data.bytes);
      } else if (data.t === 'end') {
        if (!over) feed.close();
        over = true;
        port1.close();
      } else if (data.t === 'fail') {
        if (!over) feed.error(new Error(data.why));
        over = true;
        // Only heard when no answer had begun.
        resolve(plain(502, data.why));
        port1.close();
      }
    };
    page.postMessage(
      {
        t: 'fetch',
        born: BORN,
        method: request.method,
        path: url.pathname + url.search,
        headers: [...request.headers, ...more],
        body,
      },
      body ? [port2, body.buffer] : [port2],
    );
  });
}

const unchanging = (answer) => /\bimmutable\b/i.test(answer.headers.get('cache-control') ?? '');

/**
 * A file of the app. What the app says never changes under its address is taken from here without asking. For
 * what carries a mark of its content (an ETag), the computer is asked whether it still has that mark, and
 * answers with a few bytes when it does. Everything else is asked for whole, as before.
 */
async function file(event) {
  const { request } = event;
  let store = null;
  let had = null;
  try {
    store = await caches.open(KEPT);
    had = (await store.match(request.url, { ignoreVary: true })) ?? null;
  } catch {
    // This browser keeps nothing (a private window, say).
  }
  if (had && unchanging(had)) return had;
  const mark = had?.headers.get('etag');
  const answer = await through(request, mark ? [['if-none-match', mark]] : []);
  if (had && mark && answer.status === 304) return had;
  if (!store) return answer;
  const rule = answer.headers.get('cache-control') ?? '';
  if (
    answer.status === 200 &&
    answer.body &&
    !/\b(no-store|private)\b/i.test(rule) &&
    (answer.headers.has('etag') || unchanging(answer))
  )
    event.waitUntil(store.put(request.url, answer.clone()).catch(() => {}));
  else if (had) event.waitUntil(store.delete(request.url).catch(() => {}));
  return answer;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  // Other sites, and this place's own page with its files and addresses, are asked as usual.
  if (url.origin !== self.location.origin || url.pathname.startsWith('/__pb/')) return;
  // The app lives inside projectbot.me/app, which frames this computer's shell. A top-level navigation here
  // (for instance opening a link in a new tab) goes straight back to projectbot.me/app so the address bar
  // never shows the computer's random subdomain.
  if (request.mode === 'navigate' && request.destination === 'document') {
    const page = url.pathname + url.search;
    const keep = page === '/' || url.pathname.startsWith('/api/') ? '' : `#${page}`;
    const parts = self.location.host.split('.');
    const host = parts[0];
    const account = `${self.location.protocol}//${parts.slice(1).join('.')}/app`;
    const query = /^[a-z2-9]{16}$/.test(host) ? `?open=${host}` : '';
    return event.respondWith(Response.redirect(`${account}${query}${keep}`, 302));
  }
  // Only the app's files are kept, and only when the page did not ask for them anew. What is under /api/ is
  // the owner's data: it is asked for every time and kept nowhere.
  const keeps =
    request.method === 'GET' &&
    !url.pathname.startsWith('/api/') &&
    !request.headers.has('range') &&
    request.cache !== 'no-store' &&
    request.cache !== 'reload';
  event.respondWith(keeps ? file(event) : through(request));
});
