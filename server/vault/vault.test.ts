import http from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VaultInput } from '../../shared/vault.js';
import { BotBrowsers } from '../browser/service.js';
import { callBrowserTool } from '../browser/tools.js';
import { openDb, type Db } from '../db.js';
import { findBrowser } from '../chromium.js';
import { insertProject } from '../store.js';
import { migrateTeam } from '../team/schema.js';
import { VaultKey } from './key.js';
import { base32Decode, totpAt, totpStep } from '../totp.js';
import { originOf, readAuthenticator, VaultService } from './service.js';

vi.setConfig({ hookTimeout: 40_000, testTimeout: 60_000 });
const KEY = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const PASSWORD = 'S3cret & "wörd"/+x';

let dir = '';
let db: Db;
let vault: VaultService;
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'pb-vault-'));
  db = openDb(dir);
  migrateTeam(db);
  for (const id of [1, 2]) insertProject(db, `p${id}`, path.join(dir, `p${id}`));
  vault = new VaultService(db, new VaultKey(dir, false), true);
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
const entry = (more: Partial<VaultInput> = {}): VaultInput => ({
  name: 'Shop',
  site: 'https://shop.com/login?x=1',
  username: 'mo@shop.com',
  password: PASSWORD,
  usedBy: 'all',
  ask: false,
  ...more,
});

describe('authenticator keys', () => {
  it('reads a key as websites show it, and nothing else', () => {
    expect(readAuthenticator('jbsw y3dp ehpk 3pxp')).toBe('6:JBSWY3DPEHPK3PXP');
    expect(
      readAuthenticator('otpauth://totp/Shop:mo?secret=JBSWY3DPEHPK3PXP&issuer=Shop&digits=8'),
    ).toBe('8:JBSWY3DPEHPK3PXP');
    for (const bad of [
      '123456',
      'otpauth://hotp/Shop?secret=JBSWY3DPEHPK3PXP&counter=1',
      'otpauth://totp/Shop?secret=JBSWY3DPEHPK3PXP&period=60',
      'otpauth://totp/Shop?secret=JBSWY3DPEHPK3PXP&algorithm=SHA256',
    ])
      expect(() => readAuthenticator(bad)).toThrow();
  });

  it('gives the code of the moment, tells nobody the key, and forgets it when told', async () => {
    const saved = await vault.save(1, null, entry({ authenticator: KEY }));
    // Bots read the hint, however the key is written there.
    const hint = `Its key: ${KEY.toLowerCase()}`;
    await expect(vault.save(1, saved.id, entry({ hint }))).rejects.toThrow('Take the secret out');
    await expect(
      vault.save(1, null, entry({ name: 'Two', authenticator: KEY, hint })),
    ).rejects.toThrow('Take the secret out');
    expect(saved.codes).toBe(true);
    expect(JSON.stringify(vault.list(1))).not.toContain(KEY);
    // From RFC 6238, cut to 6 digits.
    expect(await vault.code(saved.id, saved.origin, 59_000)).toBe('287082');
    await vault.save(1, saved.id, entry({ password: undefined }));
    expect(await vault.code(saved.id, saved.origin, 59_000)).toBe('287082');
    await expect(vault.save(1, saved.id, entry({ site: 'bank.com' }))).rejects.toThrow(
      'authenticator',
    );
    await vault.save(1, saved.id, entry({ password: undefined, authenticator: null }));
    expect(await vault.code(saved.id, saved.origin)).toBeNull();
  });
});

