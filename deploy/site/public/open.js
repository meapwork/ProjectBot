// The one page at a computer's own address on the site (docs/WEB-APP.md, "Opening a computer"). It holds the
// sealed connection to that computer (tunnel.js), asks for a code when the computer wants one, and then shows
// the computer's own app in a frame. What that app asks for comes here from open-sw.js and goes through the
// connection. Everything is put on this page as text, never as markup.
import { Tunnel, fingerprintOf } from './tunnel.js';

const root = document.getElementById('open');
/** Kept at this address only: the computer's key as first seen, and what the computer gave this browser. */
const PIN = 'pb.key';
const DEVICE = 'pb.device';
/** Kept in this tab only: where in the app to go, over the way round by the account's page. */
const PATH = 'pb.path';
const AWAKE_MS = 20000;
const FOLLOW_MS = 300;
const WAIT_MS = 15000;
const AGAIN_MS = 3000;
const accountOrigin = `${location.protocol}//${location.host.split('.').slice(1).join('.')}`;
const account = `${accountOrigin}/app`;
const embedded = window.parent !== window;
const toParent = (msg) => embedded && window.parent.postMessage(msg, accountOrigin);
const goAccount = () => (embedded ? toParent({ t: 'pb-account' }) : location.assign(account));

let info = null;
let letters = '';
let lastPath = '';
let lastTitle = '';
/** The connection, once the computer let this browser in. */
let tunnel = null;
/** What the app asked for while the connection was away. */
const waiting = [];
let frame = null;
/** Only the current attempt can open the frame or schedule a reconnect. */
let line = null;
let reconnect = 0;
/** Where in the app to begin. */
let goal = null;
/** This browser signed itself out here. */
let left = false;
/** What is being answered now, and which start of the service worker asked for it (open-sw.js). */
const answering = new Set();
let born = '';
let worker = null;
const bar = document.createElement('div');
bar.className = 'bar';
bar.setAttribute('role', 'status');
bar.setAttribute('tabindex', '0');

function el(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props))
    if (value !== false && value != null) node.setAttribute(key, value === true ? '' : value);
  for (const kid of kids.flat()) if (kid != null && kid !== false) node.append(kid);
  return node;
}

/** The dot beside the app's name turns amber and shows the computer's name during a reconnect. */
const barDot = el('span', { class: 'bar-dot live', 'aria-hidden': 'true' });
const barWords = el('span', { class: 'bar-words' });
bar.append(barDot, barWords);
function setBar(live, words) {
  barDot.className = `bar-dot ${live ? 'live' : 'away'}`;
  barWords.textContent = words;
  bar.classList.toggle('away', !live);
}

/** The turning ring shown while a step is being waited on (site.css `.spin`). */
const spin = () => el('span', { class: 'spin', 'aria-hidden': 'true' });

/** A whole page of words, in place of the app. A waiting ring, when there is one, stands above the heading. */
function page(title, words, ...more) {
  document.body.classList.remove('opened');
  const rest = more.flat();
  const rings = rest.filter((node) => node?.classList?.contains('spin'));
  root.replaceChildren(
    ...rings,
    el('h1', {}, title),
    el('p', { class: 'lead', role: 'status' }, words),
    ...rest.filter((node) => !node?.classList?.contains('spin')),
  );
}
function again() {
  const button = el('button', { type: 'button', class: 'button' }, 'Try again');
  button.addEventListener('click', () => connect(), { once: true });
  return el('div', { class: 'stack' }, button, toAccount('plain'));
}
const toAccount = (style = 'button') => {
  if (!embedded) return el('a', { class: style, href: account }, 'Go to your account');
  const button = el('button', { type: 'button', class: style }, 'Go to your account');
  button.addEventListener('click', goAccount);
  return button;
};

