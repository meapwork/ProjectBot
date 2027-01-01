// The page of the account (docs/WEB-APP.md): sign in, see your computers, and add new ones through your account.
// Everything is put on the page as text, never as markup, so a computer's name cannot do anything here.

const root = document.getElementById('app');
const OPEN_COMPUTER = 'pb.open';
const OPEN_HOST = 'pb.open.host';
const OPEN_PATH = 'pb.open.path';
const CONNECT_TOKEN = 'pb.connect';
const HOST_RE = /^[a-z2-9]{16}$/;
const CONNECT_RE = /^#connect=([A-Za-z0-9_-]{24,64})$/;
let timer = 0;
let openedFrame = null;
let openedOrigin = '';
let pendingPath = '/';
let opening = 0;
const fallback = document.createElement('button');
fallback.type = 'button';
fallback.className = 'button back-to-account';
fallback.textContent = 'Go to your account';
fallback.addEventListener('click', closeComputer);

function shellStarted() {
  clearTimeout(timer);
  fallback.remove();
}

function cleanAppPath(raw) {
  if (typeof raw !== 'string' || !raw.startsWith('/') || raw.startsWith('//')) return null;
  let url;
  try {
    url = new URL(raw, location.origin);
  } catch {
    return null;
  }
  if (url.origin !== location.origin || /^\/(__pb|api)(\/|$)/.test(url.pathname)) return null;
  return url.pathname + url.search + url.hash;
}
function appPathFromLocation() {
  const { pathname, search, hash } = location;
  const sub =
    pathname === '/app' || pathname === '/app/'
      ? '/'
      : pathname.startsWith('/app/')
        ? pathname.slice(4)
        : '/';
  return cleanAppPath(`${sub}${search}${hash}`) ?? '/';
}
function closeComputer() {
  shellStarted();
  openedFrame?.remove();
  openedFrame = null;
  openedOrigin = '';
  document.body.classList.remove('opened');
  sessionStorage.removeItem(OPEN_COMPUTER);
  sessionStorage.removeItem(OPEN_HOST);
  sessionStorage.removeItem(OPEN_PATH);
  document.title = 'Your computers · ProjectBot';
  if (location.pathname !== '/app' || location.search || location.hash)
    history.replaceState(null, '', '/app');
  void start();
}

async function openComputer(c, initialPath = '/') {
  const attempt = ++opening;
  let reply;
  try {
    reply = await askToOpen('POST', `/api/computers/${c.id}/open`);
  } catch (e) {
    if (attempt !== opening) return;
    throw e;
  }
  if (attempt !== opening) return;
  const { address, ticket } = reply;
  // Its own address is a name under this site's, and nothing else is followed.
  const target = new URL(address);
  if (!target.host.endsWith(`.${location.host}`)) throw new Error('That did not work. Try again.');
  const clean = cleanAppPath(initialPath) ?? '/';
  sessionStorage.setItem(OPEN_COMPUTER, c.id);
  sessionStorage.setItem(OPEN_PATH, clean);
  const hash = clean !== '/' ? `${ticket}|${clean}` : ticket;
  openedFrame?.remove();
  openedOrigin = target.origin;
  openedFrame = el('iframe', {
    class: 'whole',
    title: c.name,
    src: `${address}#${hash}`,
    allow: 'clipboard-read; clipboard-write; fullscreen',
  });
  // The computer's page may never load its script. Leave an exit in the parent in that case.
  shellStarted();
  timer = setTimeout(() => document.body.append(fallback), 15000);
  document.body.append(openedFrame);
  document.body.classList.add('opened');
  if (location.pathname !== '/app' || location.search || location.hash)
    history.replaceState(null, '', '/app');
  openedFrame.focus();
}

window.addEventListener('message', (event) => {
  if (!openedFrame || event.source !== openedFrame.contentWindow || event.origin !== openedOrigin)
    return;
  if (event.data?.t === 'pb-account') closeComputer();
  else if (event.data?.t === 'pb-ready') shellStarted();
  else if (event.data?.t === 'pb-title' && typeof event.data.title === 'string') {
    shellStarted();
    const title = event.data.title.trim().slice(0, 120);
    if (title) document.title = title;
  } else if (event.data?.t === 'pb-path') {
    shellStarted();
    const next = cleanAppPath(event.data.path);
    if (next) sessionStorage.setItem(OPEN_PATH, next);
  }
});

