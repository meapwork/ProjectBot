// The bots' browser (docs/BROWSER.md): one headless Chrome per project, or for a bot alone, started
// when a bot first needs it, with a profile of its own so sign-ins last. It never uses the owner's own
// Chrome or its profile.

import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import type { BrowserState } from '../../shared/browser.js';
import type { BotRules } from '../../shared/team.js';
import { findBrowser } from '../chromium.js';
import { BrowserEngine, type BrowserPage } from './engine.js';
import type { PipeSession } from './pipe.js';
import {
  clearSite,
  type Cookie,
  goesTo,
  hostOf,
  readCookies,
  readSite,
  type SiteData,
  writeCookies,
  writeSite,
} from './signIn.js';
import type { VaultKey } from '../vault/key.js';
import { startProxy, type EgressProxy } from './proxy.js';
import { BotWindow, BrowserError, HEIGHT, WIDTH, Known } from './window.js';

/** With no use for this long a thread's tabs close, and with the last one the browser. */
const IDLE_MS = 15 * 60_000;
const MAX_BROWSERS = 3;
/** One that rests this long makes room for another. */
const SPARE_MS = 60_000;
const CLOSED = 'The browser was closed.';
/** Cookies without an end are kept this long after the browser last ran. */
const KEEP_MS = 30 * 86_400_000;
/** A bot that did something this recently is likely in the middle of it. */
const ACTING_MS = 30_000;

interface Running {
  engine: BrowserEngine;
  /** What was last written of the cookies without an end. */
  kept: string;
}

export interface BrowserThread {
  threadId: number;
  projectId: number;
  /** Whose thread it is. */
  agentId: number;
  agentName: string;
  /** The browser it uses: projectHome unless it has one of its own. */
  home?: string;
}

/** Browsers by the folder they keep their sign-ins in: one for the bots of a project, a bot's own,
 *  or one for some bots (profiles.ts). */
export const projectHome = (projectId: number) => `project-${projectId}`;
export const botHome = (agentId: number) => `bot-${agentId}`;
export const temporaryHome = (agentId: number) => `temporary-${agentId}`;
const temporary = (home: string) => home.startsWith('temporary-');
export const profileHome = (profileId: number) => `profile-${profileId}`;
/** What a project's was sealed for before bots could have their own. */
const sealedFor = (home: string) => `session|${home.replace(/^project-/, '')}`;

export class BotBrowsers {
  private readonly running = new Map<string, Promise<Running>>();
  private readonly stopping = new Map<string, Promise<void>>();
  private readonly windows = new Map<number, { window: BotWindow; home: string }>();
  private readonly timer: ReturnType<typeof setInterval>;
  private closed = false;

  private readonly known = new Map<string, Known>();
  /** Threads that had a page open since the app started. */
  private readonly browsed = new Set<number>();
  constructor(
    private readonly options: {
      dataDir: string;
      rules: (
        threadId: number,
      ) => Pick<BotRules, 'browser' | 'sites'> & Partial<Pick<BotRules, 'serious'>>;
      /** Tells the bot the browser is its own again. */
      resume: (threadId: number, words: string) => void;
      changed?: () => void;
      /** Whether its bot is at work, so that a page it will come back to is not closed. */
      working?: (threadId: number) => boolean;
      /** The message its bot is working on. */
      turn?: (threadId: number) => number | null;
      /** Locks what is kept between two runs of the browser. Without it nothing extra is kept. */
      key?: Pick<VaultKey, 'seal' | 'open'>;
      /** For tests. */
      proxy?: Parameters<typeof startProxy>[0];
      file?: string | null;
    },
  ) {
    this.timer = setInterval(() => void this.tidy().catch(() => undefined), 60_000);
    this.timer.unref();
  }

  private get file(): string | null {
    return this.options.file === undefined ? findBrowser() : this.options.file;
  }
  get available(): boolean {
    return this.file !== null;
  }

  /** The browsers that run now. */
  get open(): string[] {
    return [...this.running.keys()];
  }

  state(threadId: number): BrowserState | null {
    const window = this.windows.get(threadId)?.window;
    const state = window?.state();
    return state && (state.tabs.length || state.asked || state.control === 'owner') ? state : null;
  }