function browserName() {
  const agent = navigator.userAgent;
  const browser = /Edg\//.test(agent)
    ? 'Edge'
    : /Firefox\//.test(agent)
      ? 'Firefox'
      : /Chrome\//.test(agent)
        ? 'Chrome'
        : /Safari\//.test(agent)
          ? 'Safari'
          : 'A browser';
  const system = /Android/.test(agent)
    ? 'Android'
    : /iPhone|iPad/.test(agent)
      ? 'iPhone or iPad'
      : /Windows/.test(agent)
        ? 'Windows'
        : /Mac OS X/.test(agent)
          ? 'Mac'
          : /Linux/.test(agent)
            ? 'Linux'
            : '';
  return system ? `${browser} on ${system}` : browser;
}

// ---- Where the app is

/**
 * An address of the app, as it stands after the # of this page's own. Never another website, this place's own
 * files or the app's data: a link that somebody sends may name a page to look at, and nothing else.
 */
function pathOf(hash) {
  const said = (hash ?? '').replace(/^#/, '');
  if (!said.startsWith('/')) return null;
  let url;
  try {
    url = new URL(said, location.origin);
  } catch {
    return null;
  }
  if (
    url.origin !== location.origin ||
    url.pathname.startsWith('//') ||
    /^\/(__pb|api)(\/|$)/.test(url.pathname)
  )
    return null;
  return url.pathname + url.search + url.hash;
}

/**
 * Keeps this page's address and title with the app's, so that a reload or a kept address goes there again.
 * Looked at a few times a second: the app changes its address in ways that this page is not told about, and
 * a page of it that is still loading has not said that it is there.
 */
function follow() {
  if (!frame) return;
  let at;
  let title;
  try {
    at = frame.contentWindow.location;
    if (at.protocol !== location.protocol || at.host !== location.host) return;
    if (!frame.contentDocument.getElementById('root')) return;
    title = frame.contentDocument.title;
  } catch {
    return;
  }
  const path = pathOf(`#${at.pathname}${at.search}${at.hash}`) ?? '/';
  if (embedded) {
    if (path !== lastPath) {
      lastPath = path;
      toParent({ t: 'pb-path', path });
    }
  } else {
    const hash = path === '/' ? '' : `#${path}`;
    if (location.hash !== hash) history.replaceState(null, '', location.pathname + hash);
  }
  const named = title.endsWith('ProjectBot')
    ? `${title.slice(0, -10)}${info.name} · ProjectBot`
    : title;
  if (named && document.title !== named) document.title = named;
  if (embedded && named && named !== lastTitle) {
    lastTitle = named;
    toParent({ t: 'pb-title', title: named });
  }
  if (document.body.classList.contains('opened')) placeBar();
  else showApp();
}
setInterval(follow, FOLLOW_MS);
window.addEventListener('resize', placeBar);

function loadApp() {
  page(`Reaching ${info.name}`, 'Loading ProjectBot.', spin(), toAccount('plain'));
  const view = el('iframe', {
    class: 'whole',
    title: info.name,
    src: goal ?? '/',
    allow: 'clipboard-read; clipboard-write; fullscreen',
  });
  view.addEventListener('load', () => {
    if (frame === view) showApp();
  });
  frame = view;
  document.body.append(view, bar);
}

/** The frame can finish loading before React draws its first page. Keep the opening screen until
 * that page replaces its placeholders. Later navigation and reconnects leave the app in place. */
function showApp() {
  if (!frame || !tunnel || left) return;
  const doc = frame.contentDocument;
  if (doc && (doc.URL === 'about:blank' || doc.readyState !== 'complete')) return;
  const app = doc?.contentType === 'text/html' && doc.getElementById('root');
  if (!app) {
    // Only the site's response to an unhandled frame GET has this mark. A fresh frame gives
    // the worker one more chance without repeating a ticket, a sign-in or a request to the app.
    const missed = doc?.documentElement?.hasAttribute('data-pb-missed');
    const at = doc?.location;
    const path = at && pathOf(at.pathname + at.search + at.hash);
    goal = path || lastPath || goal;
    frame.remove();
    frame = null;
    bar.remove();
    if (missed && path && !line.missed) {
      line.missed = true;
      return loadApp();
    }
    retire(line);
    return page(
      `Could not open ${info.name}`,
      'Your computer connected, but the app page didn’t load.',
      again(),
    );
  }
  if (document.body.classList.contains('opened') || !app.firstElementChild) return;
  if (
    app.querySelector('.app-main > [aria-busy="true"], .app-main > main > [aria-busy="true"]') &&
    !app.querySelector('.app-main .error-banner')
  )
    return;
  line.missed = false;
  placeBar();
  document.body.classList.add('opened');
  frame.focus();
}

/** Anchor the dot to the text itself. An error page or a phone search has no visible wordmark. */
function placeBar() {
  const doc = frame?.contentDocument;
  const box = doc?.querySelector('.brand > span')?.getBoundingClientRect();
  bar.hidden = !box?.width || !box.height || Boolean(doc.querySelector('.topbar.is-searching'));
  if (bar.hidden) return;
  bar.style.setProperty('--bar-left', `${box.right}px`);
  bar.style.setProperty('--bar-top', `${box.top + box.height / 2}px`);
}

// The address was changed by hand, or a link to another page of this computer was opened in this tab.
window.addEventListener('hashchange', () => {
  const path = pathOf(location.hash);
  if (!frame || !path) return;
  const at = frame.contentWindow.location;
  if (at.pathname + at.search + at.hash !== path) at.replace(path);
});

// ---- What the app in the frame asks for

function requested(event) {
  const port = event.ports[0];
  const asked = event.data;
  if (asked?.t !== 'fetch' || !port) return;
  if (asked.born !== born) {
    // The worker started again. Nobody hears what the one before asked for, so the computer is told to stop.
    for (const one of [...answering]) one.stop();
    born = asked.born;
  }
  const run = () => {
    const one = { stop: () => {} };
    answering.add(one);
    const stop = tunnel.request(asked, {
      head: (status, headers) => port.postMessage({ t: 'head', status, headers }),
      chunk: (bytes) => {
        const copy = bytes.slice();
        port.postMessage({ t: 'chunk', bytes: copy }, [copy.buffer]);
      },
      end: () => {
        answering.delete(one);
        port.postMessage({ t: 'end' });
      },
      fail: (why) => {
        answering.delete(one);
        port.postMessage({ t: 'fail', why });
      },
    });
    one.stop = () => {
      if (answering.delete(one)) stop();
    };
    port.onmessage = (stopped) => stopped.data?.t === 'stop' && one.stop();
  };
  if (tunnel) return run();
  // The connection is being made again. A request waits a little for it, so that the app does not give up.
  waiting.push(run);
  setTimeout(() => {
    const at = waiting.indexOf(run);
    if (at < 0) return;
    waiting.splice(at, 1);
    port.postMessage({ t: 'fail', why: 'The computer could not be reached' });
  }, WAIT_MS);
}

// While an answer is still coming (a terminal, a preview), the worker hears from here, so that a browser does
// not take it for idle and end it with the answer.
setInterval(() => {
  if (answering.size) (navigator.serviceWorker.controller ?? worker)?.postMessage({ t: 'awake' });
}, AWAKE_MS);

// The app shows two things in its Settings that only this page can do (SiteLinkPanel.tsx).
// When embedded in projectbot.me/app, the parent sends back/forward navigation here.
window.addEventListener('message', (event) => {
  if (embedded && event.source === window.parent && event.origin === accountOrigin) {
    if (event.data?.t === 'pb-go') {
      const next = pathOf(event.data.path);
      if (!frame || !next) return;
      const at = frame.contentWindow.location;
      if (at.pathname + at.search + at.hash !== next) at.replace(next);
    }
    return;
  }
  if (!frame || event.source !== frame.contentWindow || event.origin !== location.origin) return;
  if (event.data?.t === 'pb-account') goAccount();
  else if (event.data?.t === 'pb-leave') void leave();
});

/** Signs this browser out of this computer: the computer forgets it, and the site its way in to this address. */
async function leave() {
  left = true;
  clearTimeout(reconnect);
  tunnel?.words({ t: 'leave' });
  try {
    localStorage.removeItem(DEVICE);
  } catch {
    // A browser that now blocks site data still has to end its session.
  }
  // The app's files that the worker kept go too.
  void globalThis.caches
    ?.keys()
    .then((names) => Promise.all(names.map((name) => caches.delete(name))))
    .catch(() => {});
  const current = line;
  // The computer closes the connection when it has heard. If it does not, this does.
  setTimeout(() => current && retire(current), 2000);
  frame?.remove();
  frame = null;
  lastPath = '';
  history.replaceState(null, '', location.pathname);
  document.title = `${info.name} · ProjectBot`;
  if (embedded) toParent({ t: 'pb-title', title: `${info.name} · ProjectBot` });
  try {
    await post('/__pb/leave', {});
  } catch {
    // The computer has forgotten this browser all the same.
  }
  page(
    `This browser is signed out of ${info.name}`,
    'Your account stays signed in here, and can open it again. On a computer that is not yours, sign out there too.',
    toAccount(),
  );
}

async function opened(current) {
  if (!frame) {
    expectReply(current, 'Preparing this browser.', 'This browser took too long to start the app.');
    const reg = await navigator.serviceWorker.register('/__pb/sw.js', { scope: '/' });
    if (line !== current || left) return;
    // Registration checks for changes. An existing worker can serve this visit during an update.
    if (reg.active) void reg.update().catch(() => {});
    const fresh = reg.installing ?? reg.waiting;
    if (fresh) {
      await new Promise((done) => {
        const finish = () => {
          clearTimeout(timer);
          fresh.removeEventListener('statechange', check);
          done();
        };
        const timer = setTimeout(finish, 5000);
        const check = () => {
          if (fresh.state === 'activated' || fresh.state === 'redundant') finish();
        };
        fresh.addEventListener('statechange', check);
        check();
      });
    }
    if (line !== current || left) return;
    const ready = await navigator.serviceWorker.ready;
    if (line !== current || left) return;
    worker = ready.active;
    // ready means there is an active worker. After a reload it may not control this tab yet.
    // Keep the browser setup deadline running until it takes over.
    if (!navigator.serviceWorker.controller) {
      await new Promise((resolve) => {
        current.controlled = resolve;
        worker.postMessage({ t: 'claim' });
      });
      if (line !== current || left) return;
      current.controlled = null;
    }
    loadApp();
  }
  clearTimeout(current.deadline);
  tunnel = current.connection;
  setBar(true, info.name);
  for (const run of waiting.splice(0)) run();
  showApp();
}

// ---- Being let in

function askCode(current, answer) {
  clearTimeout(current.deadline);
  const input = el('input', {
    class: 'code',
    inputmode: 'numeric',
    autocomplete: 'one-time-code',
    maxlength: '6',
    pattern: '[0-9]{6}',
    required: true,
    'aria-label': 'Code from your authenticator app',
    placeholder: '000000',
  });
  const go = el('button', { type: 'submit', class: 'button' }, 'Open');
  const problem = el('p', { class: 'problem', role: 'alert' });
  if (answer.why === 'wrong')
    problem.textContent = `That code is not right. ${answer.left} ${answer.left === 1 ? 'try' : 'tries'} left.`;
  if (answer.why === 'wait')
    problem.textContent = `Too many wrong codes. Try again in ${answer.wait > 5400 ? `${Math.ceil(answer.wait / 3600)} hours` : `${Math.ceil(answer.wait / 60)} minutes`}.`;
  const form = el('form', { class: 'row' }, input, go);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (go.disabled || line !== current || left) return;
    go.disabled = true;
    void letIn(current, input.value);
  });
  page(
    `Open ${info.name}`,
    'Type the code that your authenticator app shows for this computer.',
    form,
    problem,
    el(
      'p',
      { class: 'note' },
      `Check first that these letters are the ones ${info.name} shows under Settings, Access:`,
    ),
    el('p', { class: 'letters' }, letters),
  );
  input.focus();
}

