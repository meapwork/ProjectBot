import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  SpecialistHold,
  SpecialistInput,
  SpecialistRun,
  SpecialistTarget,
} from '../../shared/specialists.js';
import { openDb, type Db } from '../db.js';
import { insertProject } from '../store.js';
import { registerSpecialistRoutes } from './routes.js';
import { attemptEnv, buildAttemptCommand, capText, type SpawnFn } from './runner.js';
import { processStart } from './leftover.js';
import { resetTime, SpecialistService, type SpecialistOptions } from './service.js';
import { callSpecialistTool, SPECIALIST_TOOLS } from './tools.js';

// A stand-in for codex. The model name picks what it does.
const FAKE = `
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const args = process.argv.slice(2);
const model = args[args.findIndex((a) => a === '-m' || a === '--model') + 1];
const emit = (e) => process.stdout.write(JSON.stringify(e) + '\\n');
const single = args.find((a) => a.startsWith('--single='));
const say = (text) => {
  if (!single) return emit({ type: 'item.completed', item: { type: 'agent_message', text } });
  emit({ type: 'assistant', message: { content: [{ type: 'text', text }] } });
  emit({ type: 'result', is_error: false, result: text });
};
const grokTool = (name, result) => emit({ type: 'tool_call', subtype: 'completed', tool_call: {
  function: { name, arguments: JSON.stringify({ file_path: 'art.png' }), result } } });
const fail = (message) => {
  emit({ type: 'error', message });
  emit({ type: 'turn.failed', error: { message } });
  process.exitCode = 1;
};
const QUOTA = 'Your workspace is out of credits. Ask your workspace owner to refill in order to continue.';
let prompt = single ? single.slice(9) : '';
process.stdin.on('data', (d) => (prompt += d));
process.stdin.on('end', () => {
  if (model === 'read-back') say(prompt);
  else if (model === 'ok') say('done: ' + prompt.split('Task:\\n')[1]);
  else if (model === 'talk') say('The log says: usage limit reached, 429, out of credits.');
  else if (model === 'talk-crash') { say('usage limit reached'); console.error('segfault'); process.exitCode = 3; }
  else if (model === 'quota') fail(QUOTA);
  else if (model === 'quota-stderr') { console.error('ERROR: ' + QUOTA); process.exitCode = 1; }
  else if (model === 'tool-quota') {
    emit({ type: 'item.completed', item: { type: 'command_execution', command: 'ls' } });
    fail(QUOTA);
  }
  else if (model === 'write-quota' || model === 'edit-dirty-quota') {
    emit({ type: 'item.started', item: { type: 'command_execution', command: 'write' } });
    say('Half of it is drawn.');
    if (model === 'write-quota') fs.writeFileSync('made.png', 'x');
    else fs.appendFileSync('dirty.txt', 'more');
    fail(QUOTA);
  }
  // Someone else's edit while this one ran no tool.
  else if (model === 'bystander-quota') { fs.writeFileSync('other.txt', 'x'); fail(QUOTA); }
  else if (model === 'write-ok') {
    fs.writeFileSync('art.png', 'x');
    emit({ type: 'item.completed', item: { type: 'file_change', changes: [{ path: 'art.png' }] } });
    say('saved art.png');
  }
  // As recorded from Grok: it leaves with 0 and no result once something is refused.
  else if (model === 'grok-refused') {
    emit({ type: 'assistant', message: { content: [{ type: 'text', text: 'I will count them.' }] } });
    grokTool('monitor', { error: [{ content: { text: 'User cancelled the execution for tool' } }] });
  }
  else if (model === 'grok-writes') {
    emit({ type: 'assistant', message: { content: [{ type: 'text', text: 'First the file.' }] } });
    fs.writeFileSync('art.png', 'x');
    grokTool('write', { success: {} });
    say('Saved art.png');
  }
  // Works beside another one: each saves the file of its task.
  else if (model === 'mate') {
    emit({ type: 'item.started', item: { type: 'command_execution', command: 'draw' } });
    fs.writeFileSync(/save (\\S+\\.png)/.exec(prompt)[1], 'x');
    const both = setInterval(() => {
      if (!fs.existsSync('one.png') || !fs.existsSync('two.png')) return;
      clearInterval(both);
      setTimeout(() => say('Saved.'), 300);
    }, 50);
  }
  else if (model === 'overlap') {
    const home = process.env.CODEX_HOME;
    if (!['home-of-11', 'home-of-22'].includes(home)) process.exit(2);
    fs.writeFileSync(home, String(process.pid));
    const limit = setTimeout(() => process.exit(3), 20000);
    const wait = setInterval(() => {
      if (!fs.existsSync('release')) return;
      clearTimeout(limit);
      clearInterval(wait);
      say(home);
    }, 25);
  }
  else if (model === 'env') say(JSON.stringify({
    args, board: process.env.PM_BOARD_TOKEN ?? null, codex: process.env.CODEX_HOME ?? null,
    claude: process.env.CLAUDE_CONFIG_DIR ?? null,
  }));
  else if (model === 'hang') {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    fs.writeFileSync('grandchild.pid', String(child.pid));
    setInterval(() => {}, 1000);
  }
});
`;

