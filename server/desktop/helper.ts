import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';

// Builds scripts/desktop-helper.cs with the C# compiler that every Windows has, and talks to it. Nothing is downloaded,
// and nobody needs build tools for it.

const exec = promisify(execFile);
const FRAMEWORK = path.join(
  process.env.SystemRoot ?? 'C:\\Windows',
  'Microsoft.NET',
  'Framework64',
  'v4.0.30319',
);
const COMPILER = path.join(FRAMEWORK, 'csc.exe');
/** The helper itself gives up after at most 15 seconds of waiting for the owner, and a few of its own. */
const ANSWER_MS = 40_000;

export const canBuild = (): boolean => process.platform === 'win32' && existsSync(COMPILER);

const inWindows = (...dlls: string[]) => dlls.map((dll) => `-r:${path.join(FRAMEWORK, dll)}`);
/** What the helper needs. The icon needs nothing but the core of .NET, and is smaller for it. */
const HELPER_PARTS = [
  ...inWindows('WPF\\UIAutomationClient.dll', 'WPF\\UIAutomationTypes.dll', 'WPF\\WindowsBase.dll'),
  '-r:System.Drawing.dll',
  '-r:System.Windows.Forms.dll',
  '-r:System.Web.Extensions.dll',
  '-r:Microsoft.CSharp.dll',
];

/** Compiles one file into `dir`, named after what is in it, so that a new version is a new program. */
export async function buildProgram(
  source: string,
  dir: string,
  parts: string[] = HELPER_PARTS,
): Promise<string> {
  // A console program brings a conhost.exe of its own, also when nobody sees it. A Windows program does not.
  const flags = ['-nologo', '-target:winexe', '-platform:x64', '-optimize+', ...parts];
  const hash = createHash('sha256')
    .update(readFileSync(source))
    .update(flags.join('\n'))
    .digest('hex')
    .slice(0, 16);
  const name = path.basename(source, '.cs');
  const file = path.join(dir, `${name}-${hash}.exe`);
  if (existsSync(file)) return file;
  mkdirSync(dir, { recursive: true });
  const made = path.join(dir, `${name}-${hash}.${process.pid}.tmp`);
  await exec(COMPILER, [...flags, `-out:${made}`, path.resolve(source)], {
    windowsHide: true,
    timeout: 60_000,
  }).catch((e: { stdout?: string; message: string }) => {
    throw new Error(`Windows could not build ${name}: ${e.stdout?.trim() || e.message}`);
  });
  for (const old of readdirSync(dir))
    if (old.startsWith(`${name}-`) && old.endsWith('.exe'))
      try {
        rmSync(path.join(dir, old));
      } catch {
        // Another ProjectBot is still running it.
      }
  renameSync(made, file);
  return file;
}

/** Something the helper would not do, by one word. */
export class Refused extends Error {}

interface HelperTimes {
  queued?: number;
  ms?: number;
  ownerMs?: number;
}

/** Only fixed operation names and elapsed times belong in the development log. */
export function slowCall(
  what: string,
  elapsed: number,
  { queued, ms, ownerMs }: HelperTimes,
): string | null {
  if (elapsed < 500 || process.env.NODE_ENV === 'production') return null;
  if (typeof queued !== 'number' || typeof ms !== 'number' || typeof ownerMs !== 'number')
    return null;
  const action =
    /^(windows|startable|start|watch|screen|read|press|type|keys|typeHere|scrollAt|front|scroll|picture|at|clickAt)$/.test(
      what,
    )
      ? what
      : 'other';
  const total = Math.round(elapsed);
  const work = Math.max(0, ms - ownerMs);
  const outside = Math.max(0, total - queued - ms);
  return `[screen use] ${action} took ${total} ms (helper queue ${queued}, waiting for owner ${ownerMs}, Windows work ${work}, outside helper ${outside})`;
}