async function letIn(current, code) {
  expectReply(current, 'Checking access.', 'The computer did not answer the request to open it.');
  try {
    const device = localStorage.getItem(DEVICE);
    // A ProjectBot from before 2026-12-29 asks for a code, or for what it gave this browser the last time.
    const answer = await current.connection.enter({
      label: browserName(),
      ...(code ? { code } : device ? { device } : {}),
    });
    if (line !== current || left) return;
    if (answer.t === 'ok') {
      if (answer.device) localStorage.setItem(DEVICE, answer.device);
      localStorage.setItem(PIN, info.key);
      return await opened(current);
    }
    if (answer.why === 'off') {
      retire(current);
      return page(
        `${info.name} does not let itself be opened from here`,
        'Turn that on in its Settings, Access, on the computer itself.',
        again(),
      );
    }
    if (answer.why === 'out') {
      retire(current);
      return page(
        `This browser was signed out on ${info.name}`,
        'If you did that by mistake, sign out of your account here and sign in again.',
        toAccount(),
      );
    }
    if (!code && device) localStorage.removeItem(DEVICE);
    askCode(current, answer);
  } catch {
    if (!retire(current) || left) return;
    page(
      'This browser could not open the app',
      'Allow site data and service workers in a regular browser window, then try again.',
      again(),
    );
  }
}