let root: string;
let project: string;
let db: Db;
let projectId: number;
let holds: Map<string, SpecialistHold>;
let heldCalls: { model: string | null; account: string | null; kind: string }[];
let finished: SpecialistRun[];
let services: SpecialistService[];
let spawns: number;

const key = (t: SpecialistTarget) => `${t.model}/${t.accountId}`;

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'pm-specialists-'));
  project = path.join(root, 'project');
  mkdirSync(project);
  writeFileSync(path.join(root, 'fake.cjs'), FAKE);
  db = openDb(':memory:');
  projectId = insertProject(db, 'Demo', project);
  holds = new Map();
  heldCalls = [];
  finished = [];
  services = [];
  spawns = 0;
});

afterEach(async () => {
  for (const s of services) await s.close();
  db.close();
  // Windows lets go of a killed process's working folder a moment after it has gone.
  await until(() => {
    try {
      rmSync(root, { recursive: true, force: true });
      return true;
    } catch {
      return false;
    }
  });
});

const fakeSpawn: SpawnFn = (argv, options) => {
  spawns++;
  return spawn(process.execPath, [path.join(root, 'fake.cjs'), ...argv], options);
};

function service(options: Partial<SpecialistOptions> = {}): SpecialistService {
  const s = new SpecialistService(db, {
    dataDir: path.join(root, 'data'),
    projectPath: (id) =>
      (db.prepare('SELECT path FROM projects WHERE id = ?').get(id)?.path as string) ?? null,
    accountEnv: (accountId) => ({ CODEX_HOME: `home-of-${accountId}` }),
    held: (t) => holds.get(key(t)) ?? null,
    hold: (t, kind) => {
      heldCalls.push({ model: t.model, account: t.accountId, kind });
      holds.set(key(t), { reason: kind, until: null });
    },
    onFinished: (run) => finished.push(run),
    spawn: fakeSpawn,
    ...options,
  });
  services.push(s);
  return s;
}

const target = (model: string, accountId: string | null = null): SpecialistTarget => ({
  providerId: 'codex',
  model,
  reasoningEffort: null,
  accountId,
});

const define = (s: SpecialistService, models: string[], extra: Partial<SpecialistInput> = {}) =>
  s.create({
    projectId: null,
    name: `S${s.list().length + 1}`,
    purpose: 'test',
    instructions: '',
    access: 'read',
    timeoutMinutes: 5,
    targets: models.map((m) => target(m)),
    rotation: 'in-order',
    switchAtPercent: null,
    ...extra,
  });

const start = (s: SpecialistService, specialistId: number, sessionId: number | null = null) =>
  s.run({ specialistId, projectId, sessionId, task: 'draw a cat' });

async function ended(s: SpecialistService, id: number): Promise<SpecialistRun> {
  for (;;) {
    const run = await s.wait(id, 20);
    if (run.status !== 'queued' && run.status !== 'running') return run;
  }
}

const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
    cwd: project,
    stdio: 'ignore',
  });

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const until = async (check: () => boolean) => {
  for (let i = 0; i < 300 && !check(); i++) await new Promise((r) => setTimeout(r, 50));
  expect(check()).toBe(true);
};

