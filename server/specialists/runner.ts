// One attempt of a specialist: one CLI process, its command line, and what its output says.
//
// The prompt goes to claude and codex on stdin (then closed, or codex waits forever) and to the
// others as one argument. All of them print JSON lines, which give the answer, the error, the tools
// and what it used. An Antigravity too old for that prints text, and that is read instead.

import { execFile, spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { closeSync, mkdirSync, openSync, writeSync } from 'node:fs';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import type { Tokens } from '../../shared/usage.js';
import { claudeTokens, sum, tokensOf } from '../usage/tokens.js';
import type { SpecialistAccess, SpecialistTarget } from '../../shared/specialists.js';
import { SPECIALIST_ANSWER_MAX } from '../../shared/specialists.js';
import { withCodexCredentialStore } from '../agents/codexAccounts.js';
import { limitSaid } from '../agents/limitSaid.js';
import { withAgent, withPermissions } from '../agents/permissions.js';
import { processEnv } from '../agents/proc.js';
import { getProvider, nativeModelArgs } from '../agents/providers.js';
import { resolveArgv } from '../agents/resolve.js';
import { runDirect } from './direct.js';
import { helperTokens, openCodeReader, readAntigravity } from './events.js';
import { withToolServers } from '../toolServers/attach.js';
import { directTools, onlyTools, openCodeTools, type RunTools } from '../toolServers/subagents.js';

export type SpawnFn = (argv: string[], options: SpawnOptions) => ChildProcess;

export interface AttemptInput {
  target: SpecialistTarget;
  access: SpecialistAccess;
  /** Nothing to do but answer. Where its CLI can, it gets no tools at all. */
  noTools?: boolean;
  prompt: string;
  cwd: string;
  inGit: boolean;
  accountEnv: Record<string, string>;
  /** The folder of its login, when it is an added one. */
  accountHome?: string;
  dropEnv?: string[];
  /** Puts the login's key in, last of all. */
  withKey?(env: Record<string, string>): Promise<Record<string, string>>;
  logPath: string;
  timeoutMs: number;
  signal: AbortSignal;
  /** Connected servers it may use, for this attempt only. */
  tools?: RunTools | null;
  spawn?: SpawnFn;
  /** Its process is there. */
  started?(pid: number): void;
  /** Its CLI is too old to print events. */
  plain?: boolean;
}

export interface AttemptResult {
  outcome: 'completed' | 'failed' | 'unstarted' | 'timed_out' | 'cancelled';
  answer: string;
  /** For a person: why it did not complete. */
  reason: string | null;
  /** The CLI's own error, else the end of stderr. Never the answer. */
  errorText: string;
  files: string[];
  /** Whether it may have run a tool. CLIs that print no events count as yes once started. */
  toolRan: boolean;
  /** What it used, when its CLI says so. */
  tokens: Tokens | null;
}

const LINE_MAX = 4 * 1024 * 1024;
const PLAIN_MAX = 256 * 1024;
const STDERR_MAX = 16 * 1024;
const LOG_MAX = 5 * 1024 * 1024;
/** A grandchild can hold the pipes open after the CLI has gone. */
const PIPE_GRACE_MS = 2000;

/** Two that start together reset the same Windows account of Codex's sandbox (docs/GOTCHAS.md). */
const CODEX_TWICE =
  'If a command could not start at all ("Failed to create unified exec process" or "CreateProcessWithLogonW failed"), run the same command once more: another Codex was starting at that moment.';

/** Keeps the start and the end of a long text. */
export function capText(text: string, max = SPECIALIST_ANSWER_MAX): string {
  if (text.length <= max) return text;
  const marker = '\n\n[... middle left out ...]\n\n';
  const half = Math.floor((max - marker.length) / 2);
  return text.slice(0, half) + marker + text.slice(-half);
}

export function buildAttemptCommand(
  target: SpecialistTarget,
  access: SpecialistAccess,
  prompt: string,
  inGit: boolean,
  plain = false,
): { argv: string[]; stdin: string | null } {
  const provider = getProvider(target.providerId)!;
  const binary = provider.binary!;
  const model = target.model ?? undefined;
  const effort = target.reasoningEffort ?? undefined;
  const modelArgs = nativeModelArgs(provider.id, model, effort);
  const autonomy = provider.autonomyArgs?.[access] ?? [];
  switch (target.providerId) {
    case 'claude':
      return {
        // No MCP servers but those given to it, so a specialist cannot call another one.
        argv: [
          binary,
          '-p',
          ...modelArgs,
          ...autonomy,
          '--output-format',
          'stream-json',
          '--verbose',
          '--strict-mcp-config',
        ],
        stdin: prompt,
      };
    case 'codex':
      return {
        argv: withCodexCredentialStore(
          [
            binary,
            'exec',
            ...modelArgs,
            ...autonomy,
            '--json',
            ...(inGit ? [] : ['--skip-git-repo-check']),
            '-',
          ],
          target.accountId ?? undefined,
        ),
        stdin: process.platform === 'win32' ? `${CODEX_TWICE}\n\n${prompt}` : prompt,
      };
    case 'grok':
      return {
        argv: [
          binary,
          ...modelArgs,
          // Its acceptEdits refuses every edit when nobody is there to ask, so the project is allowed by name.
          ...(access === 'edit'
            ? [
                ...['--permission-mode', 'default'],
                ...['--allow', 'Edit(./**)', '--allow', 'Write(./**)'],
                ...['--deny', 'Edit(./.git/**)', '--deny', 'Write(./.git/**)'],
              ]
            : autonomy),
          // One refused command ends its whole turn. It takes "monitor" for a shell too.
          '--disallowed-tools',
          'run_terminal_command,monitor',
          '--output-format',
          'stream-json',
          `--single=You cannot run commands here.\n\n${prompt}`,
        ],
        stdin: null,
      };
    case 'antigravity':
      return {
        argv: [
          binary,
          ...modelArgs,
          ...(effort ? ['--effort', effort] : []),
          ...autonomy,
          ...(plain ? [] : ['--output-format', 'stream-json']),
          '-p',
          prompt,
        ],
        stdin: null,
      };
    case 'opencode':
      return {
        argv: [
          binary,
          'run',
          ...modelArgs,
          ...(effort ? ['--variant', effort] : []),
          '--format',
          'json',
          '--',
          prompt,
        ],
        stdin: null,
      };
    case 'muse':
      return {
        argv: [binary, 'exec', ...modelArgs, ...autonomy, '--', prompt],
        stdin: null,
      };
    case 'copilot':
      return {
        argv: [binary, ...modelArgs, '-p', prompt],
        stdin: null,
      };
    case 'cline':
    case 'devin':
      return {
        argv: [binary, ...modelArgs, prompt],
        stdin: null,
      };
    case 'mistral':
      return {
        argv: [binary, ...modelArgs],
        stdin: prompt,
      };
  }
}

/**
 * The specialist's environment, without a board token. CODEX_HOME and CLAUDE_CONFIG_DIR are this computer's own
 * login, as for a bot. The launcher drops those of an agent that started the app.
 */
export function attemptEnv(
  target: SpecialistTarget,
  access: SpecialistAccess,
  accountEnv: Record<string, string>,
  dropEnv: string[] = [],
  tools: RunTools['servers'] = [],
  toolEnv: Record<string, string> = {},
): Record<string, string> {
  const env = processEnv();
  const drop = new Set(dropEnv);
  for (const key of Object.keys(env)) {
    const upper = key.toUpperCase();
    if (upper.startsWith('PM_') || drop.has(upper)) delete env[key];
  }
  const merged = { ...env, ...accountEnv };
  // OpenCode has no permission flags; its access level is a config block.
  if (target.providerId !== 'opencode') return merged;
  const ready = withPermissions('opencode', access, ['opencode'], merged).env;
  const config = obj(JSON.parse(ready.OPENCODE_CONFIG_CONTENT!));
  const its = tools.length ? openCodeTools(tools, toolEnv) : null;
  const rules = {
    external_directory: 'deny',
    read: { '*': 'allow', '*.env': 'deny', '*.env.*': 'deny', '*.env.example': 'allow' },
    ...obj(unasked(config.permission)),
    // Helpers of its own follow rules that the project can loosen.
    ...(access === 'read' || its ? { task: 'deny' } : {}),
  };
  const permission = its
    ? {
        '*': 'deny',
        ...Object.fromEntries(
          ['glob', 'grep', 'list', 'todowrite', 'webfetch'].map((tool) => [tool, 'allow']),
        ),
        // Only these of what is set elsewhere: a rule for a server's tools would count more than the ticks.
        ...Object.fromEntries(
          OPENCODE_OWN.flatMap((t) => (t in rules ? [[t, obj(rules)[t]]] : [])),
        ),
        ...its.rules,
      }
    : rules;
  const given = {
    ...config,
    permission,
    ...(its ? { mcp: { ...obj(config.mcp), ...its.mcp } } : {}),
  };
  // As an agent of its own: the project's opencode.json can loosen the rules of any it can name.
  return withAgent(
    { ...ready, OPENCODE_CONFIG_CONTENT: JSON.stringify(given) },
    `projectbot-${randomBytes(6).toString('hex')}`,
    permission,
  );
}

const OPENCODE_OWN = ['read', 'edit', 'bash', 'webfetch', 'external_directory', 'task'];

/** Nobody is there to ask, and a question ends its whole run. Refused outright, it goes on without. */
const unasked = (rule: unknown): unknown =>
  rule === 'ask'
    ? 'deny'
    : rule && typeof rule === 'object'
      ? Object.fromEntries(Object.entries(rule).map(([name, one]) => [name, unasked(one)]))
      : rule;

export function killTree(pid: number): void {
  if (process.platform === 'win32') {
    execFile('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }, () => undefined);
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // Already gone.
  }
}

export interface Parsed {
  answer: string;
  /** A structured error that ends the run as failed. */
  failed: string | null;
  /** An error event that may have been a passing one; used when the process also failed. */
  lastError: string;
  files: Set<string>;
  toolRan: boolean;
  /** It said how it ended. */
  ended: boolean;
  /** Between the start and the end of a step a tool may be at work that is not told yet. */
  midStep: boolean;
  tokens: Tokens | null;
  /** Conversations of helpers it started itself, whose tokens are not in its own. */
  helpers: Set<string>;
}

export type Json = Record<string, unknown>;
export const obj = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {});
export const str = (v: unknown): string => (typeof v === 'string' ? v : '');

function readClaude(event: Json, out: Parsed): void {
  if (event.type === 'assistant') {
    const content = obj(event.message).content;
    for (const raw of Array.isArray(content) ? content : []) {
      const block = obj(raw);
      if (block.type !== 'tool_use') continue;
      out.toolRan = true;
      const file = str(obj(block.input).file_path);
      if (file && ['Write', 'Edit', 'NotebookEdit'].includes(str(block.name))) out.files.add(file);
    }
  } else if (event.type === 'result') {
    out.tokens = claudeTokens(event);
    if (event.is_error) out.failed = str(event.result) || str(event.subtype) || 'Claude failed';
    else out.answer = capText(str(event.result));
  }
}

function readCodex(event: Json, out: Parsed): void {
  if (event.type === 'turn.completed') out.tokens = sum([out.tokens, tokensOf(event.usage)]);
  else if (event.type === 'turn.failed') {
    out.failed = str(obj(event.error).message) || out.lastError || 'Codex failed';
  } else if (event.type === 'error') {
    out.lastError = str(event.message);
  } else if (event.type === 'item.started' || event.type === 'item.completed') {
    const item = obj(event.item);
    const type = str(item.type);
    if (type === 'agent_message') out.answer = capText(str(item.text));
    else if (type && type !== 'reasoning' && type !== 'error' && type !== 'todo_list') {
      out.toolRan = true;
      for (const change of Array.isArray(item.changes) ? item.changes : []) {
        const file = str(obj(change).path);
        if (file) out.files.add(file);
      }
    }
  }
}

function readGrok(event: Json, out: Parsed): void {
  if (event.type === 'assistant') {
    const content = obj(event.message).content;
    const text = (Array.isArray(content) ? content : []).map((c) => str(obj(c).text)).join('');
    // What it says before a tool is not the answer; the last thing it says is.
    if (text.trim()) out.answer = capText(text.trim());
  } else if (event.type === 'tool_call') {
    out.toolRan = true;
    const call = obj(obj(event.tool_call).function);
    const name = str(call.name);
    const result = obj(call.result);
    if (result.error && JSON.stringify(result.error).includes('cancelled the execution'))
      out.lastError = `Grok stopped: it may not use ${name} for this`;
    else if (result.success && ['write', 'search_replace'].includes(name)) {
      try {
        const file = str(obj(JSON.parse(str(call.arguments))).file_path);
        if (file) out.files.add(file);
      } catch {
        // The folder is compared as well.
      }
    }
  } else if (event.type === 'result') {
    out.ended = true;
    out.tokens = tokensOf(event.usage, true);
    if (event.is_error) out.failed = out.lastError || str(event.result) || 'Grok failed';
  } else if (event.type === 'error') {
    out.lastError = str(event.message) || str(obj(event.error).message);
  }
}
const READERS: Partial<Record<string, () => (event: Json, out: Parsed) => void>> = {
  claude: () => readClaude,
  codex: () => readCodex,
  grok: () => readGrok,
  antigravity: () => readAntigravity,
  opencode: openCodeReader,
};

export async function runAttempt(input: AttemptInput): Promise<AttemptResult> {
  const { target, access } = input;
  const built = buildAttemptCommand(target, access, input.prompt, input.inGit, input.plain);
  const { stdin } = built;
  if (input.noTools && target.providerId === 'claude') built.argv.push('--tools', '');
  const given = input.tools?.servers ?? [];
  const keys = Object.keys(input.tools?.env ?? {});
  const argv = onlyTools(
    target.providerId,
    withToolServers(
      target.providerId,
      built.argv,
      given.map((g) => g.server),
      keys,
    ),
    given,
  );
  const reader = (!input.plain && READERS[target.providerId]?.()) || null;
  const parsed: Parsed = {
    answer: '',
    failed: null,
    lastError: '',
    files: new Set(),
    toolRan: false,
    ended: false,
    midStep: false,
    tokens: null,
    helpers: new Set(),
  };
  const result = (
    outcome: AttemptResult['outcome'],
    reason: string | null,
    errorText = '',
  ): AttemptResult => ({
    outcome,
    reason,
    errorText,
    answer: parsed.answer,
    files: [...parsed.files].slice(0, 500),
    toolRan: parsed.toolRan,
    tokens: parsed.tokens,
  });

  mkdirSync(path.dirname(input.logPath), { recursive: true });
  let command = argv;
  let env: Record<string, string>;
  try {
    env = {
      ...attemptEnv(target, access, input.accountEnv, input.dropEnv, given, input.tools?.env),
      ...input.tools?.env,
    };
    if (input.withKey) env = await input.withKey(env);
    // A test's spawn replaces the CLI, so nothing has to be installed for it.
    if (!input.spawn) command = await resolveArgv(argv);
  } catch (e) {
    return result('unstarted', `Could not start: ${(e as Error).message}`);
  }
  if (input.signal.aborted) return result('cancelled', 'Cancelled');
  if (
    (target.providerId === 'antigravity' && (input.accountHome || given.length)) ||
    (target.providerId === 'grok' && given.length)
  ) {
    const run = await runDirect(
      {
        ...input,
        home: input.accountHome,
        env,
        binary: [argv[0]!],
        tools: directTools(given, input.tools?.env ?? {}),
      },
      killTree,
    );
    const why = {
      completed: null,
      cancelled: 'Cancelled',
      timed_out: 'Timed out',
      unstarted: `Could not start: ${run.errorText}`,
      failed: run.errorText.slice(-600) || 'It stopped before it had finished',
    }[run.outcome];
    return { ...run, answer: capText(run.answer), files: run.files.slice(0, 500), reason: why };
  }

  const log = openSync(input.logPath, 'a');
  let logged = 0;
  const writeLog = (text: string) => {
    if (logged >= LOG_MAX) return;
    logged += text.length;
    try {
      writeSync(log, text);
    } catch {
      // The log is for reading later; losing it must not fail the run.
    }
  };
  // The prompt is in the run's row already; keep it out of the logged command.
  writeLog(`$ ${command.map((a) => (a.includes(input.prompt) ? '<prompt>' : a)).join(' ')}\n`);

  let line = '';
  let skipping = false;
  let plain = '';
  let events = 0;
  let stderr = '';
  const takeLine = (text: string) => {
    let event: unknown;
    try {
      event = JSON.parse(text);
    } catch {
      return;
    }
    events++;
    reader!(obj(event), parsed);
  };
  const onStdout = (text: string) => {
    writeLog(text);
    if (!reader) {
      plain = capText(plain + text, PLAIN_MAX);
      return;
    }
    const pieces = text.split('\n');
    pieces.forEach((piece, i) => {
      if (!skipping) line += piece;
      if (line.length > LINE_MAX) {
        line = '';
        skipping = true;
      }
      if (i === pieces.length - 1) return;
      if (!skipping && line.trim()) takeLine(line);
      line = '';
      skipping = false;
    });
  };
  const onStderr = (text: string) => {
    writeLog(text);
    stderr = (stderr + text).slice(-STDERR_MAX);
  };

  let timedOut = false;
  let spawnError: Error | null = null;
  const code = await new Promise<number | null>((resolve) => {
    let child: ChildProcess;
    try {
      child = (input.spawn ?? ((a, o) => spawn(a[0]!, a.slice(1), o)))(command, {
        cwd: input.cwd,
        env,
        stdio: [stdin === null ? 'ignore' : 'pipe', 'pipe', 'pipe'],
        // A group of its own on POSIX, so the whole tree can be ended.
        detached: process.platform !== 'win32',
        windowsHide: true,
      });
    } catch (e) {
      spawnError = e as Error;
      return resolve(null);
    }
    const stop = () => {
      if (child.pid && child.exitCode === null) killTree(child.pid);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, input.timeoutMs);
    input.signal.addEventListener('abort', stop, { once: true });
    let grace: NodeJS.Timeout | undefined;
    let done = false;
    const finish = (exit: number | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearTimeout(grace);
      input.signal.removeEventListener('abort', stop);
      child.stdout?.destroy();
      child.stderr?.destroy();
      resolve(exit);
    };
    if (child.pid !== undefined) input.started?.(child.pid);
    const out = new StringDecoder('utf8');
    const err = new StringDecoder('utf8');
    child.stdout?.on('data', (d: Buffer) => onStdout(out.write(d)));
    child.stderr?.on('data', (d: Buffer) => onStderr(err.write(d)));
    child.on('error', (e) => {
      if (child.pid === undefined) {
        spawnError = e;
        finish(null);
      }
    });
    child.on('exit', (exit) => {
      grace = setTimeout(() => finish(exit), PIPE_GRACE_MS);
    });
    child.on('close', (exit) => finish(exit));
    // Without events there is no telling what it did.
    if (!reader && child.pid !== undefined) parsed.toolRan = true;
    // The CLI may exit before reading its input.
    child.stdin?.on('error', () => undefined);
    child.stdin?.end(stdin);
  });

  if (reader && line.trim() && !skipping) takeLine(line);
  if (!reader) parsed.answer = capText(plain.trim());
  closeSync(log);
  if (parsed.midStep) parsed.toolRan = true;
  parsed.answer = capText(parsed.answer);
  if (
    target.providerId === 'antigravity' &&
    !input.plain &&
    !events &&
    code &&
    /output-format/.test(stderr) &&
    !input.signal.aborted
  )
    return runAttempt({ ...input, plain: true });
  // Not one event: there is no telling what it did.
  if (!events && ['antigravity', 'opencode'].includes(target.providerId) && !spawnError)
    parsed.toolRan = true;
  if (parsed.helpers.size && !input.signal.aborted)
    parsed.tokens = sum([
      parsed.tokens,
      await helperTokens(parsed.helpers, async (args) => {
        const argv = [getProvider('opencode')!.binary!, ...args];
        return {
          argv: input.spawn ? argv : await resolveArgv(argv),
          options: {
            cwd: input.cwd,
            env,
            stdio: ['ignore', 'pipe', 'ignore'],
            detached: process.platform !== 'win32',
            windowsHide: true,
          },
          spawn: input.spawn ?? ((a, o) => spawn(a[0]!, a.slice(1), o)),
        };
      }),
    ]);

  if (input.signal.aborted) return result('cancelled', 'Cancelled');
  const failedToStart = spawnError as Error | null;
  if (failedToStart) return result('unstarted', `Could not start: ${failedToStart.message}`);
  if (timedOut) return result('timed_out', 'Timed out');
  // The same with OpenCode, in the middle of its work.
  if (target.providerId === 'opencode' && code === 0 && events && !parsed.ended)
    parsed.failed ??= parsed.lastError || 'OpenCode stopped before it had finished';
  // Refused something, Grok leaves with 0 and without a last word.
  if (target.providerId === 'grok' && code === 0 && !parsed.ended)
    parsed.failed = parsed.lastError || 'Grok stopped before it had finished';
  if (target.providerId === 'antigravity' && reader && code === 0 && !parsed.ended)
    parsed.failed = 'Antigravity stopped before it had finished';
  const limit = target.providerId === 'antigravity' ? limitSaid(parsed.answer) : null;
  if (limit) {
    parsed.answer = limit.before;
    parsed.failed ??= limit.text;
  }
  if (code === 0 && !parsed.failed) return result('completed', null);
  const tail = stderr
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(-8)
    .join('\n');
  const errorText = parsed.failed || parsed.lastError || tail;
  const reason = errorText ? errorText.slice(-600) : `Exited with code ${code ?? 'unknown'}`;
  return result('failed', reason, errorText);
}