  /** The owner answered in the chat, so the browser no longer asks. */
  dropAsk(threadId: number): void {
    this.find(threadId)?.dropAsk();
  }

  /** The owner stopped the bot's turn, so nothing more happens in its browser until the next one.
   *  True when it was paused and would have started again by itself. */
  halt(threadId: number): boolean {
    return this.find(threadId)?.halt() ?? false;
  }

  find(threadId: number): BotWindow | null {
    return this.windows.get(threadId)?.window ?? null;
  }

  window({
    threadId,
    projectId,
    home = projectHome(projectId),
  }: Pick<BrowserThread, 'threadId' | 'projectId' | 'home'>): BotWindow {
    const known = this.known.get(home) ?? new Known();
    this.known.set(home, known);
    const open = this.windows.get(threadId);
    if (open?.home === home) return open.window;
    // The owner gave it another browser since.
    if (open) void this.closeThread(threadId).catch(() => undefined);
    const target = (id: string) => this.closeTarget(home, id);
    // A call still under way when the window closes must not open a browser that nobody closes again.
    const current = () => this.windows.get(threadId)?.window === window;
    const window: BotWindow = new BotWindow({
      create: () => {
        this.browsed.add(threadId);
        return this.create(home, current);
      },
      frame: async (id) => (await this.running.get(home))?.engine.session(id) ?? null,
      closeTarget: target,
      clearSite: (origin) => this.dropSite(home, origin),
      rules: () => this.options.rules(threadId),
      changed: () => this.options.changed?.(),
      turn: () => this.options.turn?.(threadId) ?? null,
      resume: (words) => this.options.resume(threadId, words),
      known,
    });
    this.windows.set(threadId, { window, home });
    return window;
  }

  /** The owner writes to a bot that has browsed before: its browser starts meanwhile. Unused, it closes like any
   *  other. No other browser has to close for it. */
  getReady(thread: BrowserThread): void {
    const home = thread.home ?? projectHome(thread.projectId);
    if (!this.browsed.has(thread.threadId) || this.running.has(home)) return;
    if (!this.available || this.running.size >= MAX_BROWSERS) return;
    this.window(thread).usedAt = Date.now();
    // The bot's own first page tries again, and says what is wrong.
    void this.start(home).catch(() => undefined);
  }

  private async closeTarget(home: string, targetId: string): Promise<void> {
    const running = await this.running.get(home);
    await running?.engine.closeTarget(targetId);
  }

  private async create(home: string, wanted: () => boolean = () => true): Promise<BrowserPage> {
    const { engine } = await this.start(home, wanted);
    const page = await engine.createPage();
    if (!wanted()) {
      await engine.closeTarget(page.id).catch(() => undefined);
      throw new BrowserError(CLOSED);
    }
    return page;
  }

  private async start(home: string, wanted: () => boolean = () => true): Promise<Running> {
    // Switching back while Chrome is still writing its profile must wait for that process.
    if (this.stopping.has(home)) await this.stopping.get(home);
    if (this.closed) throw new BrowserError('The app is closing');
    if (!this.running.has(home) && this.running.size >= MAX_BROWSERS) await this.makeRoom();
    if (this.closed || !wanted()) throw new BrowserError(CLOSED);
    let running = this.running.get(home);
    if (!running) {
      if (this.running.size >= MAX_BROWSERS)
        throw new BrowserError(
          `${MAX_BROWSERS} browsers are in use, which is the most at once. Try again later.`,
        );
      running = this.launch(home);
      this.running.set(home, running);
      running.catch(() => this.running.delete(home));
    }
    return running;
  }
  /** Closes the browser nobody has used for longest, if it is out of use. Its sign-ins stay. */
  private async makeRoom(): Promise<void> {
    const now = Date.now();
    const inUse = new Set(
      [...this.windows].flatMap(([threadId, { window, home }]) =>
        window.busy || this.options.working?.(threadId) ? [home] : [],
      ),
    );
    const free = [...this.running.keys()]
      .map((home) => ({ home, windows: this.windowsOf(home) }))
      // Without a window it is being used for a sign-in, or is starting.
      .filter(({ home, windows }) => windows.length && !inUse.has(home))
      .map(({ home, windows }) => ({ home, usedAt: Math.max(...windows.map((w) => w.usedAt)) }))
      .filter(({ usedAt }) => now - usedAt > SPARE_MS)
      .sort((a, b) => a.usedAt - b.usedAt)[0];
    if (free) await this.closeHome(free.home);
  }
  private async closeHome(home: string): Promise<void> {
    for (const [threadId, w] of [...this.windows])
      if (w.home === home) await this.closeThread(threadId);
    await this.stop(home);
  }