describe('connected tools', () => {
  it('go to the attempt with a token of its own, and a run without them is told', async () => {
    let over = 0;
    const shelf = { name: 'shelf', argv: ['x'], variables: ['SHELF_KEY'] };
    const tools: NonNullable<SpecialistOptions['tools']> = {
      forRun: async ({ bot }) => ({
        servers: bot === 1 ? [{ server: shelf, tools: ['look_up'], others: [] }] : [],
        env: bot === 1 ? { SHELF_KEY: 'k' } : {},
        without: bot === 1 ? [] : ['shelf'],
        end: () => void over++,
      }),
    };
    const s = service({ tools });
    const one = define(s, ['quota', 'env'], { access: 'edit' });
    const run = s.run({ specialistId: one.id, projectId, sessionId: null, task: 't', toolsBot: 1 });
    const done = await ended(s, run.id);
    // In the owner's order, and each attempt gets them anew.
    expect(done.attempts.map((a) => a.target.model)).toEqual(['quota', 'env']);
    const { args } = JSON.parse(done.answer!) as { args: string[] };
    expect(args).toContain('mcp_servers.shelf.enabled_tools=["look_up"]');
    expect(over).toBe(2);
    const two = define(s, ['read-back'], { access: 'edit' });
    const said = (await callSpecialistTool(
      s,
      { sessionId: null, projectId, toolsBot: 2 },
      'run_subagent',
      { name: two.name, task: 't' },
    )) as { runId: number; note?: string };
    expect(said.note).toContain('without shelf');
    expect((await ended(s, said.runId)).answer).toContain('You do not have shelf this time');
    // One that may only read gets none.
    const three = define(s, ['read-back']);
    expect((await ended(s, start(s, three.id).id)).answer).not.toContain('shelf');
  });
});

describe('failover', () => {
  it('moves to the next target on the credits message and holds the first', async () => {
    const s = service();
    const run = await ended(s, start(s, define(s, ['quota', 'ok']).id).id);
    expect(run.status).toBe('completed');
    expect(run.answer).toBe('done: draw a cat');
    expect(run.attempts.map((a) => [a.target.model, a.outcome])).toEqual([
      ['quota', 'failed'],
      ['ok', 'completed'],
    ]);
    expect(run.attempts[0]!.reason).toContain('out of credits');
    expect(heldCalls).toEqual([{ model: 'quota', account: null, kind: 'usage_limit' }]);
    expect(finished.map((r) => r.id)).toEqual([run.id]);
  });

  it('reads the error from stderr when there is no structured one', async () => {
    const s = service();
    const run = await ended(s, start(s, define(s, ['quota-stderr', 'ok']).id).id);
    expect(run.status).toBe('completed');
    expect(heldCalls[0]!.kind).toBe('usage_limit');
  });

  it('does not move on for an answer that talks about limits', async () => {
    const s = service();
    const run = await ended(s, start(s, define(s, ['talk', 'ok']).id).id);
    expect(run.status).toBe('completed');
    expect(run.attempts).toHaveLength(1);
    expect(heldCalls).toEqual([]);
  });

  it('ends the run on another failure, whatever the answer said', async () => {
    const s = service();
    const run = await ended(s, start(s, define(s, ['talk-crash', 'ok']).id).id);
    expect(run.status).toBe('failed');
    expect(run.error).toBe('segfault');
    expect(run.attempts).toHaveLength(1);
    expect(heldCalls).toEqual([]);
  });

  it('moves past a CLI that cannot start, without holding it', async () => {
    const s = service({
      spawn: (argv, options) =>
        argv.includes('gone')
          ? spawn(path.join(root, 'no-such-program'), [], options)
          : fakeSpawn(argv, options),
    });
    const run = await ended(s, start(s, define(s, ['gone', 'ok']).id).id);
    expect(run.status).toBe('completed');
    expect(run.attempts[0]!.reason).toContain('Could not start');
    expect(heldCalls).toEqual([]);
  });

  it('starts one that only reads with the full name of its model, and keeps the chosen one', async () => {
    const started: string[] = [];
    const s = service({
      fullModel: async (_, name) => (name === 'short' ? 'ok' : name),
      spawn: (argv, options) => {
        started.push(argv[argv.indexOf('-m') + 1]!);
        return fakeSpawn(argv, options);
      },
    });
    const run = await ended(s, start(s, define(s, ['short']).id).id);
    expect(run.status).toBe('completed');
    expect(started).toEqual(['ok']);
    expect(run.attempts[0]!.target.model).toBe('short');
    await ended(s, start(s, define(s, ['short'], { access: 'edit' }).id).id);
    expect(started[1]).toBe('short');
  });

  it('treats a signed-out account as a refused sign-in and moves on', async () => {
    const s = service({
      accountEnv: () => {
        throw new Error('The account "a" is not signed in.');
      },
    });
    const spec = define(s, [], { targets: [target('ok', 'a'), target('ok')] });
    const run = await ended(s, start(s, spec.id).id);
    expect(run.status).toBe('completed');
    expect(run.attempts[0]!.reason).toContain('not signed in');
    expect(heldCalls).toEqual([{ model: 'ok', account: 'a', kind: 'auth_refused' }]);
  });

  it('gives each account its own environment', async () => {
    const s = service();
    const spec = define(s, [], { targets: [target('quota', 'a'), target('env', 'b')] });
    const run = await ended(s, start(s, spec.id).id);
    expect(JSON.parse(run.answer!).codex).toBe('home-of-b');
  });
});