// ---- The connection

/** A socket may report its close well after another try. Stop its work before starting a new one. */
function retire(current) {
  if (line !== current) return false;
  line = null;
  tunnel = null;
  clearTimeout(current.deadline);
  clearTimeout(current.pong);
  clearInterval(current.beat);
  current.controlled?.();
  current.connection.gone();
  current.socket.close();
  return true;
}

/** Each step waits for its own reply. Time spent typing a code does not count. */
function expectReply(current, step, problem) {
  clearTimeout(current.deadline);
  if (!document.body.classList.contains('opened'))
    page(`Reaching ${info.name}`, step, spin(), toAccount('plain'));
  current.deadline = setTimeout(() => {
    if (!retire(current) || left) return;
    if (document.body.classList.contains('opened')) return retry();
    page(`Could not open ${info.name}`, problem, again());
  }, WAIT_MS);
}

/** Keep the app and any drafts in place during a network change. */
function retry() {
  if (document.body.classList.contains('opened')) setBar(false, `Reaching ${info.name} again`);
  else
    page(
      `Reaching ${info.name}`,
      'The connection closed. Trying again.',
      spin(),
      toAccount('plain'),
    );
  reconnect = setTimeout(() => connect(true), AGAIN_MS);
}

function disconnected(current, code) {
  if (!retire(current) || left) return;
  if (code === 4006)
    return page(
      'Your sign-in ended',
      'Sign in to your account again to open this computer.',
      toAccount(),
    );
  if (code === 4005)
    return page(
      'Too many browsers have this computer open',
      'Close it in another tab or on another device, then try again.',
      again(),
    );
  if (!document.body.classList.contains('opened') && (code === 4004 || current.retried))
    return page(
      `${info.name} cannot be reached right now`,
      'Check your connection and make sure ProjectBot is running on that computer with opening from the site turned on.',
      again(),
    );
  retry();
}

