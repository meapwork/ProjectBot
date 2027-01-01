// Chrome's DevTools protocol over two pipes instead of a port. The bots' browser holds sign-ins, and any
// program on this computer could read them through an open port. When this process ends the pipes close,
// and Chrome ends with them.

import { spawn, type ChildProcess } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';

export type Params = Record<string, unknown>;
type Listener = (method: string, params: Params) => void;

/** One connection to a page (or, without an id, to the browser itself). */
export class PipeSession {
  private readonly listeners = new Set<Listener>();
  readonly closed: Promise<void>;
  private end!: () => void;
  ended = false;

  constructor(
    private readonly pipe: BrowserPipe,
    readonly id: string | null,
  ) {
    this.closed = new Promise((resolve) => (this.end = resolve));
  }

  send(method: string, params: Params = {}): Promise<Params> {
    if (this.ended) return Promise.reject(new Error('The page has closed'));
    return this.pipe.call(method, params, this.id);
  }

  on(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  emit(method: string, params: Params): void {
    for (const listener of [...this.listeners]) listener(method, params);
  }

  /** Lets go of the page. The page itself stays. */
  close(): void {
    if (this.ended) return;
    if (this.id)
      void this.pipe
        .call('Target.detachFromTarget', { sessionId: this.id }, null)
        .catch(() => undefined);
    this.finish();
  }

  finish(): void {
    if (this.ended) return;
    this.ended = true;
    this.listeners.clear();
    if (this.id) this.pipe.detached(this.id);
    this.end();
  }
}

export class BrowserPipe {
  readonly browser: PipeSession;
  private readonly sessions = new Map<string, PipeSession>();
  private readonly waiting = new Map<
    number,
    { sessionId: string | null; resolve: (result: Params) => void; reject: (e: Error) => void }
  >();
  private count = 0;
  private gone = false;
  private closing?: Promise<void>;

  private constructor(
    readonly child: ChildProcess,
    private readonly out: Writable,
    input: Readable,
  ) {
    this.browser = new PipeSession(this, null);
    // A large screenshot can span hundreds of reads. Join it only once.
    const pending: string[] = [];
    input.setEncoding('utf8').on('data', (chunk: string) => {
      let start = 0;
      for (let end = chunk.indexOf('\0'); end !== -1; end = chunk.indexOf('\0', start)) {
        pending.push(chunk.slice(start, end));
        this.receive(pending.join(''));
        pending.length = 0;
        start = end + 1;
      }
      if (start < chunk.length) pending.push(chunk.slice(start));
    });
    const end = () => this.end();
    input.on('close', end).on('error', end);
    out.on('error', end);
    child.on('exit', end).on('error', end);
  }

  static start(file: string, args: string[], env: NodeJS.ProcessEnv = process.env): BrowserPipe {
    const child = spawn(file, ['--remote-debugging-pipe', ...args], {
      stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'],
      windowsHide: true,
      env,
    });
    return new BrowserPipe(child, child.stdio[3] as Writable, child.stdio[4] as Readable);
  }

  call(method: string, params: Params, sessionId: string | null): Promise<Params> {
    if (this.gone) return Promise.reject(new Error('The browser has closed'));
    return new Promise((resolve, reject) => {
      const id = ++this.count;
      this.waiting.set(id, { sessionId, resolve, reject });
      this.out.write(
        `${JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })}\0`,
      );
    });
  }

  private receive(text: string): void {
    const m = JSON.parse(text) as {
      id?: number;
      method?: string;
      params?: Params;
      result?: Params;
      error?: { message: string };
      sessionId?: string;
    };
    if (m.id !== undefined) {
      const wait = this.waiting.get(m.id);
      this.waiting.delete(m.id);
      if (m.error) wait?.reject(new Error(m.error.message));
      else wait?.resolve(m.result ?? {});
      return;
    }
    if (m.method === 'Target.attachedToTarget') this.session(String(m.params?.sessionId));
    if (m.method === 'Target.detachedFromTarget') {
      const id = String(m.params?.sessionId);
      this.sessions.get(id)?.finish();
    }
    const to = m.sessionId ? this.sessions.get(m.sessionId) : this.browser;
    if (m.method) to?.emit(m.method, m.params ?? {});
  }

  session(id: string): PipeSession {
    let session = this.sessions.get(id);
    if (!session) this.sessions.set(id, (session = new PipeSession(this, id)));
    return session;
  }

  /** One tab closing must settle its own calls even if the other tabs keep the pipe open. */
  detached(id: string): void {
    this.sessions.delete(id);
    for (const [number, call] of this.waiting) {
      if (call.sessionId !== id) continue;
      this.waiting.delete(number);
      call.reject(new Error('The page has closed'));
    }
  }

  private end(): void {
    if (this.gone) return;
    this.gone = true;
    for (const { reject } of this.waiting.values()) reject(new Error('The browser has closed'));
    this.waiting.clear();
    for (const session of this.sessions.values()) session.finish();
    this.browser.finish();
  }

  /** Asks Chrome to close, so it saves its sign-ins, and ends it if it does not. */
  close(waitMs = 5000): Promise<void> {
    if (this.closing) return this.closing;
    if (!this.child.pid || this.child.exitCode !== null || this.child.signalCode !== null)
      return Promise.resolve();
    this.closing = new Promise<void>((resolve) => {
      const timer = setTimeout(() => this.child.kill(), waitMs);
      this.child.once('exit', () => {
        clearTimeout(timer);
        this.end();
        resolve();
      });
      void this.browser.send('Browser.close').catch(() => undefined);
    });
    return this.closing;
  }
}