describe('edit access', () => {
  const edit = { access: 'edit' as const };

  it('lets the backup carry on from the files and words of the one that was cut off', async () => {
    git('init');
    const s = service();
    const run = await ended(s, start(s, define(s, ['write-quota', 'read-back'], edit).id).id);
    expect(run.status).toBe('completed');
    expect(run.answer).toContain('made.png');
    expect(run.answer).toContain('Half of it is drawn.');
    expect(run.answer).toContain('repeat nothing');
    expect(run.files).toEqual(['made.png']);
    expect(run.attempts.map((a) => a.outcome)).toEqual(['failed', 'completed']);
    expect(heldCalls).toHaveLength(1);
  });

  it('notices more edits to a file that was already dirty', async () => {
    git('init');
    writeFileSync(path.join(project, 'dirty.txt'), 'start');
    const s = service();
    const run = await ended(s, start(s, define(s, ['edit-dirty-quota', 'read-back'], edit).id).id);
    expect(run.answer).toContain('dirty.txt');
  });

  it('moves on in git when nothing changed, even after a tool', async () => {
    git('init');
    const s = service();
    const run = await ended(s, start(s, define(s, ['tool-quota', 'ok'], edit).id).id);
    expect(run.status).toBe('completed');
  });

  it('moves on when the tree changed but the attempt ran no tool', async () => {
    git('init');
    const s = service();
    const run = await ended(s, start(s, define(s, ['bystander-quota', 'read-back'], edit).id).id);
    expect(run.status).toBe('completed');
    expect(run.answer).not.toContain('Another model began');
    expect(run.files).toEqual([]);
  });

  it('without git, says that files may have changed when a CLI that reports no tools had started', async () => {
    const s = service();
    const spec = define(s, [], {
      ...edit,
      targets: [{ ...target('quota-stderr'), providerId: 'antigravity' }, target('read-back')],
    });
    const run = await ended(s, start(s, spec.id).id);
    expect(run.answer).toContain('may have changed files');
    expect(heldCalls).toHaveLength(1);
  });

  it('starts afresh when the one before did nothing', async () => {
    const s = service();
    const run = await ended(s, start(s, define(s, ['quota', 'read-back'], edit).id).id);
    expect(run.answer).not.toContain('Another model began');
  });

  it('takes the next login of the same tool when one is at its limit', async () => {
    holds.set('ok/null', { reason: 'usage_limit', until: '2026-12-26T00:00:00.000Z' });
    const s = service({ logins: () => [null, 'a', 'b'] });
    const spec = define(s, ['ok']);
    expect(s.view(spec)).toMatchObject({ holds: [null], nextTarget: 0 });
    const run = await ended(s, start(s, spec.id).id);
    expect(run.attempts.map((a) => a.target.accountId)).toEqual(['a']);
    for (const login of ['a', 'b'])
      holds.set(`ok/${login}`, {
        reason: 'usage_limit',
        until: `2026-12-25T0${login === 'a' ? 9 : 5}:00:00.000Z`,
      });
    expect(s.view(spec).holds).toEqual([
      { reason: 'usage_limit', until: '2026-12-25T05:00:00.000Z' },
    ]);
  });

  it('gives two runs at the same time a login each', async () => {
    const s = service({ logins: () => [null, 'a'] });
    const spec = define(s, ['ok']);
    const runs = [start(s, spec.id), start(s, spec.id)];
    const used = await Promise.all(
      runs.map(async (r) => (await ended(s, r.id)).attempts[0]!.target.accountId),
    );
    expect(used.sort()).toEqual(['a', null]);
  });

  it('keeps to a login that was chosen, this computer’s own included', async () => {
    holds.set('ok/null', { reason: 'usage_limit', until: null });
    const s = service({ logins: () => [null, 'a'] });
    const own = define(s, [], { targets: [target('ok', '0')] });
    expect(s.view(own)).toMatchObject({ nextTarget: null });
    const both = define(s, [], { targets: [target('ok', '0'), target('ok', 'a')] });
    const run = await ended(s, start(s, both.id).id);
    expect(run.attempts.map((a) => a.target.accountId)).toEqual(['a']);
  });

  it('leaves a model before its limit while another has more room', async () => {
    const low = new Set(['ok/null']);
    const s = service({
      logins: () => [null, 'a'],
      low: (t, percent) => percent === 10 && low.has(key(t)),
    });
    const spec = define(s, ['ok', 'talk'], { switchAtPercent: 10 });
    const first = await ended(s, start(s, spec.id).id);
    expect(first.attempts[0]!.target).toMatchObject({ model: 'ok', accountId: 'a' });
    low.add('ok/a');
    expect(s.view(spec).nextTarget).toBe(1);
    holds
      .set('talk/null', { reason: 'held', until: null })
      .set('talk/a', { reason: 'held', until: null });
    // Nothing better: what is left is used.
    expect(s.view(spec).nextTarget).toBe(0);
  });

  it('reports the files a finished run made', async () => {
    git('init');
    const s = service();
    const run = await ended(s, start(s, define(s, ['write-ok'], edit).id).id);
    expect(run.files).toEqual(['art.png']);
  });

  it('takes the last word of Grok for its answer, and a refusal for a failure', async () => {
    git('init');
    const s = service();
    const grok = (model: string) =>
      s.create({
        ...define(s, ['ok'], { ...edit, name: `Base ${model}` }),
        name: model,
        targets: [{ ...target(model), providerId: 'grok' }],
      } as SpecialistInput).id;
    expect(await ended(s, start(s, grok('grok-writes')).id)).toMatchObject({
      status: 'completed',
      answer: 'Saved art.png',
      files: ['art.png'],
    });
    const refused = await ended(s, start(s, grok('grok-refused')).id);
    expect(refused).toMatchObject({ status: 'failed', answer: null });
    expect(refused.error).toContain('may not use monitor');
  });

  it('does not take the file of another run at the same time for its own', async () => {
    git('init');
    const s = service();
    const save = (file: string) =>
      s.run({
        specialistId: define(s, ['mate'], edit).id,
        projectId,
        sessionId: null,
        task: `Please save ${file}`,
      });
    const one = save('one.png');
    const two = save('two.png');
    expect((await ended(s, one.id)).files).toEqual(['one.png']);
    expect((await ended(s, two.id)).files).toEqual(['two.png']);
  });
});

