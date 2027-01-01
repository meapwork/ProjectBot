import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { attemptEnv, runAttempt, type SpawnFn } from './runner.js';

// What the CLIs printed for real (OpenCode 1.19.0, Antigravity 1.6.4), without what is not read.
let dir: string;
let calls: string[][];
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'pb-events-'));
  calls = [];
  writeFileSync(
    path.join(dir, 'fake.cjs'),
    `const { out, err, code } = JSON.parse(require('node:fs').readFileSync(process.argv[2], 'utf8'));
process.stderr.write(err ?? '');
process.stdout.write(out);
process.exitCode = code ?? 0;`,
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

interface Said {
  out?: unknown[] | string;
  err?: string;
  code?: number;
}
const run = (providerId: 'opencode' | 'antigravity', says: (args: string[]) => Said) => {
  const fake: SpawnFn = (argv, options) => {
    calls.push(argv);
    const said = says(argv);
    const out =
      typeof said.out === 'string'
        ? said.out
        : (said.out ?? []).map((e) => JSON.stringify(e) + '\n').join('');
    const file = path.join(dir, `said-${calls.length}.json`);
    writeFileSync(file, JSON.stringify({ ...said, out }));
    return spawn(process.execPath, [path.join(dir, 'fake.cjs'), file], options);
  };
  return runAttempt({
    target: { providerId, model: null, reasoningEffort: null, accountId: null },
    access: 'edit',
    prompt: 'Do it',
    cwd: dir,
    inGit: false,
    accountEnv: {},
    logPath: path.join(dir, 'run.log'),
    timeoutMs: 20_000,
    signal: new AbortController().signal,
    spawn: fake,
  });
};

const start = { type: 'step_start', part: { type: 'step-start' } };
const text = (words: string, messageID = 'msg_3') => ({
  type: 'text',
  part: { messageID, type: 'text', text: words },
});
const finish = (input: number, output: number, reasoning: number, read: number, write = 0) => ({
  type: 'step_finish',
  part: { tokens: { input, output, reasoning, cache: { read, write } } },
});
const tool = (name: string, state: object) => ({
  type: 'tool_use',
  part: { type: 'tool', tool: name, state: { status: 'completed', ...state } },
});
const error = (message: string) => ({
  type: 'error',
  error: { name: 'UnknownError', data: { message } },
});
const helper = (id: string) => tool('task', { metadata: { sessionId: id } });

it('reads the answer, files and tokens of OpenCode, with those of its helpers', async () => {
  const exported: Record<string, unknown> = {
    ses_one: {
      info: { tokens: { input: 3721, output: 60, reasoning: 0, cache: { read: 6912, write: 0 } } },
      messages: [{ info: { role: 'assistant' }, parts: [helper('ses_two').part] }],
    },
    // An older one has no sum of its own.
    ses_two: {
      info: {},
      messages: [
        { info: { tokens: { input: 5, output: 1, reasoning: 1, cache: { read: 0, write: 2 } } } },
        { info: { role: 'user' } },
      ],
    },
  };
  const result = await run('opencode', (args) =>
    args[1] === 'export'
      ? { out: JSON.stringify(exported[args[2]!], null, 2) }
      : {
          out: [
            start,
            text('First I look.', 'msg_1'),
            helper('ses_one'),
            finish(3462, 115, 43, 1792),
            start,
            tool('write', { input: { filePath: path.join(dir, 'out.txt'), content: 'heron' } }),
            finish(341, 72, 118, 5120),
            start,
            text('done'),
            text('and checked'),
            finish(290, 2, 1, 5376),
          ],
        },
  );
  expect(result).toMatchObject({
    outcome: 'completed',
    answer: 'done\nand checked',
    toolRan: true,
    files: [path.join(dir, 'out.txt')],
    tokens: { input: 4093 + 3721 + 7, cached: 12_288 + 6912, output: 189 + 162 + 60 + 2 },
  });
  expect(calls.map((c) => c.slice(1, 3))).toEqual([
    ['run', '--format'],
    ['export', 'ses_one'],
    ['export', 'ses_two'],
  ]);
});

it('keeps the count of OpenCode when a helper cannot be read', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const result = await run('opencode', (args) =>
    args[1] === 'export'
      ? { err: 'Session not found', code: 1 }
      : {
          out: [
            start,
            helper('ses_gone'),
            finish(10, 1, 0, 0),
            start,
            text('ok'),
            finish(5, 1, 0, 0),
          ],
        },
  );
  expect(result).toMatchObject({
    outcome: 'completed',
    answer: 'ok',
    tokens: { input: 15, cached: 0, output: 2 },
  });
});

