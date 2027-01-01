// Chrome, Edge or Brave, driven over a private pipe. The bot browser, the Preview stream and
// the element picker share this code. Their processes, data folders and navigation rules stay apart.
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import {
  browserArgs,
  browserUserAgent,
  type BrowserLaunch,
  type BrowserUserAgent,
} from '../chromium.js';
import { BrowserPipe, type Params, type PipeSession } from './pipe.js';

type Mode =
  | { kind: 'capture' | 'stream' }
  | (Extract<BrowserLaunch, { kind: 'bot' }> & {
      popup: (opener: string, id: string, page: PipeSession) => boolean;
    });

export interface BrowserPage {
  id: string;
  session: PipeSession;
  userAgent?: BrowserUserAgent | null;
}

/** One process for one profile. New pages start paused so the caller can install its own
 * document checks before the first navigation, including in a sign-in popup. */
export class BrowserEngine {
  private readonly fresh = new Map<string, PipeSession>();
  private readonly waiting = new Map<string, () => void>();
  private contextId?: string;
  private userAgent: BrowserUserAgent | null = null;
  readonly browser: PipeSession;

  private constructor(
    private readonly pipe: BrowserPipe,
    private readonly mode: Mode,
  ) {
    this.browser = pipe.browser;
    void this.browser.closed.then(() => {
      for (const done of this.waiting.values()) done();
    });
    this.browser.on((method, params) => {
      if (method === 'Target.attachedToTarget') this.attached(params);
    });
  }

  static async launch(file: string, profile: string, mode: Mode): Promise<BrowserEngine> {
    const temp = path.join(profile, 'temp');
    mkdirSync(temp, { recursive: true });
    const pipe = BrowserPipe.start(file, browserArgs(profile, mode), {
      ...process.env,
      TEMP: temp,
      TMP: temp,
      TMPDIR: temp,
    });
    const engine = new BrowserEngine(pipe, mode);
    const timer = setTimeout(() => void pipe.close(500), 15_000);
    try {
      await pipe.browser.send('Browser.setDownloadBehavior', { behavior: 'deny' });
      if (mode.kind === 'bot') {
        const version = await pipe.browser.send('Browser.getVersion');
        engine.userAgent = browserUserAgent(String(version.product ?? ''));
      }
      // A private context keeps site data out of the profile even on an unclean shutdown.
      // Never fall back to the normal context if this browser cannot create a private one.
      if (mode.kind === 'bot' && mode.temporary) {
        const { browserContextId } = await pipe.browser.send('Target.createBrowserContext', {
          disposeOnDetach: true,
          proxyServer: `http://127.0.0.1:${mode.proxyPort}`,
          proxyBypassList: '<-loopback>',
        });
        if (typeof browserContextId !== 'string' || !browserContextId)
          throw new Error('This browser could not start a temporary session.');
        engine.contextId = browserContextId;
        await pipe.browser.send('Browser.setDownloadBehavior', {
          behavior: 'deny',
          browserContextId,
        });
      }
      await pipe.browser.send('Target.setAutoAttach', {
        autoAttach: true,
        waitForDebuggerOnStart: true,
        flatten: true,
      });
      return engine;
    } catch (error) {
      await pipe.close(500);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  private attached(params: Params): void {
    const session = this.pipe.session(String(params.sessionId));
    const { type, targetId, openerId } = params.targetInfo as {
      type: string;
      targetId: string;
      openerId?: string;
    };
    if (type !== 'page') {
      void session.send('Runtime.runIfWaitingForDebugger').catch(() => undefined);
      return;
    }
    if (openerId) {
      if (this.mode.kind !== 'bot' || !this.mode.popup(openerId, targetId, session))
        void this.closeTarget(targetId).catch(() => undefined);
      return;
    }
    this.fresh.set(targetId, session);
    this.waiting.get(targetId)?.();
    void session.closed.then(() => this.fresh.delete(targetId));
  }

  session(id: string): PipeSession {
    return this.pipe.session(id);
  }

  async createPage(): Promise<BrowserPage> {
    const { targetId: id } = (await this.browser.send('Target.createTarget', {
      url: 'about:blank',
      ...(this.contextId && { browserContextId: this.contextId }),
      ...(this.mode.kind === 'bot' && {
        newWindow: true,
        width: this.mode.width,
        height: this.mode.height,
      }),
    })) as { targetId: string };
    // Chrome may report the new target just before or just after answering createTarget.
    if (!this.fresh.has(id) && !this.browser.ended) {
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          this.waiting.delete(id);
          resolve();
        };
        const timer = setTimeout(done, 2000);
        this.waiting.set(id, done);
      });
    }
    const session = this.fresh.get(id);
    this.fresh.delete(id);
    if (!session || session.ended) {
      await this.closeTarget(id).catch(() => undefined);
      throw new Error('The browser did not open a page. Try again.');
    }
    return { id, session, userAgent: this.userAgent };
  }

  async closeTarget(targetId: string): Promise<void> {
    // A page that is still loading can keep this answer to itself.
    await Promise.race([
      this.browser.send('Target.closeTarget', { targetId }),
      new Promise((resolve) => setTimeout(resolve, 1500).unref()),
    ]);
  }

  close(): Promise<void> {
    return this.pipe.close();
  }
}