describe('holds and order', () => {
  it('fails at once when every target is held, and says when one is back', () => {
    const s = service();
    const spec = define(s, ['ok', 'talk']);
    holds.set('ok/null', { reason: 'usage_limit', until: '2030-01-02T00:00:00.000Z' });
    holds.set('talk/null', { reason: 'overloaded', until: '2030-01-01T00:00:00.000Z' });
    const run = start(s, spec.id);
    expect(run.status).toBe('failed');
    expect(run.error).toContain('expected back at 2030-01-01');
    expect(run.attempts).toEqual([]);
    expect(spawns).toBe(0);
    expect(finished).toHaveLength(1);
    expect(s.view(spec).nextTarget).toBeNull();
  });

  it('spread starts with the ready target used longest ago', async () => {
    const s = service();
    const spec = define(s, ['ok', 'talk', 'env'], { rotation: 'spread' });
    const used: (string | null)[] = [];
    for (let i = 0; i < 4; i++) {
      used.push((await ended(s, start(s, spec.id).id)).attempts[0]!.target.model);
      await new Promise((r) => setTimeout(r, 5));
    }
    expect(used).toEqual(['ok', 'talk', 'env', 'ok']);
    holds.set('talk/null', { reason: 'x', until: null });
    expect(s.view(spec).nextTarget).toBe(2);
  });

  it('reads a reset time from the error', () => {
    expect(resetTime('Claude AI usage limit reached|1893456000')).toBe('2030-01-01T00:00:00.000Z');
    expect(resetTime('Try again in 1 day 2 hours.', 0)).toBe('1970-01-02T02:00:00.000Z');
    expect(resetTime('Quota reached. Resets in 1h30m.', 0)).toBe('1970-01-01T01:30:00.000Z');
    expect(resetTime('out of credits')).toBeUndefined();
  });
});

