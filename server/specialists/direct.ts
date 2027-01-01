// A subagent over the same direct connection as a bot's: on an added Antigravity login, because `agy -p` takes no
// folder for one, and on Antigravity and Grok with connected tools, because their one-shot mode takes no server.
// Nobody is there to ask: what the access and the ticks do not allow is refused.

import { execFile } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { promisify } from 'node:util';
import type { SpecialistAccess, SpecialistTarget } from '../../shared/specialists.js';
import { nativeModelArgs } from '../agents/providers.js';
import { resolveArgv } from '../agents/resolve.js';
import { spawnStructured, structuredCommand } from '../agents/structured/proc.js';
import type { Tokens } from '../../shared/usage.js';

export interface DirectInput {
  target: SpecialistTarget;
  access: SpecialistAccess;
  prompt: string;
  cwd: string;
  /** The folder of its login, when Antigravity runs on an added one. */
  home?: string;
  tools?: { servers: object[]; names: string[]; mayCall: ReadonlySet<string> };
  env: Record<string, string>;
  binary: string[];
  logPath: string;
  timeoutMs: number;
  signal: AbortSignal;
  started?(pid: number): void;
}

export interface DirectResult {
  outcome: 'completed' | 'failed' | 'unstarted' | 'timed_out' | 'cancelled';
  answer: string;
  errorText: string;
  files: string[];
  toolRan: boolean;
  tokens: Tokens | null;
}

const LOG_MAX = 5 * 1024 * 1024;
const GONE_MS = 5000;
const REF = 'task';
const FILES_MAX = 300;

/** It can only open files by name, so it is told which there are. */
async function filesIn(cwd: string): Promise<string> {
  let files: string[] = [];
  try {
    const args = ['ls-files', '-co', '--exclude-standard'];
    const { stdout } = await promisify(execFile)('git', args, {
      cwd,
      windowsHide: true,
      timeout: 10_000,
      maxBuffer: 32 * 1024 * 1024,
    });
    files = stdout.split('\n').filter(Boolean);
  } catch {
    // Not a git project.
  }
  // Also for a folder that the project around it ignores.
  if (!files.length)
    files = (await readdir(cwd, { withFileTypes: true }).catch(() => [])).map(
      (e) => e.name + (e.isDirectory() ? '/' : ''),
    );
  const more = files.length - FILES_MAX;
  return [
    'You cannot run commands here, only read and write files by name. The files of the project:',
    ...files.slice(0, FILES_MAX),
    ...(more > 0 ? [`(and ${more} more)`] : []),
  ].join('\n');
}

export async function runDirect(
  input: DirectInput,
  end: (pid: number) => void,
): Promise<DirectResult> {
  const { target, cwd } = input;
  const nothing = { answer: '', files: [], toolRan: false, tokens: null };
  let argv: string[];
  const { acp, ...command } = structuredCommand(
    target.providerId,
    [
      input.binary[0]!,
      // Else Grok's own settings may allow everything before it asks.
      ...(target.providerId === 'grok' ? ['--permission-mode', 'default'] : []),
      ...nativeModelArgs(
        target.providerId,
        target.model ?? undefined,
        target.reasoningEffort ?? undefined,
      ),
    ],
    input.home,
  );
  try {
    argv = await resolveArgv([...input.binary, ...command.argv.slice(1)]);
  } catch (e) {
    return { ...nothing, outcome: 'unstarted', errorText: (e as Error).message };
  }
  const files = await filesIn(cwd);
  if (input.signal.aborted) return { ...nothing, outcome: 'cancelled', errorText: '' };

  let logged = 0;
  const log = (text: string) => {
    if ((logged += text.length) > LOG_MAX) return;
    try {
      appendFileSync(input.logPath, text);
    } catch {
      // The log is for reading later; losing it must not fail the run.
    }
  };
  return new Promise((resolve) => {
    let over = false;
    let gone = false;
    let started: Error | null = null;
    const changed = () => {
      if (over) return;
      for (const ask of channel.asks) channel.answer(ask.id, { allow: false });
      if (channel.turn(REF)?.state === 'done') finish(null);
    };
    // Called while the constructor runs too, before `proc` is there.
    const proc = spawnStructured(
      target.providerId,
      argv,
      { cwd, env: input.env },
      null,
      { changed: () => setImmediate(changed), conversation: () => undefined },
      {
        ...acp!,
        level: input.access,
        ownTools: new Set<string>(),
        mayCall: input.tools?.mayCall,
        tools: input.tools?.servers,
        toolNames: input.tools?.names,
        mode: null,
        board: null,
      },
    );
    const { channel } = proc;
    if (proc.pid) input.started?.(proc.pid);
    const finish = (stopped: 'timed_out' | 'cancelled' | null) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      input.signal.removeEventListener('abort', cancel);
      const turn = channel.turn(REF);
      const error = started?.message ?? turn?.error?.text ?? '';
      const result: DirectResult = {
        outcome:
          stopped ??
          (started ? 'unstarted' : turn?.state === 'done' && !turn.error ? 'completed' : 'failed'),
        answer: turn?.answer ?? '',
        errorText: error || (turn?.state === 'done' ? '' : 'It stopped before it had finished'),
        files: [...new Set(turn?.edits.map((e) => e.path) ?? [])],
        toolRan: !!turn?.commands || !!turn?.activities.size,
        tokens: channel.spent().at(-1) ?? null,
      };
      if (gone || !proc.pid) return resolve(result);
      // What it changed is compared next, so it has to be gone.
      const late = setTimeout(() => resolve(result), GONE_MS);
      proc.onExit(() => {
        clearTimeout(late);
        resolve(result);
      });
      end(proc.pid);
    };
    const cancel = () => finish('cancelled');
    const timer = setTimeout(() => finish('timed_out'), input.timeoutMs);
    input.signal.addEventListener('abort', cancel, { once: true });
    proc.onData(log);
    proc.onError((e) => {
      started = e;
      finish(null);
    });
    proc.onExit(() => {
      gone = true;
      // Its last words may still be on their way.
      setTimeout(() => finish(null), 500);
    });
    channel.send(REF, `${files}\n\n${input.prompt}`);
  });
}
