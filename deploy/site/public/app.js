// The page of the account (docs/WEB-APP.md): sign in, see your computers, add one by its code.
// Everything is put on the page as text, never as markup, so a computer's name cannot do anything here.

const root = document.getElementById('app');
let timer = 0;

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

async function ask(method, path, body) {
  const write = method !== 'GET';
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: write ? { 'Content-Type': 'application/json', 'X-ProjectBot': '1' } : {},
    body: write ? JSON.stringify(body ?? {}) : undefined,
  });
  const said = await res.json().catch(() => ({}));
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
  show(
    el('h1', {}, 'Sign in to ProjectBot'),
    el(
      'p',
      { class: 'lead' },
      'See the computers that run your ProjectBot, at home or on a server.',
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
      const { address, ticket } = await ask('POST', `/api/computers/${c.id}/open`);
      // Its own address is a name under this site's, and nothing else is followed.
      if (!new URL(address).host.endsWith(`.${location.host}`))
        throw new Error('That did not work. Try again.');
      location.assign(`${address}#${ticket}`);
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

/** Add a computer by the code it shows. The computer itself is asked once more before it belongs to the account. */
function addComputer(given) {
  const problem = problemLine();
  const box = el('div', { class: 'stack' });
  const code = el('input', {
    id: 'link',
    name: 'link',
    autocomplete: 'off',
    autocapitalize: 'characters',
    spellcheck: 'false',
    maxlength: '12',
    class: 'code',
    placeholder: 'ABCD-EFGH',
    value: given ?? '',
  });
  const find = el('button', { type: 'submit', class: 'button' }, 'Find it');
  const form = el(
    'form',
    { class: 'stack', novalidate: true },
    el('label', { for: 'link' }, 'The code on that computer'),
    el('div', { class: 'row' }, code, find),
  );
  form.addEventListener(
    'submit',
    doing(find, problem, async () => {
      const typed = code.value;
      const found = await ask('POST', '/api/link/look', { code: typed });
      const yes = el('button', { type: 'button', class: 'button' }, 'Yes, add it');
      const no = el(
        'button',
        { type: 'button', class: 'plain', on: { click: () => start() } },
        'No',
      );
      yes.addEventListener(
        'click',
        doing(yes, problem, async () => {
          await ask('POST', '/api/link/approve', { code: typed });
          box.replaceChildren(
            el(
              'p',
              { class: 'well', role: 'status' },
              `Now go to ${found.name}. It shows your address and asks once more. It appears here as soon as you say yes there.`,
            ),
          );
          timer = setTimeout(start, 5000);
        }),
      );
      box.replaceChildren(
        el(
          'p',
          { class: 'well' },
          el('strong', {}, found.name),
          ` (${found.platform}) asks to join your account. Go on only if it is yours and shows this code now.`,
        ),
        el('div', { class: 'row' }, yes, no),
      );
      yes.focus();
    }),
  );
  box.append(
    el(
      'p',
      {},
      'In ProjectBot on that computer, open Settings, Access, and press Sign in. It opens this page with its code. If it did not, type the code it shows.',
    ),
    form,
  );
  // A code that came with the link was not typed here: the computer is looked up without another press.
  if (given) queueMicrotask(() => form.requestSubmit());
  return [el('h2', {}, 'Add a computer'), box, problem];
}

function account(me) {
  document.body.classList.remove('door');
  document.body.classList.add('mine');
  const out = el('button', { type: 'button', class: 'plain' }, 'Sign out');
  const outProblem = el('span', { class: 'problem', role: 'alert' });
  out.addEventListener(
    'click',
    doing(out, outProblem, async () => {
      await ask('POST', '/api/sign-out');
      await start();
    }),
  );
  // The code may come with the link, after the #, where no server sees it.
  const given = /^#([A-Za-z0-9-]{8,12})$/.exec(location.hash)?.[1];
  if (given) history.replaceState(null, '', location.pathname);
  show(
    el('h1', {}, 'Your computers'),
    el('p', { class: 'lead' }, `Signed in as ${me.email}. `, out, outProblem),
    me.computers.length
      ? el('ul', { class: 'list' }, me.computers.map(computerRow))
      : el('p', { class: 'well' }, 'No computer yet. Add the first one below.'),
    me.computers.length > 0 &&
      !me.computers.some((c) => c.opens) &&
      el(
        'p',
        { class: 'note' },
        'To open a computer from here, turn that on under Settings, Access, on the computer itself.',
      ),
    addComputer(given),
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
    if (!root.querySelector('form:focus-within, .sure .danger')) start();
  }, 60000);
}

async function start() {
  const params = new URLSearchParams(location.search);
  const first = PROBLEMS[params.get('problem')];
  if (params.has('problem')) history.replaceState(null, '', location.pathname + location.hash);
  try {
    account(await ask('GET', '/api/me'));
  } catch (e) {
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