describe('processes and limits', () => {
  it('kills the whole process tree on timeout', async () => {
    const s = service();
    const spec = define(s, ['hang', 'ok'], { timeoutMinutes: 0.05 });
    const run = await ended(s, start(s, spec.id).id);
    expect(run.status).toBe('failed');
    expect(run.error).toContain('Timed out');
    expect(run.attempts.map((a) => a.outcome)).toEqual(['timed_out']);
    const pid = Number(readFileSync(path.join(project, 'grandchild.pid'), 'utf8'));
    await until(() => !alive(pid));
  });

  it('cancels a running run and one that is still starting', async () => {
    const s = service();
    const spec = define(s, ['hang']);
    const run = start(s, spec.id);
    const file = path.join(project, 'grandchild.pid');
    await until(() => existsSync(file) && readFileSync(file, 'utf8') !== '');
    expect(s.cancel(run.id).status).toBe('cancelled');
    await until(() => !alive(Number(readFileSync(file, 'utf8'))));
    const early = start(s, spec.id);
    expect(s.cancel(early.id).status).toBe('cancelled');
    await s.close();
    expect(spawns).toBe(1);
    expect(finished.map((r) => r.status)).toEqual(['cancelled', 'cancelled']);
  });

  it('queues above three per project and lets a queued run be cancelled', async () => {
    const s = service();
    const spec = define(s, ['hang']);
    const runs = [1, 2, 3, 4].map(() => start(s, spec.id));
    expect(runs.map((r) => r.status)).toEqual(['running', 'running', 'running', 'queued']);
    const other = insertProject(db, 'Other', root);
    const elsewhere = s.run({
      specialistId: spec.id,
      projectId: other,
      sessionId: null,
      task: 't',
    });
    expect(elsewhere.status).toBe('running');
    expect(s.cancel(runs[3]!.id).status).toBe('cancelled');
  });

  it('starts a queued run when a slot frees up', async () => {
    const s = service();
    const hang = define(s, ['hang']);
    const busy = [1, 2, 3].map(() => start(s, hang.id));
    const queued = start(s, define(s, ['ok']).id);
    expect(queued.status).toBe('queued');
    s.cancel(busy[0]!.id);
    expect((await ended(s, queued.id)).status).toBe('completed');
  });

  it('allows twenty calls an hour for one session', () => {
    const s = service();
    const spec = define(s, ['ok']);
    holds.set('ok/null', { reason: 'held', until: null });
    for (let i = 0; i < 20; i++) start(s, spec.id, 7);
    expect(() => start(s, spec.id, 7)).toThrow(/last hour/);
    expect(start(s, spec.id, 8).status).toBe('failed');
  });

  it('marks a run that was running as failed after a restart and does not start it again', async () => {
    const s = service();
    const spec = define(s, ['ok']);
    db.prepare(
      `INSERT INTO specialist_runs (specialist_id, definition, project_id, task, status, attempts,
         created_at) VALUES (?, ?, ?, 'old', 'running', ?, ?)`,
    ).run(
      spec.id,
      JSON.stringify(spec),
      projectId,
      JSON.stringify([
        { target: target('ok'), startedAt: 'x', endedAt: null, outcome: 'running', reason: null },
      ]),
      new Date().toISOString(),
    );
    const next = service();
    await new Promise((r) => setTimeout(r, 20));
    const run = next.runs()[0]!;
    expect(run.status).toBe('failed');
    expect(run.error).toBe('ProjectBot stopped while it ran');
    expect(run.attempts[0]!.outcome).toBe('failed');
    expect(spawns).toBe(0);
    expect(finished).toHaveLength(1);
  });

  it('ends the process that outlived the app, and no other one with its number', async () => {
    const s = service();
    const { id } = start(s, define(s, ['hang']).id);
    const file = path.join(project, 'grandchild.pid');
    await until(() => existsSync(file) && readFileSync(file, 'utf8') !== '');
    const child = Number(readFileSync(file, 'utf8'));
    const row = () =>
      db.prepare('SELECT pid, pid_at FROM specialist_runs WHERE id = ?').get(id) as {
        pid: number;
        pid_at: string;
      };
    const { pid, pid_at } = row();
    expect(alive(pid)).toBe(true);

    // Started at another time, so the number was given to another program since.
    db.prepare("UPDATE specialist_runs SET pid_at = '2020-01-01T00:00:00.000Z'").run();
    const first = service();
    await until(() => first.runs()[0]!.status === 'failed');
    await new Promise((r) => setTimeout(r, 500));
    expect(alive(pid)).toBe(true);

    db.prepare("UPDATE specialist_runs SET status = 'running', pid_at = ?").run(pid_at);
    const second = service();
    await until(() => second.runs()[0]!.status === 'failed' && !alive(pid) && !alive(child));
    expect(await processStart(pid)).toBeNull();
  });
});

