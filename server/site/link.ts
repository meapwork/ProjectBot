import { generateKeyPairSync } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SITE_LINK_NAME_MAX, type SiteLinkStatus } from '../../shared/siteLink.js';
import type { Db } from '../db.js';
import { getSetting, setSetting } from '../store.js';
import type { VaultKey } from '../vault/key.js';

// This computer in the owner's account at projectbot.me (docs/WEB-APP.md). Linking starts here: this computer
// shows a code, the owner types it on the site, and this computer asks once more before it belongs to the account.
// Everything goes out from here. Nothing on this computer is opened to anybody by it.

export const SITE_LINK_KEY = 'site_link';
const ABOUT_KEY = 'site-link:key';
const ABOUT_IDENTITY = 'site-link:identity';
const POLL_MS = 3_000;
const PING_MS = 2 * 60_000;
const ANSWER_MS = 15_000;

interface Stored {
  /** Sealed: what this computer proves itself with at the site. */
  keySealed: string | null;
  /** Sealed: the private half of this computer's own key. The site has the public half. */
  identitySealed: string | null;
  email: string | null;
  name: string | null;
  linkedAt: string | null;
}
const EMPTY: Stored = {
  keySealed: null,
  identitySealed: null,
  email: null,
  name: null,
  linkedAt: null,
};
interface Pending {
  code: string;
  poll: string;
  page: string;
  expiresAt: number;
  /** Set once somebody signed in typed the code. */
  email: string | null;
  identity: string;
}

export class SiteLinkError extends Error {
  constructor(
    readonly status: 400 | 403 | 409 | 502,
    message: string,
  ) {
    super(message);
  }
}

/** Only our own site over https, or a copy of it on this computer for a test. */
export function siteAddress(wanted = process.env.PROJECTBOT_ACCOUNT_URL): string {
  const fallback = 'https://projectbot.me';
  if (!wanted || !URL.canParse(wanted)) return fallback;
  const url = new URL(wanted);
  const here = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  return url.protocol === 'https:' || (url.protocol === 'http:' && here) ? url.origin : fallback;
}

function appVersion(): string {
  let dir = import.meta.dirname;
  for (let i = 0; i < 4; i++) {
    const file = path.join(dir, 'package.json');
    if (existsSync(file)) {
      try {
        const pkg = JSON.parse(readFileSync(file, 'utf8')) as { name?: string; version?: string };
        if (pkg.name === 'projectbot' && pkg.version) return pkg.version;
      } catch {
        // The next folder up.
      }
    }
    dir = path.dirname(dir);
  }
  return '0';
}
const PLATFORMS: Record<string, string> = { win32: 'Windows', darwin: 'Mac', linux: 'Linux' };

export class SiteLink {
  private pending: Pending | null = null;
  private problem: string | null = null;
  private lastSeen: number | null = null;
  private pollTimer?: ReturnType<typeof setTimeout>;
  private pingTimer?: ReturnType<typeof setInterval>;
  private stopped = false;
  /** Set by what opens this computer from the site (open.ts): whether that is on, and a call when the link changes. */
  opens: (() => boolean) | null = null;
  changed: (() => void) | null = null;
  /** The site said that it passes webhooks on. */
  hooks = false;
  readonly site: string;
  private readonly fetchFn: typeof fetch;
  private readonly clock: () => number;
  private readonly version: string;
  private readonly pollMs: number;

  constructor(
    private readonly db: Db,
    private readonly key: Pick<VaultKey, 'seal' | 'open'>,
    options: {
      site?: string;
      fetchFn?: typeof fetch;
      clock?: () => number;
      version?: string;
      pollMs?: number;
    } = {},
  ) {
    this.site = options.site ?? siteAddress();
    this.fetchFn = options.fetchFn ?? fetch;
    this.clock = options.clock ?? Date.now;
    this.version = options.version ?? appVersion();
    this.pollMs = options.pollMs ?? POLL_MS;
  }

  private load(): Stored {
    return { ...EMPTY, ...(getSetting<Partial<Stored>>(this.db, SITE_LINK_KEY) ?? {}) };
  }

