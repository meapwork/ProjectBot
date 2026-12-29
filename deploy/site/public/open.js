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
const account = `${location.protocol}//${location.host.split('.').slice(1).join('.')}/app`;

let info = null;
let letters = '';
/** The connection, once the computer let this browser in. */
let tunnel = null;
/** What the app asked for while the connection was away. */
const waiting = [];
let frame = null;
/** The socket of now. */
let line = null;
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

function el(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props))
    if (value !== false && value != null) node.setAttribute(key, value === true ? '' : value);
  for (const kid of kids.flat()) if (kid != null && kid !== false) node.append(kid);
  return node;
}

/** A whole page of words, in place of the app. */
function page(title, words, ...more) {
  document.body.classList.remove('opened');
  root.replaceChildren(el('h1', {}, title), el('p', { class: 'lead' }, words), ...more.flat());
}
function again() {
  const button = el('button', { type: 'button', class: 'button' }, 'Try again');
  button.addEventListener('click', () => connect());
  return el('p', {}, button);
}
const toAccount = () =>
  el('p', {}, el('a', { class: 'button', href: account }, 'Go to your account'));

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
  if (url.origin !== location.origin || /^\/(__pb|api)(\/|$)/.test(url.pathname)) return null;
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
    title = frame.contentDocument.title;
  } catch {
    return;
  }
  const path = pathOf(`#${at.pathname}${at.search}${at.hash}`);
  const hash = !path || path === '/' ? '' : `#${path}`;
  if (location.hash !== hash) history.replaceState(null, '', location.pathname + hash);
  const named = title.endsWith('ProjectBot')
    ? `${title.slice(0, -10)}${info.name} · ProjectBot`
    : title;
  if (named && document.title !== named) document.title = named;
}
setInterval(follow, FOLLOW_MS);

// The address was changed by hand, or a link to another page of this computer was opened in this tab.
window.addEventListener('hashchange', () => {
  const path = pathOf(location.hash);
  if (!frame || !path) return;
  const at = frame.contentWindow.location;
  if (at.pathname + at.search + at.hash !== path) at.replace(path);
});

// ---- What the app in the frame asks for

navigator.serviceWorker?.addEventListener('message', (event) => {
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
});

// While an answer is still coming (a terminal, a preview), the worker hears from here, so that a browser does
// not take it for idle and end it with the answer.
setInterval(() => {
  if (answering.size) (navigator.serviceWorker.controller ?? worker)?.postMessage({ t: 'awake' });
}, AWAKE_MS);

// The app shows two things in its Settings that only this page can do (SiteLinkPanel.tsx).
window.addEventListener('message', (event) => {
  if (!frame || event.source !== frame.contentWindow || event.origin !== location.origin) return;
  if (event.data?.t === 'pb-account') location.assign(account);
  else if (event.data?.t === 'pb-leave') void leave();
});

/** Signs this browser out of this computer: the computer forgets it, and the site its way in to this address. */
async function leave() {
  left = true;
  tunnel?.words({ t: 'leave' });
  localStorage.removeItem(DEVICE);
  // The app's files that the worker kept go too.
  void globalThis.caches
    ?.keys()
    .then((names) => Promise.all(names.map((name) => caches.delete(name))))
    .catch(() => {});
  const socket = line;
  // The computer closes the connection when it has heard. If it does not, this does.
  setTimeout(() => socket?.close(), 2000);
  frame?.remove();
  frame = null;
  history.replaceState(null, '', location.pathname);
  document.title = `${info.name} · ProjectBot`;
  try {
    await fetch('/__pb/leave', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-ProjectBot': '1' },
      body: '{}',
    });
  } catch {
    // The computer has forgotten this browser all the same.
  }
  page(
    `This browser is signed out of ${info.name}`,
    'Your account stays signed in here, and can open it again. On a computer that is not yours, sign out there too.',
    toAccount(),
  );
}

async function opened(connection) {
  tunnel = connection;
  bar.textContent = '';
  if (!frame) {
    await navigator.serviceWorker.register('/__pb/sw.js', { scope: '/' });
    worker = (await navigator.serviceWorker.ready).active;
    if (left) return;
    frame = el('iframe', {
      class: 'whole',
      title: info.name,
      src: goal ?? '/',
      allow: 'clipboard-read; clipboard-write; fullscreen',
    });
    document.body.append(frame, bar);
  }
  document.body.classList.add('opened');
  for (const run of waiting.splice(0)) run();
  frame.focus();
}

// ---- Being let in