function connect(retried = false) {
  if (left || line) return;
  clearTimeout(reconnect);
  let socket;
  try {
    socket = new WebSocket(
      `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/__pb/socket`,
    );
  } catch {
    return page(
      'This browser blocked the connection',
      'Check the settings for this site.',
      again(),
    );
  }
  socket.binaryType = 'arraybuffer';
  const connection = new Tunnel((bytes) => socket.readyState === 1 && socket.send(bytes), info.key);
  const current = { socket, connection, retried };
  line = current;
  expectReply(
    current,
    'Connecting to your computer.',
    'Check your connection and make sure ProjectBot is running on the computer.',
  );
  socket.onopen = async () => {
    if (line !== current || left) return;
    expectReply(
      current,
      'Checking the computer’s identity.',
      'The computer did not finish confirming its identity.',
    );
    current.beat = setInterval(() => {
      if (socket.readyState !== 1 || left) return;
      socket.send('ping');
      if (!current.pong) current.pong = setTimeout(() => disconnected(current), WAIT_MS);
    }, 25000);
    try {
      await connection.hello();
    } catch {
      if (socket.readyState !== 1 || !retire(current) || left) return;
      return page(
        'This computer did not prove that it is yours',
        `What answered is not signed with the key of ${info.name}. Nothing was sent to it. Try again later, and tell us if it stays so.`,
        again(),
      );
    }
    if (line !== current || left) return;
    connection.onGone = () => disconnected(current);
    void letIn(current);
  };
  socket.onmessage = (event) => {
    if (line !== current) return;
    if (event.data === 'pong') {
      clearTimeout(current.pong);
      current.pong = 0;
    } else if (typeof event.data !== 'string') connection.got(event.data);
  };
  socket.onclose = (event) => disconnected(current, event.code);
}