it('says what OpenCode failed with, and whether it may have done something', async () => {
  const quota = 'Insufficient balance';
  expect(await run('opencode', () => ({ out: [error(quota)], code: 1 }))).toMatchObject({
    outcome: 'failed',
    errorText: quota,
    toolRan: false,
  });
  // Also when it leaves with 0.
  expect(await run('opencode', () => ({ out: [error(quota)] }))).toMatchObject({
    outcome: 'failed',
  });
  // Ended in the middle of a step, a tool may have been at work: it is told only when it is done.
  expect(await run('opencode', () => ({ out: [start, error(quota)], code: 1 }))).toMatchObject({
    outcome: 'failed',
    toolRan: true,
  });
  // It tried again by itself.
  expect(
    await run('opencode', () => ({
      out: [error('Overloaded'), start, text('ok'), finish(1, 1, 0, 0)],
    })),
  ).toMatchObject({ outcome: 'completed', answer: 'ok' });
});

it('does not take an OpenCode that stopped halfway for done', async () => {
  const refused = tool('bash', {
    status: 'error',
    error: 'The user rejected permission to use this specific tool call.',
  });
  const halfway = {
    type: 'step_finish',
    part: { ...finish(1, 1, 0, 0).part, reason: 'tool-calls' },
  };
  expect(await run('opencode', () => ({ out: [start, refused, halfway] }))).toMatchObject({
    outcome: 'failed',
    reason: 'OpenCode stopped: it may not use bash for this',
  });
});

it('asks nobody, and tells no program the folder this app was started in', () => {
  const before = { PWD: process.env.PWD };
  process.env.PWD = 'S:/somewhere/else';
  try {
    const t = {
      providerId: 'opencode',
      model: null,
      reasoningEffort: null,
      accountId: null,
    } as const;
    const own = JSON.stringify({ permission: { bash: { 'git *': 'ask' }, skill: 'ask' } });
    const env = attemptEnv(t, 'edit', { OPENCODE_CONFIG_CONTENT: own });
    expect(env.PWD).toBeUndefined();
    expect(JSON.parse(env.OPENCODE_CONFIG_CONTENT!)).toMatchObject({
      permission: { edit: 'allow', bash: 'deny', skill: 'deny', external_directory: 'deny' },
    });
    expect(env.OPENCODE_CONFIG_CONTENT).not.toContain('ask');
  } finally {
    if (before.PWD === undefined) delete process.env.PWD;
    else process.env.PWD = before.PWD;
  }
});

const step = (more: object) => ({ event: 'step_update', step_update: { state: 'DONE', ...more } });
const usage = (input_tokens: number, output_tokens: number, cache_read_tokens: number) => ({
  input_tokens,
  output_tokens,
  thinking_tokens: 5,
  cache_read_tokens,
  total_tokens: input_tokens + output_tokens,
});

it('reads the answer, files and tokens of Antigravity', async () => {
  const out = [
    { event: 'init', init: { tools: ['write_to_file'] } },
    step({ step_type: 'tool', tool_name: 'exit_plan_mode', tool_info: { parameters: {} } }),
    step({ step_type: 'agent_response', usage: usage(2154, 76, 24_500) }),
    step({
      step_type: 'tool',
      tool_name: 'read_file',
      tool_info: { parameters: { Path: 'a.txt' } },
    }),
    step({
      step_type: 'tool',
      tool_name: 'write_file',
      tool_info: { parameters: { Path: 'b.txt' } },
    }),
    step({ step_type: 'agent_response', text_delta: 'done', usage: usage(2148, 13, 24_605) }),
  ];
  const end = {
    event: 'result',
    result: { status: 'SUCCESS', response: 'done\n', usage: usage(4302, 89, 49_105) },
  };
  const tokens = { input: 4302, cached: 49_105, output: 89 };
  expect(await run('antigravity', () => ({ out: [...out, end] }))).toMatchObject({
    outcome: 'completed',
    answer: 'done',
    files: ['b.txt'],
    toolRan: true,
    tokens,
  });
  // Cut off, what its steps told still counts.
  expect(await run('antigravity', () => ({ out }))).toMatchObject({ outcome: 'failed', tokens });
});

it('gives the reason of Antigravity without its list of models', async () => {
  const result = {
    status: 'ERROR',
    error: 'model x is not recognized\nAvailable models:\n  Gemini Neon (High)',
  };
  expect(
    await run('antigravity', () => ({ out: [{ event: 'result', result }], code: 1 })),
  ).toMatchObject({ outcome: 'failed', reason: 'model x is not recognized', toolRan: false });
});

it('takes a used-up limit that Antigravity calls a success for a failure', async () => {
  const said = 'Individual quota reached. Resets in 33m38s.';
  const result = { status: 'SUCCESS', response: `Half of it.\n⚠ ${said}` };
  expect(await run('antigravity', () => ({ out: [{ event: 'result', result }] }))).toMatchObject({
    outcome: 'failed',
    errorText: said,
    answer: 'Half of it.',
  });
});

it('reads the text of an Antigravity that cannot print events', async () => {
  const result = await run('antigravity', (args) =>
    args.includes('--output-format')
      ? { err: 'flags provided but not defined: -output-format', code: 2 }
      : { out: 'The answer\n' },
  );
  expect(result).toMatchObject({ outcome: 'completed', answer: 'The answer', toolRan: true });
  expect(result.tokens).toBeNull();
  expect(calls).toHaveLength(2);
});