/** What a desktop needs of the helper. A test has one of its own. */
export interface Hands {
  prepare?(): Promise<void>;
  warm?(): Promise<void>;
  ask<T>(what: string, args?: Record<string, unknown>): Promise<T>;
  /** Drops what waits and lets go of every key. */
  stop(): void;
  close(): void;
}

export class Helper implements Hands {
  private child: Promise<ChildProcess> | null = null;
  private next = 0;
  /** Kept here, so that one that is started again looks for Esc too. */
  private watching = false;
  private readonly open = new Map<
    number,
    {
      child: ChildProcess;
      what: string;
      started: number;
      done: (v: unknown) => void;
      failed: (e: Error) => void;
      timer: NodeJS.Timeout;
    }
  >();

  constructor(
    /** scripts/desktop-helper.cs */
    private readonly source: string,
    private readonly dir: string,
    /** Esc was pressed twice. */
    private readonly onStop: () => void,
  ) {}

  /** Builds it, so that whoever needs it first does not wait for that. */
  async prepare(): Promise<void> {
    await buildProgram(this.source, this.dir);
  }

  /** Start once, without queuing a window scan ahead of the first request. */
  async warm(): Promise<void> {
    await this.start();
  }

  private start(): Promise<ChildProcess> {
    if (this.child) return this.child;
    const mine: Promise<ChildProcess> = (async () => {
      const file = await buildProgram(this.source, this.dir);
      const child = spawn(file, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      const ended = (why: string) => {
        // Another one may have been started since, and goes on.
        if (this.child === mine) this.child = null;
        for (const [id, waiting] of this.open) {
          if (waiting.child !== child) continue;
          this.open.delete(id);
          clearTimeout(waiting.timer);
          waiting.failed(new Error(why));
        }
      };
      child.on('error', (e) => ended(`The desktop helper did not start: ${e.message}`));
      child.on('exit', () => ended('The desktop helper ended'));
      child.stdin.on('error', () => undefined);
      child.stderr.on('data', (d) => console.error('[desktop]', String(d).slice(0, 500)));
      createInterface({ input: child.stdout }).on('line', (line) => this.heard(line));
      if (this.watching) child.stdin.write(`${JSON.stringify({ id: 0, do: 'watch', on: true })}\n`);
      return child;
    })();
    this.child = mine;
    mine.catch(() => {
      if (this.child === mine) this.child = null;
    });
    return mine;
  }

  private heard(line: string): void {
    const m = JSON.parse(line) as HelperTimes & {
      id?: number;
      event?: string;
      ok?: unknown;
      refused?: string;
      error?: string;
    };
    if (m.event === 'stop') return this.onStop();
    const waiting = m.id === undefined ? undefined : this.open.get(m.id);
    if (!waiting) return;
    this.open.delete(m.id!);
    clearTimeout(waiting.timer);
    const slow = slowCall(waiting.what, performance.now() - waiting.started, m);
    if (slow) console.log(slow);
    if (m.refused) waiting.failed(new Refused(m.refused));
    else if (m.error) waiting.failed(new Error(m.error));
    else waiting.done(m.ok);
  }

  async ask<T>(what: string, args: Record<string, unknown> = {}): Promise<T> {
    const started = performance.now();
    if (what === 'watch') this.watching = args.on === true;
    const child = await this.start();
    const id = ++this.next;
    return new Promise<T>((done, failed) => {
      // One that hangs is ended: the next call starts another.
      const timer = setTimeout(() => {
        this.open.delete(id);
        failed(new Refused('slow'));
        child.kill();
      }, ANSWER_MS);
      this.open.set(id, {
        child,
        what,
        started,
        done: done as (v: unknown) => void,
        failed,
        timer,
      });
      child.stdin!.write(`${JSON.stringify({ ...args, id, do: what })}\n`);
    });
  }

  stop(): void {
    if (this.child) void this.ask('stop').catch(() => undefined);
  }

  close(): void {
    // It ends by itself when nobody writes to it any more.
    void this.child?.then((c) => c.stdin!.end()).catch(() => undefined);
    this.child = null;
  }
}