/** Stop waiting for the site even if the headers arrived but its answer did not. */
async function post(path, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), WAIT_MS);
  try {
    const res = await fetch(path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-ProjectBot': '1' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    return res.ok ? await res.json() : null;
  } finally {
    clearTimeout(timer);
  }
}

async function start() {
  if (!embedded) {
    const after = location.hash.slice(1);
    const split = after.indexOf('|');
    const hashPath = after.startsWith('/') ? after : split >= 0 ? after.slice(split + 1) : '';
    const keep = pathOf(hashPath) ?? pathOf(sessionStorage.getItem(PATH));
    const host = location.hostname.split('.')[0];
    const query = /^[a-z2-9]{16}$/.test(host) ? `?open=${host}` : '';
    location.replace(`${account}${query}${keep && keep !== '/' ? `#${keep}` : ''}`);
    return;
  }
  toParent({ t: 'pb-ready' });
  if (!navigator.serviceWorker || !window.isSecureContext)
    return page(
      'This browser cannot open a computer',
      'It needs a browser window that is not private, with service workers allowed.',
      toAccount(),
    );
  navigator.serviceWorker.addEventListener('message', requested);
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (navigator.serviceWorker.controller) line?.controlled?.();
  });
  const after = location.hash.slice(1);
  const split = after.indexOf('|');
  const ticket = after.startsWith('/') ? '' : split >= 0 ? after.slice(0, split) : after;
  const hashPath = after.startsWith('/') ? after : split >= 0 ? after.slice(split + 1) : '';
  // Where to go in the app: named after the #, or kept from before the way round by the account's page.
  goal = pathOf(hashPath) ?? pathOf(sessionStorage.getItem(PATH));
  sessionStorage.removeItem(PATH);
  if (ticket) history.replaceState(null, '', location.pathname + (goal ? `#${goal}` : ''));
  page('Opening your computer', 'Checking your sign-in.', spin(), toAccount('plain'));
  try {
    info = await post('/__pb/enter', ticket ? { ticket } : {});
  } catch {
    return page(
      'The site could not be reached',
      'Check your connection, then open this computer from your account again.',
      toAccount(),
    );
  }
  if (!info) {
    if (goal) sessionStorage.setItem(PATH, goal);
    return page(
      'Open this computer from your account',
      'Choose the computer again to get a fresh link.',
      toAccount(),
    );
  }
  document.title = `${info.name} · ProjectBot`;
  letters = await fingerprintOf(info.key);
  const known = localStorage.getItem(PIN);
  if (known && known !== info.key)
    return page(
      'This is not the computer this browser knows',
      `The site names another key for ${info.name} than the one this browser saw before. Nothing was sent. If you did not set that computer up again, do not go on, and tell us.`,
      el('p', { class: 'letters' }, letters),
      toAccount(),
    );
  connect();
}

void start().catch(() => {
  page(
    'This browser could not check the computer',
    'Allow site data and open the computer again from your account.',
    toAccount(),
  );
});