function askCode(connection, answer) {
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
    go.disabled = true;
    void letIn(connection, input.value);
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

async function letIn(connection, code) {
  const device = localStorage.getItem(DEVICE);
  // A ProjectBot from before 2026-12-29 asks for a code, or for what it gave this browser the last time.
  const answer = await connection.enter({
    label: browserName(),
    ...(code ? { code } : device ? { device } : {}),
  });
  if (answer.t === 'ok') {
    if (answer.device) localStorage.setItem(DEVICE, answer.device);
    localStorage.setItem(PIN, info.key);
    return opened(connection);
  }
  // The socket closed meanwhile: what happens next was said where that was heard.
  if (answer.why === 'closed') return;
  if (answer.why === 'off')
    return page(
      `${info.name} does not let itself be opened from here`,
      'Turn that on in its Settings, Access, on the computer itself.',
      again(),
    );
  if (answer.why === 'out')
    return page(
      `This browser was signed out on ${info.name}`,
      'If you did that by mistake, sign out of your account here and sign in again.',
      toAccount(),
    );
  if (!code && device) localStorage.removeItem(DEVICE);
  askCode(connection, answer);
}

// ---- The connection

function connect() {
  if (!frame) page(`Reaching ${info.name}`, 'One moment.');
  const socket = new WebSocket(
    `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/__pb/socket`,
  );
  socket.binaryType = 'arraybuffer';
  line = socket;
  const connection = new Tunnel((bytes) => socket.readyState === 1 && socket.send(bytes), info.key);
  let beat = 0;
  let said = false;
  socket.onopen = async () => {
    beat = setInterval(() => socket.readyState === 1 && socket.send('ping'), 25000);
    try {
      await connection.hello();
    } catch {
      if (socket.readyState !== 1) return;
      said = true;
      socket.close();
      return page(
        'This computer did not prove that it is yours',
        `What answered is not signed with the key of ${info.name}. Nothing was sent to it. Try again later, and tell us if it stays so.`,
        again(),
      );
    }
    void letIn(connection);
  };
  socket.onmessage = (event) => {
    if (typeof event.data !== 'string') connection.got(event.data);
  };
  socket.onclose = (event) => {
    clearInterval(beat);
    connection.gone();
    if (tunnel === connection) tunnel = null;
    if (said || left) return;
    if (event.code === 4006)
      return page(
        'Your sign-in ended',
        'Sign in to your account again to open this computer.',
        toAccount(),
      );
    if (event.code === 4005)
      return page(
        'Too many browsers have this computer open',
        'Close it in another tab or on another device, then try again.',
        again(),
      );
    if (!frame && event.code === 4004)
      return page(
        `${info.name} cannot be reached right now`,
        'ProjectBot has to run there, with opening from the site turned on under Settings, Access.',
        again(),
      );
    // The app stays where it is while the connection is made again.
    if (document.body.classList.contains('opened')) bar.textContent = `Reaching ${info.name} again`;
    else if (!frame) page(`Reaching ${info.name}`, 'The connection closed. Trying again.');
    setTimeout(connect, AGAIN_MS);
  };
}

async function start() {
  if (!navigator.serviceWorker || !window.isSecureContext)
    return page(
      'This browser cannot open a computer',
      'It needs a browser window that is not private, with service workers allowed.',
    );
  const after = location.hash.slice(1);
  const ticket = after.startsWith('/') ? '' : after;
  // Where to go in the app: named after the #, or kept from before the way round by the account's page.
  goal = pathOf(after) ?? pathOf(sessionStorage.getItem(PATH));
  sessionStorage.removeItem(PATH);
  if (ticket) history.replaceState(null, '', location.pathname + (goal ? `#${goal}` : ''));
  let res;
  try {
    res = await fetch('/__pb/enter', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-ProjectBot': '1' },
      body: JSON.stringify(ticket ? { ticket } : {}),
    });
  } catch {
    return page(
      'The site could not be reached',
      'Check your connection, then load this page again.',
    );
  }
  if (!res.ok) {
    if (goal) sessionStorage.setItem(PATH, goal);
    return page(
      'Open this computer from your account',
      'This address shows one of your computers after you chose it in your account.',
      toAccount(),
    );
  }
  info = await res.json();
  document.title = `${info.name} · ProjectBot`;
  letters = await fingerprintOf(info.key);
  const known = localStorage.getItem(PIN);
  if (known && known !== info.key)
    return page(
      'This is not the computer this browser knows',
      `The site names another key for ${info.name} than the one this browser saw before. Nothing was sent. If you did not set that computer up again, do not go on, and tell us.`,
      el('p', { class: 'letters' }, letters),
    );
  connect();
}

void start();