window.addEventListener('popstate', () => {
  if (openedFrame && openedOrigin)
    openedFrame.contentWindow?.postMessage(
      { t: 'pb-go', path: appPathFromLocation() },
      openedOrigin,
    );
});

function el(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'on')
      for (const [name, run] of Object.entries(value)) node.addEventListener(name, run);
    else if (value !== false && value != null) node.setAttribute(key, value === true ? '' : value);
  }
  for (const kid of kids.flat())
    if (kid != null && kid !== false) node.append(typeof kid === 'string' ? kid : kid);
  return node;
}
const show = (...nodes) => {
  clearTimeout(timer);
  root.replaceChildren(...nodes.flat().filter(Boolean));
};

/** A silent account lookup or ticket request must not leave the page waiting forever. */
async function askToOpen(method, path) {
  const controller = new AbortController();
  const deadline = setTimeout(() => controller.abort(), 15000);
  try {
    return await ask(method, path, undefined, controller.signal);
  } catch (e) {
    if (controller.signal.aborted)
      throw new Error('The site took too long to answer. Try again.', { cause: e });
    throw e;
  } finally {
    clearTimeout(deadline);
  }
}

async function ask(method, path, body, signal) {
  const write = method !== 'GET';
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    signal,
    headers: write ? { 'Content-Type': 'application/json', 'X-ProjectBot': '1' } : {},
    body: write ? JSON.stringify(body ?? {}) : undefined,
  });
  const said = await res.json().catch(() => ({}));
  signal?.throwIfAborted();
  if (!res.ok)
    throw Object.assign(new Error(said.error ?? 'That did not work. Try again.'), {
      status: res.status,
      said,
    });
  return said;
}