  private async launch(home: string): Promise<Running> {
    const file = this.file;
    if (!file)
      throw new BrowserError('Install Chrome, Edge or Brave on this computer to open a website.');
    const profile = this.profile(home);
    const proxy = await startProxy(this.options.proxy);
    for (let attempt = 0; ; attempt++) {
      try {
        const engine = await BrowserEngine.launch(file, profile, {
          kind: 'bot',
          proxyPort: proxy.port,
          temporary: temporary(home),
          width: WIDTH,
          height: HEIGHT,
          popup: (opener, id, session) => {
            const owner = this.windowsOf(home).find((w) => w.has(opener));
            if (!owner) return false;
            void owner.adopt(id, session, opener).catch(() => undefined);
            return true;
          },
        });
        const running = { engine, kept: '' };
        void engine.browser.closed.then(() => this.ended(home, proxy));
        if (!temporary(home)) await this.restore(home, running);
        return running;
      } catch (e) {
        // The one of a moment ago may still be putting its profile away.
        if (attempt < 5 && !this.closed) {
          await new Promise((r) => setTimeout(r, 1000));
          continue;
        }
        proxy.close();
        throw new BrowserError(`The browser did not start: ${(e as Error).message}`);
      }
    }
  }

  private ended(home: string, proxy: EgressProxy): void {
    proxy.close();
    this.running.delete(home);
    // A new window might already be waiting to reopen this profile.
    if (this.stopping.has(home) && !this.closed) return;
    for (const [threadId, w] of this.windows)
      if (w.home === home) {
        w.window.gone();
        this.windows.delete(threadId);
      }
  }

  /** The owner closes a thread's browser, or the thread is gone. */
  async closeThread(threadId: number): Promise<void> {
    const at = this.windows.get(threadId);
    if (!at) return;
    this.windows.delete(threadId);
    const closing = at.window.close();
    // Reserve the shutdown now. A fast switch back must wait for cookies to be saved or discarded.
    if (!this.windowsOf(at.home).length) await this.stop(at.home, closing);
    await closing;
  }

  private stop(home: string, tabsClosed?: Promise<void>): Promise<void> {
    const closing = this.stopping.get(home);
    if (closing) return closing;
    const browser = this.running.get(home);
    if (temporary(home)) this.known.delete(home);
    if (!browser) return Promise.resolve();
    const stop = browser
      .then(
        async (running) => {
          await tabsClosed;
          await this.keep(home, running);
          await running.engine.close();
          if (temporary(home)) {
            await rm(this.profile(home), {
              recursive: true,
              force: true,
              maxRetries: 5,
              retryDelay: 200,
            }).catch(() => console.warn('[browser] could not remove the temporary browser folder'));
          }
        },
        () => undefined,
      )
      .finally(() => this.stopping.delete(home));
    this.stopping.set(home, stop);
    return stop;
  }

  async tidy(now = Date.now()): Promise<void> {
    for (const [threadId, { window }] of [...this.windows])
      if (!window.busy && now - window.usedAt > IDLE_MS) await this.closeThread(threadId);
    for (const [home, running] of [...this.running])
      await running.then(
        (r) => this.keep(home, r),
        () => undefined,
      );
  }

  // ---- Sign-ins --------------------------------------------------------------------------------------

  private profile(home: string): string {
    return path.join(this.options.dataDir, 'bot-browser', home);
  }