  /** Asks the site. Never follows it elsewhere, so what this computer proves itself with goes nowhere else. */
  private async ask(
    method: 'POST' | 'DELETE',
    where: string,
    body: unknown,
    key?: string,
  ): Promise<{ status: number; said: Record<string, unknown> }> {
    let res: Response;
    try {
      res = await this.fetchFn(this.site + where, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(key ? { Authorization: `Bearer ${key}` } : {}),
        },
        body: JSON.stringify(body ?? {}),
        redirect: 'error',
        signal: AbortSignal.timeout(ANSWER_MS),
      });
    } catch {
      throw new SiteLinkError(502, `${new URL(this.site).host} could not be reached`);
    }
    const said = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { status: res.status, said };
  }
  private static why(said: Record<string, unknown>, fallback: string): string {
    return typeof said.error === 'string' ? said.error.slice(0, 200) : fallback;
  }

  /** What the connection to the site needs: the key for the site and this computer's own key. Never shown. */
  async secrets(): Promise<{ key: string; identity: string } | null> {
    const s = this.load();
    if (!s.keySealed || !s.identitySealed) return null;
    return {
      key: await this.key.open(Buffer.from(s.keySealed, 'base64'), ABOUT_KEY),
      identity: await this.key.open(Buffer.from(s.identitySealed, 'base64'), ABOUT_IDENTITY),
    };
  }

  status(): SiteLinkStatus {
    const s = this.load();
    if (this.pending && this.clock() > this.pending.expiresAt) {
      this.pending = null;
      this.problem = 'The code ran out before it was used. Start again.';
    }
    const p = this.pending;
    const linked = !!s.keySealed;
    return {
      site: this.site,
      state: linked ? 'linked' : p ? (p.email ? 'approved' : 'waiting') : 'off',
      code: !linked && p ? p.code : null,
      page: !linked && p ? p.page : null,
      expiresAt: !linked && p ? new Date(p.expiresAt).toISOString() : null,
      email: linked ? s.email : (p?.email ?? null),
      name: linked ? s.name : null,
      linkedAt: linked ? s.linkedAt : null,
      lastSeen: linked && this.lastSeen ? new Date(this.lastSeen).toISOString() : null,
      problem: this.problem,
    };
  }

  /** Shows a code for the site. `name` is what this computer is called in the account. */
  async begin(name?: string): Promise<SiteLinkStatus> {
    if (this.load().keySealed)
      throw new SiteLinkError(409, 'This computer is linked already. Unlink it first.');
    const called = (name?.trim() || os.hostname() || 'My computer').slice(0, SITE_LINK_NAME_MAX);
    // A key of this computer's own. The site gets the public half, for the connection that comes later.
    const pair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const { status, said } = await this.ask('POST', '/api/link/start', {
      name: called,
      platform: PLATFORMS[process.platform] ?? 'Computer',
      version: this.version,
      publicKey: pair.publicKey.export({ type: 'spki', format: 'der' }).toString('base64url'),
    });
    if (
      status !== 200 ||
      typeof said.code !== 'string' ||
      typeof said.poll !== 'string' ||
      typeof said.expiresAt !== 'number'
    )
      throw new SiteLinkError(
        502,
        status === 404 || status === 503
          ? 'Accounts are not open on the site yet. Try again later.'
          : SiteLink.why(said, 'The site did not give a code'),
      );
    this.pending = {
      code: said.code,
      poll: said.poll,
      page: `${this.site}/link`,
      expiresAt: said.expiresAt,
      email: null,
      identity: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    };
    this.problem = null;
    this.watch();
    return this.status();
  }

  /** Asks the site every few seconds whether somebody typed the code. */
  private watch(): void {
    clearTimeout(this.pollTimer);
    const p = this.pending;
    if (!p || p.email || this.stopped) return;
    this.pollTimer = setTimeout(() => {
      void (async () => {
        if (this.pending !== p) return;
        try {
          const { status, said } = await this.ask('POST', '/api/link/poll', { poll: p.poll });
          if (this.pending !== p) return;
          if (status === 410) {
            this.pending = null;
            this.problem = 'The code ran out before it was used. Start again.';
            return;
          }
          if (status === 200 && said.state === 'approved' && typeof said.email === 'string')
            p.email = said.email.slice(0, 254);
        } catch {
          // The next round asks again.
        }
        this.watch();
      })();
    }, this.pollMs);
    this.pollTimer.unref?.();
  }

  /** The owner's yes on this computer, to the account whose address it shows. */
  async confirm(): Promise<SiteLinkStatus> {
    const p = this.pending;
    if (!p?.email) throw new SiteLinkError(409, 'Nobody has typed the code on the site yet');
    const { status, said } = await this.ask('POST', '/api/link/finish', { poll: p.poll });
    if (status !== 200 || typeof said.key !== 'string') {
      if (status === 410) this.pending = null;
      throw new SiteLinkError(502, SiteLink.why(said, 'The site did not finish the link'));
    }
    const stored: Stored = {
      keySealed: (await this.key.seal(said.key, ABOUT_KEY)).toString('base64'),
      identitySealed: (await this.key.seal(p.identity, ABOUT_IDENTITY)).toString('base64'),
      email: typeof said.email === 'string' ? said.email : p.email,
      name: typeof said.name === 'string' ? said.name : null,
      linkedAt: new Date(this.clock()).toISOString(),
    };
    setSetting(this.db, SITE_LINK_KEY, stored);
    this.pending = null;
    this.problem = null;
    this.lastSeen = this.clock();
    this.beat();
    this.changed?.();
    // Tells what the site can do besides, such as passing webhooks on.
    void this.ping();
    return this.status();
  }

  /** Takes the code back before it was used. */
  cancel(): SiteLinkStatus {
    clearTimeout(this.pollTimer);
    this.pending = null;
    this.problem = null;
    return this.status();
  }

  private forget(): void {
    clearInterval(this.pingTimer);
    setSetting(this.db, SITE_LINK_KEY, EMPTY);
    this.lastSeen = null;
    this.changed?.();
  }

  /** Leaves the account. This computer forgets its link also when the site cannot be told. */
  async unlink(): Promise<SiteLinkStatus> {
    const s = this.load();
    if (!s.keySealed) return this.cancel();
    let told = false;
    try {
      const key = await this.key.open(Buffer.from(s.keySealed, 'base64'), ABOUT_KEY);
      const { status } = await this.ask('DELETE', '/api/computer', {}, key);
      told = status === 200 || status === 401;
    } catch {
      // Said below.
    }
    this.forget();
    this.problem = told
      ? null
      : 'This computer forgot its link, but the site could not be told. Remove it from the list there too.';
    return this.status();
  }

  /** Tells the site that this computer is there, and hears whether it still belongs to the account. */
  async ping(): Promise<void> {
    const s = this.load();
    if (!s.keySealed) return;
    try {
      const key = await this.key.open(Buffer.from(s.keySealed, 'base64'), ABOUT_KEY);
      const { status, said } = await this.ask(
        'POST',
        '/api/computer/ping',
        { version: this.version, open: this.opens?.() ?? false },
        key,
      );
      if (status === 401 && said.linked === false) {
        this.forget();
        this.problem = 'This computer was removed from the account on the site.';
        return;
      }
      if (status !== 200) {
        this.problem = SiteLink.why(said, 'The site did not answer as expected');
        return;
      }
      this.lastSeen = this.clock();
      this.hooks = said.hooks === true;
      this.problem = null;
      const name = typeof said.name === 'string' ? said.name : s.name;
      const email = typeof said.email === 'string' ? said.email : s.email;
      if (name !== s.name || email !== s.email)
        setSetting(this.db, SITE_LINK_KEY, { ...s, name, email });
    } catch (e) {
      this.problem = e instanceof SiteLinkError ? e.message : 'The link could not be read';
    }
  }

  /** Ends one sign-in of the account at the site. False: it has not heard, so it has to be told again. */
  async endSignIn(session: string): Promise<boolean> {
    try {
      const secrets = await this.secrets();
      if (!secrets) return true;
      const { status } = await this.ask('POST', '/api/computer/sign-out', { session }, secrets.key);
      return status < 500 && status !== 429;
    } catch (e) {
      console.warn('[site]', (e as Error).message);
      return false;
    }
  }

  private beat(): void {
    clearInterval(this.pingTimer);
    if (this.stopped) return;
    this.pingTimer = setInterval(() => void this.ping(), PING_MS);
    this.pingTimer.unref?.();
  }

  /** At the start of the app: a linked computer says that it is there. */
  start(): void {
    if (!this.load().keySealed) return;
    void this.ping();
    this.beat();
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.pollTimer);
    clearInterval(this.pingTimer);
  }
}