function ago(time) {
  const minutes = Math.round((Date.now() - time) / 60000);
  if (minutes < 2) return 'a moment ago';
  if (minutes < 60) return `${minutes} minutes ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return hours === 1 ? 'an hour ago' : `${hours} hours ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

/** Runs a button's work once, and says below it what went wrong. */
function doing(button, problem, run) {
  return async (event) => {
    event?.preventDefault();
    button.disabled = true;
    problem.textContent = '';
    try {
      await run();
    } catch (e) {
      if (e.status === 401) return start();
      problem.textContent = e.message;
    } finally {
      button.disabled = false;
    }
  };
}
const problemLine = () => el('p', { class: 'problem', role: 'alert' });

// ---- Signing in

const PROBLEMS = {
  google: 'Signing in with Google did not work. Try again.',
  mailbox:
    'Google does not run the mailbox of that address, so it cannot say whether it is still yours. Sign in with a code by email.',
  closed: 'This site is not open to everybody yet.',
};

function signIn(ways, first) {
  document.body.classList.remove('mine');
  document.body.classList.add('door');
  const problem = problemLine();
  problem.textContent = first ?? '';
  if (!ways.email && !ways.google)
    return show(
      el('h1', {}, 'Accounts are not open yet'),
      el('p', { class: 'lead' }, 'Signing in here is being set up. Come back later.'),
    );
  const email = el('input', {
    id: 'email',
    type: 'email',
    name: 'email',
    autocomplete: 'email',
    required: true,
    placeholder: 'you@example.com',
  });
  const send = el('button', { type: 'submit', class: 'button' }, 'Send me a code');
  const form = el(
    'form',
    { class: 'stack', novalidate: true },
    el('label', { for: 'email' }, 'Email address'),
    el('div', { class: 'row' }, email, send),
  );
  form.addEventListener(
    'submit',
    doing(send, problem, async () => {
      const address = email.value.trim();
      const said = await ask('POST', '/api/sign-in/email', { email: address });
      typeCode(ways, address, said);
    }),
  );
  const connecting = !!sessionStorage.getItem(CONNECT_TOKEN);
  show(
    el('h1', {}, 'Sign in to ProjectBot'),
    el(
      'p',
      { class: 'lead' },
      connecting
        ? 'Sign in to add your computer to your account.'
        : 'See the computers that run your ProjectBot, at home or on a server.',
    ),
    ways.google &&
      el(
        'p',
        {},
        el(
          'a',
          { class: 'button', href: '/auth/google' },
          el('img', { src: '/google-g.svg', alt: '', width: '18', height: '18' }),
          'Continue with Google',
        ),
      ),
    ways.google && ways.email && el('p', { class: 'or' }, 'or with a code by email'),
    ways.email && form,
    problem,
    el(
      'p',
      { class: 'note' },
      'There is no password. An account is made the first time you sign in. ',
      el('a', { href: '/privacy' }, 'What we keep'),
      '.',
    ),
  );
  if (!ways.google) email.focus();
}

function typeCode(ways, address, sent) {
  const problem = problemLine();
  const code = el('input', {
    id: 'code',
    name: 'code',
    inputmode: 'numeric',
    autocomplete: 'one-time-code',
    maxlength: '9',
    pattern: '[0-9 ]{8,9}',
    required: true,
    class: 'code',
    'aria-describedby': 'code-about',
  });
  const go = el('button', { type: 'submit', class: 'button' }, 'Sign in');
  const form = el(
    'form',
    { class: 'stack', novalidate: true },
    el('label', { for: 'code' }, 'The code from the email'),
    el('div', { class: 'row' }, code, go),
  );
  form.addEventListener(
    'submit',
    doing(go, problem, async () => {
      await ask('POST', '/api/sign-in/email/verify', {
        challenge: sent.challenge,
        code: code.value.trim(),
      });
      await start();
    }),
  );
  show(
    el('h1', {}, 'Check your email'),
    el(
      'p',
      { class: 'lead', id: 'code-about' },
      `We sent a code with eight digits to ${address}. It works for 15 minutes.`,
    ),
    // Only a copy of the site that runs on somebody's own computer for a test answers with the code.
    sent.code && el('p', { class: 'well' }, `For this test, the code is ${sent.code}`),
    form,
    problem,
    el(
      'p',
      {},
      el(
        'button',
        { type: 'button', class: 'plain', on: { click: () => signIn(ways) } },
        'Use another address',
      ),
    ),
  );
  code.focus();
}

// ---- Signed in

/** A button that asks once more before it does something that cannot be taken back. */
function sure(label, question, yes, run) {
  const box = el('span', { class: 'sure' });
  const problem = el('span', { class: 'problem', role: 'alert' });
  const first = () => {
    const open = el('button', { type: 'button', class: 'plain' }, label);
    open.addEventListener('click', () => {
      const go = el('button', { type: 'button', class: 'button danger' }, yes);
      const no = el('button', { type: 'button', class: 'plain', on: { click: first } }, 'No');
      go.addEventListener('click', doing(go, problem, run));
      box.replaceChildren(el('span', {}, question), go, no, problem);
      no.focus();
    });
    box.replaceChildren(open);
  };
  first();
  return box;
}

function computerRow(c) {
  const name = el('strong', {}, c.name);
  const row = el(
    'li',
    { class: c.online ? 'on' : 'off' },
    el(
      'div',
      { class: 'what' },
      name,
      el('span', { class: 'meta' }, `${c.platform}, ProjectBot ${c.version}`),
    ),
    el(
      'span',
      { class: c.online ? 'state on' : 'state' },
      c.online ? 'On' : `Last seen ${ago(c.seenAt)}`,
    ),
  );
  // Only a computer that allows it, and is there, can be opened.
  const open = c.opens ? el('button', { type: 'button', class: 'button' }, 'Open') : null;
  const openProblem = el('span', { class: 'problem', role: 'alert' });
  open?.addEventListener(
    'click',
    doing(open, openProblem, async () => {
      await openComputer(c, pendingPath);
    }),
  );
  const rename = el('button', { type: 'button', class: 'plain' }, 'Rename');
  rename.addEventListener('click', () => {
    const problem = el('span', { class: 'problem', role: 'alert' });
    const input = el('input', {
      value: c.name,
      maxlength: '60',
      'aria-label': 'Name of the computer',
    });
    const save = el('button', { type: 'submit', class: 'button' }, 'Save');
    const form = el('form', { class: 'row' }, input, save, problem);
    form.addEventListener(
      'submit',
      doing(save, problem, async () => {
        await ask('POST', `/api/computers/${c.id}`, { name: input.value });
        await start();
      }),
    );
    tools.replaceChildren(form);
    input.focus();
  });
  // The way in stands on the computer's own line, what is rarely needed under it.
  if (open) row.append(open);
  const tools = el(
    'div',
    { class: 'tools' },
    rename,
    sure('Remove', 'It can no longer be reached from here. Remove it?', 'Remove', async () => {
      await ask('DELETE', `/api/computers/${c.id}`);
      await start();
    }),
  );
  row.append(tools);
  if (open) row.append(openProblem);
  return row;
}

/** Confirms adding a computer opened from ProjectBot on that computer. No codes to copy or type. */
function connectBanner(me, token) {
  const problem = problemLine();
  const box = el('div', { class: 'well stack', role: 'region', 'aria-label': 'Add computer' });
  box.append(el('p', {}, 'Checking your computer…'));

  const dismiss = () => {
    sessionStorage.removeItem(CONNECT_TOKEN);
    void start();
  };

  void (async () => {
    let found;
    try {
      found = await ask('POST', '/api/link/look', { token });
    } catch (e) {
      sessionStorage.removeItem(CONNECT_TOKEN);
      if (e.status === 401) return void start();
      box.replaceChildren(
        el('p', { class: 'problem', role: 'alert' }, e.message),
        el(
          'div',
          { class: 'row' },
          el('button', { type: 'button', class: 'plain', on: { click: dismiss } }, 'Dismiss'),
        ),
      );
      return;
    }

    const beforeIds = new Set(me.computers.map((c) => c.id));
    const yes = el('button', { type: 'button', class: 'button' }, 'Add computer');
    const no = el('button', { type: 'button', class: 'plain', on: { click: dismiss } }, 'Cancel');

    yes.addEventListener(
      'click',
      doing(yes, problem, async () => {
        await ask('POST', '/api/link/approve', { token });
        sessionStorage.removeItem(CONNECT_TOKEN);
        box.replaceChildren(
          el(
            'p',
            { role: 'status' },
            `Adding ${found.name} to ${me.email}… It will appear below in a moment.`,
          ),
        );
        // Poll until the computer finishes linking and comes online.
        let tries = 0;
        const poll = async () => {
          tries += 1;
          try {
            const next = await askToOpen('GET', '/api/me');
            const added = next.computers.find((c) => !beforeIds.has(c.id));
            if (added && (added.opens || tries >= 5)) {
              account(next);
              return;
            }
          } catch (e) {
            if (e.status === 401) return void start();
          }
          if (tries < 12) timer = setTimeout(() => void poll(), 1200);
          else void start();
        };
        timer = setTimeout(() => void poll(), 1200);
      }),
    );

    box.replaceChildren(
      el(
        'p',
        {},
        'Add ',
        el('strong', {}, found.name),
        ` (${found.platform}) to `,
        el('strong', {}, me.email),
        '?',
      ),
      el(
        'p',
        { class: 'note' },
        'You will be able to open this computer from your account at projectbot.me.',
      ),
      el('div', { class: 'row' }, yes, no),
      problem,
    );
    yes.focus();
  })();

  return box;
}

/** Instructions for adding another computer through the account, without pairing codes. */
function addComputer(email) {
  return [
    el('h2', {}, 'Add a computer'),
    el(
      'p',
      {},
      `Open ProjectBot on the computer you want to add, go to Settings, Access, and click Sign in with ${email}. It connects to your account automatically.`,
    ),
  ];
}

function account(me) {
  document.body.classList.remove('door');
  document.body.classList.add('mine');
  const out = el('button', { type: 'button', class: 'plain' }, 'Sign out');
  const outProblem = el('span', { class: 'problem', role: 'alert' });
  const openProblem = problemLine();
  out.addEventListener(
    'click',
    doing(out, outProblem, async () => {
      sessionStorage.removeItem(CONNECT_TOKEN);
      await ask('POST', '/api/sign-out');
      await start();
    }),
  );
  const connectToken = sessionStorage.getItem(CONNECT_TOKEN);
  show(
    el('h1', {}, 'Your computers'),
    el('p', { class: 'lead' }, `Signed in as ${me.email}. `, out, outProblem),
    openProblem,
    connectToken && connectBanner(me, connectToken),
    me.computers.length
      ? el('ul', { class: 'list' }, me.computers.map(computerRow))
      : !connectToken && el('p', { class: 'well' }, 'No computer yet. Add the first one below.'),
    me.computers.length > 0 &&
      !me.computers.some((c) => c.opens) &&
      el(
        'p',
        { class: 'note' },
        'To open a computer from here, turn on Open from projectbot.me under Settings, Access on that computer.',
      ),
    addComputer(me.email),
    el('h2', {}, 'Where you are signed in'),
    el(
      'ul',
      { class: 'list' },
      me.sessions.map((s) =>
        el(
          'li',
          {},
          el(
            'div',
            { class: 'what' },
            el('strong', {}, s.agent),
            el('span', { class: 'meta' }, s.current ? 'This browser' : `Used ${ago(s.seenAt)}`),
          ),
          !s.current &&
            el(
              'div',
              { class: 'tools' },
              sure('Sign out there', 'Sign that browser out?', 'Sign out', async () => {
                await ask('DELETE', `/api/sessions/${s.id}`);
                await start();
              }),
            ),
        ),
      ),
    ),
    el('h2', {}, 'Delete the account'),
    el(
      'p',
      {},
      'This removes your address, your sign-ins and the list of computers from this site. Nothing on your computers changes. ',
      sure('Delete my account', 'Delete it for good?', 'Delete', async () => {
        await ask('DELETE', '/api/me');
        await start();
      }),
    ),
  );
  // A computer that was just switched on shows by itself.
  timer = setTimeout(() => {
    if (
      !openedFrame &&
      !sessionStorage.getItem(CONNECT_TOKEN) &&
      !root.querySelector('form:focus-within, .sure .danger, button:disabled')
    )
      start();
  }, 60000);
  if (connectToken) return;
  const fromUrl = appPathFromLocation();
  const savedPath = cleanAppPath(sessionStorage.getItem(OPEN_PATH) ?? '') ?? '/';
  const wanted = fromUrl !== '/' ? fromUrl : savedPath;
  pendingPath = wanted;
  const saved = sessionStorage.getItem(OPEN_COMPUTER);
  const savedHost = sessionStorage.getItem(OPEN_HOST);
  sessionStorage.removeItem(OPEN_HOST);
  const openable = me.computers.filter((c) => c.opens);
  const target =
    (savedHost ? openable.find((c) => c.host === savedHost) : null) ??
    (saved ? openable.find((c) => c.id === saved) : null) ??
    ((wanted !== '/' || savedHost) && openable.length === 1 ? openable[0] : null);
  if (target) {
    openComputer(target, wanted).catch((e) => {
      if (openedFrame || !openProblem.isConnected) return;
      sessionStorage.removeItem(OPEN_COMPUTER);
      sessionStorage.removeItem(OPEN_HOST);
      sessionStorage.removeItem(OPEN_PATH);
      if (e.status === 401) void start();
      else openProblem.textContent = e.message;
    });
  }
}

async function start() {
  const attempt = ++opening;
  const params = new URLSearchParams(location.search);
  const first = PROBLEMS[params.get('problem')];
  const askedHost = params.get('open');
  const connectMatch = CONNECT_RE.exec(location.hash);
  if (connectMatch) sessionStorage.setItem(CONNECT_TOKEN, connectMatch[1]);
  const hashAppPath = location.hash.startsWith('#/') ? cleanAppPath(location.hash.slice(1)) : null;
  if (askedHost && HOST_RE.test(askedHost)) {
    sessionStorage.setItem(OPEN_HOST, askedHost);
    if (!hashAppPath) sessionStorage.removeItem(OPEN_PATH);
  }
  if (hashAppPath) sessionStorage.setItem(OPEN_PATH, hashAppPath);
  if (
    params.has('problem') ||
    params.has('open') ||
    hashAppPath ||
    connectMatch ||
    location.pathname === '/link'
  ) {
    params.delete('problem');
    params.delete('open');
    const nextSearch = params.toString();
    const nextPath = location.pathname === '/link' ? '/app' : location.pathname;
    const nextHash = hashAppPath || connectMatch ? '' : location.hash;
    history.replaceState(null, '', nextPath + (nextSearch ? `?${nextSearch}` : '') + nextHash);
  }
  try {
    const me = await askToOpen('GET', '/api/me');
    if (attempt === opening) account(me);
  } catch (e) {
    if (attempt !== opening) return;
    if (e.status === 401) return signIn(e.said.ways ?? {}, first);
    if (e.status === 503) return signIn({}, null);
    show(
      el('h1', {}, 'This page could not be loaded'),
      el('p', { class: 'problem', role: 'alert' }, e.message),
      el(
        'p',
        {},
        el(
          'button',
          { type: 'button', class: 'button', on: { click: () => start() } },
          'Try again',
        ),
      ),
    );
  }
}

void start();