  /**
   * Chrome forgets cookies without an end when it closes, and this browser closes whenever nobody uses it:
   * many websites would sign the bots out after a quarter of an hour. So those are kept here, locked with the
   * key of the vault.
   */
  private async keep(home: string, running: Running): Promise<void> {
    const { key } = this.options;
    if (!key || temporary(home)) return;
    try {
      const cookies = (await readCookies(running.engine.browser)).filter((c) => c.expires <= 0);
      const now = JSON.stringify(cookies);
      if (now === running.kept) return;
      const file = path.join(this.profile(home), 'session.locked');
      if (cookies.length) {
        const text = JSON.stringify({ at: Date.now(), cookies });
        writeFileSync(`${file}.new`, await key.seal(text, sealedFor(home)), { mode: 0o600 });
        renameSync(`${file}.new`, file);
      } else rmSync(file, { force: true });
      running.kept = now;
    } catch (e) {
      console.error('[browser] could not keep the sign-ins:', (e as Error).message);
    }
  }
  private async restore(home: string, running: Running): Promise<void> {
    const file = path.join(this.profile(home), 'session.locked');
    if (!this.options.key || !existsSync(file)) return;
    try {
      const text = await this.options.key.open(readFileSync(file), sealedFor(home));
      const { at, cookies } = JSON.parse(text) as { at: number; cookies: Cookie[] };
      if (Date.now() - at < KEEP_MS) await writeCookies(running.engine.browser, cookies);
    } catch {
      console.error('[browser] the kept sign-ins could not be read');
    }
  }

  private windowsOf(home: string): BotWindow[] {
    return [...this.windows.values()].filter((w) => w.home === home).map((w) => w.window);
  }
  /** Uses the project's browser with an empty page beside the bots' own, and closes what it opened. */
  private async beside<T>(
    home: string,
    use: (browser: PipeSession, page: PipeSession) => Promise<T>,
  ): Promise<T> {
    const running = await this.start(home);
    let page: BrowserPage | null = null;
    try {
      page = await this.create(home);
      const done = await use(running.engine.browser, page.session);
      await this.keep(home, running);
      return done;
    } finally {
      if (page) await this.closeTarget(home, page.id).catch(() => undefined);
      if (!this.windowsOf(home).length) await this.stop(home);
    }
  }

  /** The websites open in a browser, and its cookies. */
  async openSites(home: string): Promise<{ origins: string[]; cookies: Cookie[] }> {
    const running = await this.running.get(home)?.catch(() => null);
    if (!running) return { origins: [], cookies: [] };
    const urls = this.windowsOf(home).flatMap((w) => w.addresses());
    const origins = urls.flatMap((u) => (/^https?:/.test(u) ? [new URL(u).origin] : []));
    return { origins: [...new Set(origins)], cookies: await readCookies(running.engine.browser) };
  }
  takeSite(home: string, origin: string): Promise<SiteData> {
    return this.beside(home, (browser, page) => readSite(browser, page, origin));
  }
  /** Whether the browser has cookies of this website already. */
  knows(home: string, origin: string): Promise<boolean> {
    return this.beside(home, async (browser) =>
      (await readCookies(browser)).some((c) => goesTo(c, hostOf(origin))),
    );
  }
  /** Returns how many cookies Chrome did not take. */
  async putSite(home: string, origin: string, data: SiteData): Promise<number> {
    if (this.windowsOf(home).some((w) => w.acting(ACTING_MS)))
      throw new BrowserError('A bot is using the browser right now. Try again in a minute.');
    return this.beside(home, async (browser, page) => {
      await clearSite(browser, page, origin);
      return writeSite(browser, page, origin, data);
    });
  }
  async dropSite(home: string, origin: string): Promise<void> {
    // A page that is still open could write its sign-in back.
    for (const w of this.windowsOf(home)) await w.closeSite(origin);
    return this.beside(home, (browser, page) => clearSite(browser, page, origin));
  }

  /** What a removed bot or project leaves: its browser, with every sign-in in it. */
  async remove(home: string): Promise<void> {
    await this.closeHome(home);
    this.known.delete(home);
    // Chrome can hold its files for a moment after it has closed.
    await rm(this.profile(home), { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }

  async close(): Promise<void> {
    this.closed = true;
    clearInterval(this.timer);
    for (const { window } of this.windows.values()) window.gone();
    this.windows.clear();
    await Promise.all([
      ...this.stopping.values(),
      ...[...this.running.keys()].map((id) => this.stop(id)),
    ]);
  }
}