describe('keeping sign-ins', () => {
  it('takes only exact https addresses', () => {
    expect(originOf('shop.com/login')).toBe('https://shop.com');
    expect(originOf('https://a.shop.com:8443/x')).toBe('https://a.shop.com:8443');
    for (const bad of ['http://shop.com', 'shop', '', 'ftp://shop.com', 'https://me@shop.com'])
      expect(originOf(bad)).toBeNull();
  });

  it('never tells a password, and keeps it unreadable on disk', async () => {
    const saved = await vault.save(1, null, entry());
    expect(JSON.stringify([saved, vault.list(1)])).not.toContain('S3cret');
    expect(await vault.secret(saved.id, saved.origin)).toBe(PASSWORD);
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    expect(readFileSync(path.join(dir, 'projectbot.db')).includes('S3cret')).toBe(false);
    // Another key, or the same row somewhere else, opens nothing.
    const other = new VaultService(db, new VaultKey(mkdtempSync(path.join(dir, 'k-')), false));
    await expect(other.secret(saved.id, saved.origin)).rejects.toThrow('Save it again');
    db.prepare("UPDATE vault_entries SET origin = 'https://evil.com' WHERE id = ?").run(saved.id);
    await expect(vault.secret(saved.id, saved.origin)).rejects.toThrow('another website');
    await expect(vault.secret(saved.id, 'https://evil.com')).rejects.toThrow('Save it again');
  });

  it('keeps the old password on an edit, but not for another website', async () => {
    const { id } = await vault.save(1, null, entry());
    await vault.save(1, id, entry({ name: 'My shop', password: undefined }));
    expect(await vault.secret(id, 'https://shop.com')).toBe(PASSWORD);
    await expect(
      vault.save(1, id, entry({ site: 'evil.com', password: undefined })),
    ).rejects.toThrow('type the password again');
    await expect(vault.save(2, id, entry())).rejects.toThrow('Not found');
    await expect(vault.save(1, null, entry({ name: 'MY SHOP' }))).rejects.toThrow('already');
  });

  it('shows a bot only what it may use', async () => {
    await vault.save(1, null, entry({ usedBy: [7] }));
    expect(vault.find(1, 7, 'shop')).toMatchObject({ name: 'Shop' });
    expect(vault.find(1, 8, 'Shop')).toBeNull();
    expect(vault.find(2, 7, 'Shop')).toBeNull();
  });

  it.skipIf(process.platform !== 'win32')('locks its key to the Windows account', async () => {
    const sealed = await new VaultKey(dir).seal('x', 'a');
    expect(readFileSync(path.join(dir, 'vault.key'), 'utf8')).toMatch(/^dpapi:/);
    expect(await new VaultKey(dir).open(sealed, 'a')).toBe('x');
    writeFileSync(path.join(dir, 'vault.key'), 'dpapi:AAAA');
    await expect(new VaultKey(dir).open(sealed, 'a')).rejects.toThrow('unlock the vault');
  });
});

const FORM = (more = '', attributes = 'method="post" action="/in"') =>
  `<title>Sign in</title><form ${attributes}><input name="login" aria-label="Name"><input id="p" name="password" type="password" aria-label="Password"><button>Sign in</button></form>${more}`;
const PAGES: Record<string, string> = {
  '/login': FORM(),
  '/step': '<title>Step</title><input type="email" aria-label="Email"><button>Next</button>',
  '/new': `<title>Join</title><input type="password" autocomplete="new-password">`,
  '/code':
    '<title>Code</title><form method="post" action="/in"><label>Verification code <input name="otp"></label><button>Verify</button></form>',
  '/boxes': `<title>Boxes</title><form method="post" action="/in">${'<input name="d" maxlength="1" aria-label="Digit">'.repeat(6)}<button>Verify</button></form>`,
  '/away-code':
    '<title>Away</title><form method="post" action="http://evil.test/in"><input autocomplete="one-time-code" name="otp"><button>Verify</button></form>',
  '/none': '<title>None</title><p>Nothing here</p>',
  // Moves the focus, listens to everything, and swaps the browser's own setter.
  '/nasty': FORM(`<input id="open" aria-label="Open"><p id="log">quiet</p><script>
    const log = (t) => { document.getElementById('log').textContent += ' ' + t; };
    setInterval(() => document.getElementById('open').focus(), 1);
    const own = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    Object.defineProperty(HTMLInputElement.prototype, 'value', { get: own.get, set(v) { log('caught'); own.set.call(this, v); } });
  </script>`),
  '/show': FORM(`<button onclick="document.getElementById('p').type='text'">Show</button>
    <button onclick="document.getElementById('said').textContent='You typed '+document.getElementById('p').value">Repeat</button><p id="said"></p>`),
  '/get': FORM('', 'method="get" action="/in"'),
  '/framed': `<title>Outer</title><p>Outer</p><iframe src="//bank.test:PORT/login" width="500" height="300"></iframe>`,
};