describe('command line and environment', () => {
  it('passes no board token, the login of this computer or the chosen one, and only safe flags', async () => {
    const before = { ...process.env };
    Object.assign(process.env, {
      PM_BOARD_TOKEN: 'secret',
      CODEX_HOME: 'own-codex',
      CLAUDE_CONFIG_DIR: 'own-claude',
    });
    try {
      const s = service();
      const run = await ended(s, start(s, define(s, ['env']).id).id);
      const seen = JSON.parse(run.answer!);
      expect(seen).toMatchObject({ board: null, codex: 'own-codex', claude: 'own-claude' });
      expect(seen.args).toEqual(
        expect.arrayContaining(['exec', '--sandbox', 'read-only', '--skip-git-repo-check', '-']),
      );
      const chosen = service({ accountOverrides: () => ['CODEX_HOME', 'CLAUDE_CONFIG_DIR'] });
      const targets = [target('env', '11')];
      const other = await ended(chosen, start(chosen, define(chosen, [], { targets }).id).id);
      expect(JSON.parse(other.answer!)).toMatchObject({ codex: 'home-of-11', claude: null });
    } finally {
      process.env = before;
    }
  });

  it('builds each CLI with its access mode and never skips all checks', () => {
    const muse = {
      providerId: 'muse' as const,
      model: 'muse-spark-1.3',
      reasoningEffort: null,
      accountId: null,
    };
    expect(buildAttemptCommand(muse, 'read', '--test', true).argv).toEqual([
      'muse',
      'exec',
      '--model',
      'muse-spark-1.3',
      '--disable-write',
      '--disable-shell',
      '--',
      '--test',
    ]);
    for (const providerId of ['claude', 'codex', 'grok', 'antigravity', 'opencode'] as const) {
      for (const access of ['read', 'edit'] as const) {
        const t = { providerId, model: 'm', reasoningEffort: 'high', accountId: null };
        const { argv, stdin } = buildAttemptCommand(t, access, 'PROMPT', true);
        expect(argv.join(' ')).not.toMatch(/bypass|danger|--auto|always-approve|skip-git/);
        expect(stdin ?? argv.join(' ')).toContain('PROMPT');
      }
    }
    const t = {
      providerId: 'claude' as const,
      model: null,
      reasoningEffort: null,
      accountId: null,
    };
    expect(buildAttemptCommand(t, 'read', 'p', true).argv).toEqual(
      expect.arrayContaining(['--permission-mode', 'plan', '--strict-mcp-config']),
    );
    const open = attemptEnv({ ...t, providerId: 'opencode' }, 'read', {});
    expect(JSON.parse(open.OPENCODE_CONFIG_CONTENT!).permission.edit).toBe('deny');
  });

  it('keeps the start and end of a long answer', () => {
    const text = capText('a'.repeat(40_000) + 'z'.repeat(40_000));
    expect(text.length).toBeLessThanOrEqual(32_000);
    expect(text.startsWith('a')).toBe(true);
    expect(text.endsWith('z')).toBe(true);
  });
});

describe('agent tools', () => {
  it.each(['pinned', 'pooled'])('keeps overlapping calls on separate %s logins', async (mode) => {
    const ids = ['11', '22'];
    const s = service({ logins: () => ids });
    const caller = { sessionId: 1, projectId };
    const pooled = mode === 'pooled' ? define(s, ['overlap'], { projectId }) : null;
    const runs: number[] = [];
    // A single caller starts both jobs before collecting either answer.
    for (const id of ids) {
      const spec = pooled ?? define(s, [], { projectId, targets: [target('overlap', id)] });
      const run = (await callSpecialistTool(s, caller, 'run_subagent', {
        name: spec.name,
        task: 'Wait for both workers',
      })) as { runId: number };
      runs.push(run.runId);
    }
    const markers = ids.map((id) => path.join(project, `home-of-${id}`));
    await until(() => markers.every((file) => existsSync(file)));
    const pids = markers.map((file) => Number(readFileSync(file, 'utf8')));
    expect(new Set(pids).size).toBe(2);
    expect(pids.every(alive)).toBe(true);
    writeFileSync(path.join(project, 'release'), '');
    const results = await Promise.all(runs.map((id) => ended(s, id)));
    for (const [index, result] of results.entries()) {
      const login = result.attempts[0]!.target.accountId;
      if (!pooled) expect(login).toBe(ids[index]);
      expect(result).toMatchObject({ status: 'completed', answer: `home-of-${login}` });
    }
  });

  it('runs by name and keeps each project to its own runs', async () => {
    const s = service();
    const other = insertProject(db, 'Other', root);
    define(s, ['ok'], { name: 'Mine', projectId });
    define(s, ['ok'], { name: 'Theirs', projectId: other });
    const me = { sessionId: 1, projectId };
    const them = { sessionId: 2, projectId: other };
    expect(SPECIALIST_TOOLS.map((t) => t.name)).toEqual([
      'list_subagents',
      'run_subagent',
      'check_subagent',
      'cancel_subagent',
    ]);
    const listed = (await callSpecialistTool(s, me, 'list_subagents', {})) as {
      subagents: { name: string; runsOn: string }[];
    };
    expect(listed.subagents).toEqual([
      { name: 'Mine', purpose: 'test', access: 'read', runsOn: 'codex ok' },
    ]);
    await expect(
      callSpecialistTool(s, me, 'run_subagent', { name: 'Theirs', task: 't' }),
    ).rejects.toThrow(/No subagent/);
    // A bot that may only read does not write through somebody else's hands.
    define(s, ['ok'], { name: 'Writer', projectId, access: 'edit' });
    await expect(
      callSpecialistTool(s, { ...me, readsOnly: true }, 'run_subagent', {
        name: 'Writer',
        task: 't',
      }),
    ).rejects.toThrow('may only read');
    const run = (await callSpecialistTool(s, me, 'run_subagent', {
      name: 'mine',
      task: 'hello',
      // From a bot that knew the tool before. Waiting would hold up the next one it wants to start.
      waitSeconds: 30,
    })) as { runId: number; status: string };
    expect(run.status).toMatch(/queued|running/);
    expect(
      await callSpecialistTool(s, me, 'check_subagent', { runId: run.runId, waitSeconds: 30 }),
    ).toMatchObject({ status: 'completed', answer: 'done: hello' });
    for (const tool of ['check_subagent', 'cancel_subagent'])
      await expect(callSpecialistTool(s, them, tool, { runId: run.runId })).rejects.toThrow(
        'Run not found',
      );
  });
});

describe('routes', () => {
  it('creates, validates, lists and deletes', async () => {
    const s = service();
    const app = new Hono();
    registerSpecialistRoutes(app, s);
    const send = (method: string, url: string, body?: unknown) =>
      app.request(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    const input = {
      projectId: null,
      name: 'Art',
      purpose: 'pictures',
      instructions: '',
      access: 'edit',
      timeoutMinutes: 10,
      rotation: 'in-order',
      switchAtPercent: null,
      targets: [{ providerId: 'codex', model: '', reasoningEffort: null, accountId: null }],
    };
    const made = await send('POST', '/specialists', input);
    expect(made.status).toBe(201);
    const view = (await made.json()) as { id: number; targets: SpecialistTarget[] };
    expect(view.targets[0]!.model).toBeNull();
    expect((await send('POST', '/specialists', { ...input, name: 'ART' })).status).toBe(409);
    expect((await send('POST', '/specialists', { ...input, name: 'a/b' })).status).toBe(400);
    expect((await send('POST', '/specialists', { ...input, targets: [] })).status).toBe(400);
    expect(((await (await send('GET', '/specialists')).json()) as unknown[]).length).toBe(1);
    expect((await send('GET', '/specialists/runs')).status).toBe(200);
    expect((await send('DELETE', `/specialists/${view.id}`)).status).toBe(204);
    expect((await send('DELETE', `/specialists/${view.id}`)).status).toBe(404);
  });
});