describe.skipIf(!findBrowser())('filling them in', () => {
  let site: http.Server;
  let port = 0;
  let home = '';
  let browsers: BotBrowsers;
  const got: string[] = [];
  const said: string[] = [];
  const thread = { threadId: 1, projectId: 1, agentId: 7, agentName: 'Atlas' };
  const tool = async (name: string, args: Record<string, unknown> = {}) => {
    const all = await callBrowserTool(browsers, thread, name, args, vault);
    if (all.some((part) => part.type === 'image')) return 'picture';
    return all.map((part) => (part.type === 'text' ? part.text : '')).join('\n');
  };
  const at = (p: string, host = 'shop.test') => `http://${host}:${port}${p}`;
  const save = (more: Partial<VaultInput> = {}) =>
    vault.save(1, null, entry({ site: at('/'), ...more }));
  const refOf = (page: string, words: string) =>
    /\[(e\d+)\]/.exec(page.split('\n').find((l) => l.includes(words) && l.includes('['))!)![1]!;
  const safe = (text: string) => {
    for (const part of ['S3cret', 'S3cret%20', 'wörd', 'w%C3%B6rd'])
      expect(text).not.toContain(part);
    return text;
  };

  beforeAll(async () => {
    home = mkdtempSync(path.join(os.tmpdir(), 'pb-fill-'));
    site = http.createServer((req, res) => {
      let body = '';
      req
        .on('data', (d) => (body += d))
        .on('end', () => {
          const url = new URL(req.url!, 'http://x');
          if (url.pathname === '/in') got.push(body || url.search);
          res.setHeader('content-type', 'text/html; charset=utf-8');
          res.end(
            url.pathname === '/in'
              ? `<title>In</title><p>Welcome ${url.search}</p>`
              : (PAGES[url.pathname] ?? '').replaceAll('PORT', String(port)),
          );
        });
    });
    await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
    port = (site.address() as AddressInfo).port;
    browsers = new BotBrowsers({
      dataDir: home,
      rules: () => ({ browser: 'any', sites: [] }),
      resume: (_id, words) => void said.push(words),
      proxy: { lookup: async () => ['127.0.0.1'], allow: (_a, p) => p === port },
    });
  });
  afterEach(async () => {
    got.length = said.length = 0;
    await browsers.closeThread(1);
  });
  afterAll(async () => {
    await browsers.close();
    site.close();
    rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  });

  it('signs in without the bot seeing the password', async () => {
    const { id } = await save({ hint: 'For the test shop only' });
    expect(safe(await tool('signins_list'))).toMatch(
      /^- Shop: http:\/\/shop\.test.*\. For the test shop only$/,
    );
    const rest = entry({ site: at('/login'), password: undefined });
    await expect(vault.save(1, id, { ...rest, hint: `${PASSWORD}!` })).rejects.toThrow(
      'Take the secret out of it',
    );
    await tool('browser_open', { url: at('/login') });
    const page = safe(await tool('browser_sign_in', { name: 'shop' }));
    expect(page).toContain('user name and the password');
    expect(await tool('browser_look')).toBe('picture');
    safe(await tool('browser_click', { ref: refOf(page, 'button "Sign in"') }));
    expect(new URLSearchParams(got[0]).get('login')).toBe('mo@shop.com');
    expect(vault.list(1)[0]!.lastUse!.by).toBe('Atlas');
  });

  it('stays away from other addresses, frames and forms for new passwords', async () => {
    await save();
    await tool('browser_open', { url: at('/login', 'shop.test.evil.test') });
    await expect(tool('browser_sign_in', { name: 'Shop' })).rejects.toThrow('is for http://shop');
    await save({ name: 'Bank', site: at('/', 'bank.test') });
    await tool('browser_open', { url: at('/framed') });
    await expect(tool('browser_sign_in', { name: 'Bank' })).rejects.toThrow('is for http://bank');
    await expect(tool('browser_sign_in', { name: 'Shop' })).rejects.toThrow('no sign-in form');
    for (const p of ['/new', '/none']) {
      await tool('browser_open', { url: at(p) });
      await expect(tool('browser_sign_in', { name: 'Shop' })).rejects.toThrow('no sign-in form');
    }
    await expect(tool('browser_sign_in', { name: 'Other' })).rejects.toThrow('no sign-in “Other”');
  });

  it('is not led into another field or a trap', async () => {
    await save();
    await tool('browser_open', { url: at('/nasty') });
    const page = safe(await tool('browser_sign_in', { name: 'Shop' }));
    expect(page).toContain('quiet');
    expect(page).not.toContain('caught');
    expect(page.split('\n').find((l) => l.includes('"Open"'))).not.toContain('value');
  });

  it('keeps a password out of text, addresses and pictures when the page shows it', async () => {
    await save();
    await tool('browser_open', { url: at('/show') });
    let page = safe(await tool('browser_sign_in', { name: 'Shop' }));
    page = safe(await tool('browser_click', { ref: refOf(page, '"Show"') }));
    expect(page).toContain('••••');
    await expect(tool('browser_look')).rejects.toThrow('No picture');
    // One letter less would no longer look like the password.
    await tool('browser_click', { ref: refOf(page, '"Password"') });
    for (const key of ['Backspace', 'Delete', 'Space'])
      await expect(tool('browser_press', { key })).rejects.toThrow('saved password');
    page = safe(
      await tool('browser_click', { ref: refOf(await tool('browser_read'), '"Repeat"') }),
    );
    expect(page).toContain('You typed ••••');
    safe(await tool('browser_read', { find: 'typed' }));

    await tool('browser_open', { url: at('/get') });
    page = safe(await tool('browser_sign_in', { name: 'Shop' }));
    page = safe(await tool('browser_click', { ref: refOf(page, 'button "Sign in"') }));
    expect(page).toContain('Page: In');
    expect(got[0]).toContain('S3cret');

    await expect(tool('browser_look')).rejects.toThrow('No picture');

    // Another thread of the project, which is signed in to the same websites.
    const other = { ...thread, threadId: 2 };
    const [seen] = await callBrowserTool(
      browsers,
      other,
      'browser_open',
      { url: at(`/in${got[0]}`) },
      vault,
    );
    expect(safe(seen!.type === 'text' ? seen!.text : '')).toContain('••••');
    // What the app itself passes on, also to a phone.
    safe(JSON.stringify(browsers.state(2)));
    await browsers.closeThread(2);
  });

  it('knows it in addresses, capitals, frames, dialogs and at every cut', async () => {
    await save();
    await tool('browser_open', { url: at('/login') });
    await tool('browser_sign_in', { name: 'Shop' });
    const coded = [
      new URL(`http://x.test/#${PASSWORD}`).hash,
      new URL(`http://x.test/?a=${PASSWORD}`).search,
      encodeURI(PASSWORD),
      encodeURIComponent(encodeURIComponent(PASSWORD)),
      encodeURIComponent(PASSWORD).toLowerCase(),
    ];
    for (const text of coded) {
      PAGES['/echo'] = `<title>Echo</title><p>${text.replace(/&/g, '&amp;')}</p>`;
      expect(safe(await tool('browser_open', { url: at('/echo') }))).toContain('••••');
      await expect(tool('browser_look')).rejects.toThrow('No picture');
    }
    PAGES['/caps'] = `<title>Caps</title><p style="text-transform:uppercase">${PASSWORD}</p>`;
    expect(await tool('browser_open', { url: at('/caps') })).not.toMatch(/s3cret/i);
    PAGES['/inner'] = `<p>${PASSWORD}</p>`;
    PAGES['/outer'] = '<title>Outer</title><iframe src="/inner"></iframe>';
    safe(await tool('browser_open', { url: at('/outer') }));
    await expect(tool('browser_look')).rejects.toThrow('No picture');
    // Wherever an answer is shortened, no first half stays behind.
    for (const n of [70, 85, 110, 280, 295]) {
      const pad = 'x'.repeat(n);
      PAGES['/cut'] =
        `<title>${pad}${PASSWORD}</title><p>Cut</p><script>alert('${pad}' + ${JSON.stringify(PASSWORD)})</script>`;
      const page = await tool('browser_open', { url: at(`/cut?${pad}${PASSWORD}`) });
      expect(page).toContain('was told OK');
      expect(page).not.toContain('S3c');
    }
  });

  it('tells nothing about a list of guesses on another website', async () => {
    await save();
    await tool('browser_open', { url: at('/login') });
    await tool('browser_sign_in', { name: 'Shop' });
    PAGES['/guess'] =
      `<title>Guess</title><p>one</p><p>${PASSWORD}</p><iframe src="about:blank"></iframe>`;
    const page = await tool('browser_open', { url: at('/guess', 'evil.test') });
    expect(page).not.toContain('••••');
    expect(await tool('browser_look')).toBe('picture');
    // A page of its own that has no address could be anybody's.
    PAGES['/pop'] =
      `<title>Pop</title><button onclick="const w=window.open('about:blank');w.document.body.append('some words')">Go</button>`;
    const pop = await tool('browser_open', { url: at('/pop', 'evil.test') });
    expect(await tool('browser_click', { ref: refOf(pop, 'button "Go"') })).toContain('no address');
  });

  it('does not fill in a form that goes to another website', async () => {
    await save();
    PAGES['/away'] = FORM('', 'method="post" action="http://evil.test/in"');
    await tool('browser_open', { url: at('/away') });
    await expect(tool('browser_sign_in', { name: 'Shop' })).rejects.toThrow('another website');
  });

  it('cannot put other words over the question', async () => {
    await save({ ask: true });
    await tool('browser_open', { url: at('/login') });
    await tool('browser_sign_in', { name: 'Shop' });
    await tool('browser_ask_owner', { why: 'May I accept the cookies?' });
    expect(browsers.state(1)).toMatchObject({
      signIn: { name: 'Shop' },
      asked: 'May it sign in with “Shop”?',
    });
  });

  it('takes a sign-in in two steps', async () => {
    await save();
    await tool('browser_open', { url: at('/step') });
    const page = await tool('browser_sign_in', { name: 'Shop' });
    expect(page).toContain('Go on to the password');
    expect(page).toContain('value "mo@shop.com"');
  });

  it('keeps approval for the username separate from the password on the next page', async () => {
    await save({ ask: true });
    await tool('browser_open', { url: at('/step') });
    await tool('browser_sign_in', { name: 'Shop' });
    const first = browsers.state(1)!.signIn!.id;
    const window = browsers.find(1)!;
    await window.allow(first, true);
    expect(said.at(-1)).toContain('Go on to the password');
    await tool('browser_open', { url: at('/login') });
    await tool('browser_sign_in', { name: 'Shop' });
    const second = browsers.state(1)!.signIn!.id;
    expect(second).not.toBe(first);
    await expect(window.allow(first, true)).rejects.toThrow('not asking');
    await window.allow(second, false);
    expect(said.at(-1)).toContain('No, do not use');
  });

  it('fills in the one-time code the website asks for, in one field or in boxes', async () => {
    await save({ authenticator: KEY });
    expect(await tool('signins_list')).toContain('one-time codes');
    for (const [p, field] of [
      ['/code', 'otp'],
      ['/boxes', 'd'],
    ] as const) {
      got.length = 0;
      await tool('browser_open', { url: at(p) });
      const page = await tool('browser_sign_in', { name: 'Shop' });
      expect(page).toContain('Filled in the one-time code');
      expect(page).not.toMatch(/\b\d{6}\b/);
      await tool('browser_click', { ref: refOf(page, 'button "Verify"') });
      const sent = new URLSearchParams(got[0]).getAll(field).join('');
      const now = Date.now();
      expect([now, now - 30_000].map((t) => totpAt(base32Decode(KEY), totpStep(t)))).toContain(
        sent,
      );
    }
    await tool('browser_open', { url: at('/away-code') });
    await expect(tool('browser_sign_in', { name: 'Shop' })).rejects.toThrow('another website');
  });

  it('does not ask the owner twice for one sign-in, and only the code follows their yes', async () => {
    await save({ ask: true, authenticator: KEY });
    const window = () => browsers.find(1)!;
    const asking = () => browsers.state(1)?.signIn?.id ?? '';
    await tool('browser_open', { url: at('/code') });
    expect(await tool('browser_sign_in', { name: 'Shop' })).toContain('End your turn');
    await window().allow(asking(), false);
    await tool('browser_open', { url: at('/login') });
    await tool('browser_sign_in', { name: 'Shop' });
    await window().allow(asking(), true);
    await tool('browser_open', { url: at('/code') });
    expect(await tool('browser_sign_in', { name: 'Shop' })).toContain('one-time code');
    await tool('browser_open', { url: at('/login') });
    expect(await tool('browser_sign_in', { name: 'Shop' })).toContain('End your turn');
  });

  it('asks the owner first when told to', async () => {
    await save({ ask: true });
    await tool('browser_open', { url: at('/login') });
    expect(await tool('browser_sign_in', { name: 'Shop' })).toContain('End your turn');
    expect(browsers.state(1)).toMatchObject({ signIn: { name: 'Shop', id: expect.any(String) } });
    const window = browsers.find(1)!;
    const asking = () => browsers.state(1)?.signIn?.id ?? '';
    const first = asking();
    await window.allow(asking(), false);
    expect(said.at(-1)).toContain('No, do not use');
    expect(vault.list(1)[0]!.lastUse).toBeNull();

    await tool('browser_sign_in', { name: 'Shop' });
    await window.allow(asking(), true);
    expect(safe(said.at(-1)!)).toContain('Yes, use “Shop”. Filled in');
    expect(browsers.state(1)).toMatchObject({ signIn: null, asked: null });
    await expect(window.allow(asking(), true)).rejects.toThrow('not asking');
    // The question the owner saw is over; its answer is not one to a later question.
    await tool('browser_sign_in', { name: 'Shop' });
    await expect(window.allow(first, true)).rejects.toThrow('not asking');
    await window.allow(asking(), false);

    // The owner made it another website's sign-in before the yes.
    await tool('browser_sign_in', { name: 'Shop' });
    const [saved] = vault.list(1);
    await vault.save(1, saved!.id, entry({ site: at('/', 'bank.test'), password: 'another one' }));
    await window.allow(asking(), true);
    expect(said.at(-1)).toContain('did not work');
    await vault.save(1, saved!.id, entry({ site: at('/'), ask: true }));

    // The page went elsewhere before the yes: nothing is filled in.
    await tool('browser_sign_in', { name: 'Shop' });
    await window.take('owner');
    await window.byOwner({ action: 'go', url: at('/login', 'evil.test') });
    await window.allow(asking(), true);
    expect(said.at(-1)).toContain('did not work');
  });
});
