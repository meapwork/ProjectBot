import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Channel } from './channel.js';
import { ClaudeProtocol } from './claude.js';
import { CodexProtocol } from './codex.js';
import { spawnStructured, structuredCommand, type StructuredProc } from './proc.js';

const dirs: string[] = [];
const procs: StructuredProc[] = [];
afterEach(async () => {
  for (const p of procs.splice(0)) if (p.pid && !p.channel.ended) process.kill(p.pid);
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true, maxRetries: 10 });
});

type Message = Record<string, unknown>;

function claude() {
  const out: Message[] = [];
  const seen: string[] = [];
  const channel = new Channel(undefined, undefined, (id) => seen.push(id));
  channel.attach(new ClaudeProtocol(channel, (m) => out.push(m as Message)));
  const uuid = () => out.findLast((m) => m.type === 'user')!.uuid as string;
  const say = (text: string, more: Message = {}) =>
    channel.receive({
      type: 'assistant',
      parent_tool_use_id: null,
      message: { content: [{ type: 'text', text }] },
      ...more,
    });
  return { out, channel, seen, uuid, say };
}

describe('Claude Code', () => {
  it('says that the conversation it was to go on with is gone', () => {
    const { channel } = claude();
    channel.send('7', 'Hello');
    // As Claude Code writes it before it exits.
    channel.receive({
      type: 'result',
      subtype: 'error_during_execution',
      is_error: true,
      errors: ['No conversation found with session ID: abc'],
      startup_failure_reason: 'resume_target_not_found',
    });
    expect(channel.lost).toBe(true);
    // It names no message, so the turn is over when the process is.
    channel.close();
    expect(channel.turn('7')!.error!.text).toBe('No conversation found with session ID: abc');
    const other = claude();
    other.channel.send('7', 'Hello');
    other.channel.receive({ type: 'result', is_error: true, result: 'Something else' });
    expect(other.channel.lost).toBe(false);
  });

  it('follows a message from sent to its answer, with the text as it is written', () => {
    const { channel, seen, uuid, say } = claude();
    channel.send('7', 'Hello');
    expect(channel.turn('7')).toMatchObject({ state: 'sent' });
    expect(channel.activity).toBe('running');
    channel.receive({ type: 'system', subtype: 'init', session_id: 'abc' });
    channel.receive({ type: 'user', uuid: uuid(), parent_tool_use_id: null });
    expect(channel.turn('7')).toMatchObject({ state: 'running' });
    const result = (is_error?: boolean) =>
      channel.receive({
        type: 'user',
        message: { content: [{ type: 'tool_result', is_error, content: 'private' }] },
      });
    result();
    expect(channel.open()?.activities.size).toBe(0);
    result(true);
    result(false);
    expect(channel.open()?.activities).toEqual(new Set(['tool failed', 'tool succeeded']));
    channel.receive({
      type: 'stream_event',
      parent_tool_use_id: null,
      event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hi' } },
    });
    expect(channel.live).toBe('Hi');
    say('Hi there');
    // A subagent's words are not the answer.
    say('inner', { parent_tool_use_id: 'x' });
    channel.receive({ type: 'result', user_message_uuids: [uuid()], is_error: false });
    expect(channel.turn('7')).toMatchObject({ state: 'done', answer: 'Hi there', error: null });
    expect(channel.activity).toBe('idle');
    expect(seen).toEqual(['abc']);
  });

  it('does not end our message with a turn the CLI began by itself', () => {
    const { channel } = claude();
    channel.receive({ type: 'system', subtype: 'init' });
    channel.send('7', 'Hello');
    channel.receive({ type: 'result', user_message_uuids: [] });
    expect(channel.turn('7')).toMatchObject({ state: 'sent' });
  });

  it('hears a turn the CLI began by itself, and what it left running', () => {
    const { channel, uuid, say } = claude();
    const tasks = (...list: string[]) =>
      channel.receive({
        type: 'system',
        subtype: 'background_tasks_changed',
        tasks: list.map((task_id) => ({ task_id })),
      });
    channel.send('7', 'Run it in the background');
    channel.receive({ type: 'system', subtype: 'init' });
    channel.receive({ type: 'user', uuid: uuid(), parent_tool_use_id: null });
    tasks('b1');
    say('Started');
    channel.receive({ type: 'result', user_message_uuids: [uuid()] });
    expect(channel.background).toBe(1);
    expect(channel.later()).toEqual([]);
    tasks();
    channel.receive({ type: 'system', subtype: 'init' });
    expect(channel.activity).toBe('running');
    say('Let me look');
    say('It printed 462');
    channel.receive({ type: 'result' });
    expect(channel.background).toBe(0);
    expect(channel.activity).toBe('idle');
    expect(channel.later()).toEqual([{ answer: 'It printed 462' }]);
    expect(channel.later()).toEqual([]);
    expect(channel.turn('7')).toMatchObject({ answer: 'Started' });
    // One of ours that it took into such a turn was answered there.
    channel.receive({ type: 'system', subtype: 'init' });
    channel.send('8', 'And?');
    say('Both done');
    channel.receive({ type: 'result', user_message_uuids: [uuid()] });
    expect(channel.turn('8')).toMatchObject({ state: 'done', answer: 'Both done' });
    expect(channel.later()).toEqual([]);
  });

  it('asks the owner before a tool, and passes the decision on', () => {
    const { channel, out } = claude();
    channel.send('7', 'Write it');
    const request = (id: string) =>
      channel.receive({
        type: 'control_request',
        request_id: id,
        request: { subtype: 'can_use_tool', tool_name: 'Write', input: { file_path: 'a.txt' } },
      });
    request('p1');
    expect(channel.activity).toBe('input');
    expect(channel.asks).toMatchObject([{ kind: 'approval', title: 'Write', detail: 'a.txt' }]);
    expect(channel.answer('p1', { allow: true })).toBe(true);
    expect(out.at(-1)).toMatchObject({
      response: { request_id: 'p1', response: { behavior: 'allow' } },
    });
    // Answered once: a second click does nothing.
    expect(channel.answer('p1', { allow: true })).toBe(false);
    request('p2');
    channel.answer('p2', { allow: false });
    expect(out.at(-1)).toMatchObject({ response: { response: { behavior: 'deny' } } });
  });

  it('shows what it wants to write or change', () => {
    const { channel } = claude();
    const wants = (tool_name: string, input: object) => {
      channel.receive({
        type: 'control_request',
        request_id: tool_name,
        request: { subtype: 'can_use_tool', tool_name, input },
      });
      return channel.asks.at(-1);
    };
    const file = path.join(os.tmpdir(), 'pb-nowhere', 'a.txt');
    expect(wants('Write', { file_path: file, content: 'a\nb' })).toMatchObject({
      title: 'Change files',
      detail: '',
      files: [{ path: file, kind: 'add', patch: '@@ -0,0 +1,2 @@\n+a\n+b' }],
    });
    const edit = { file_path: file, old_string: 'x', new_string: 'y', replace_all: true };
    expect(wants('Edit', edit)).toMatchObject({
      detail: 'Everywhere it occurs in the file.',
      files: [{ path: file, kind: 'change', patch: '@@ -1,1 +1,1 @@\n-x\n+y' }],
    });
  });

  it('puts a question to the owner with its options', () => {
    const { channel, out } = claude();
    channel.receive({
      type: 'control_request',
      request_id: 'q',
      request: {
        subtype: 'can_use_tool',
        tool_name: 'AskUserQuestion',
        input: {
          questions: [
            { question: 'Which?', options: [{ label: 'A', description: '' }], multiSelect: false },
          ],
        },
      },
    });
    expect(channel.asks[0]).toMatchObject({ kind: 'question', title: 'Which?' });
    channel.answer('q', { allow: true, answers: { 'Which?': 'A' } });
    expect(out.at(-1)).toMatchObject({
      response: { response: { updatedInput: { answers: { 'Which?': 'A' } } } },
    });
  });

  it('reports a limit with its reset time, and the plan usage', () => {
    const { channel, uuid, say } = claude();
    channel.send('7', 'Hello');
    channel.receive({
      type: 'rate_limit_event',
      rate_limit_info: {
        status: 'rejected',
        resetsAt: 1798182000,
        unifiedWindows: {
          five_hour: { utilization: 1, resetsAt: 1798182000 },
          seven_day: { utilization: 0.64, resetsAt: 1798351200 },
        },
      },
    });
    say('You have reached your limit', { error: 'rate_limit' });
    channel.receive({ type: 'result', user_message_uuids: [uuid()], is_error: true });
    expect(channel.limited).toEqual({ resetsAt: '2026-12-25T07:00:00.000Z' });
    expect(channel.limits!.windows.map((w) => [w.label, w.usedPercent])).toEqual([
      ['5-hour', 100],
      ['Weekly', 64],
    ]);
    expect(channel.turn('7')).toMatchObject({ state: 'done', error: { kind: 'rate_limit' } });
  });

  it('stops a turn, refusing what it was asking', () => {
    const { channel, out, uuid } = claude();
    channel.send('7', 'Long work');
    channel.receive({
      type: 'control_request',
      request_id: 'p',
      request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'x' } },
    });
    channel.interrupt();
    expect(out.at(-1)).toMatchObject({ request: { subtype: 'interrupt' } });
    channel.receive({ type: 'result', user_message_uuids: [uuid()], is_error: true });
    expect(channel.turn('7')).toMatchObject({ state: 'done', interrupted: true, error: null });
  });

  it('shows a Claude checklist only for the parent conversation', () => {
    const { channel, uuid } = claude();
    channel.send('7', 'Check');
    channel.receive({ type: 'user', uuid: uuid(), parent_tool_use_id: null });
    const todos = (content: string, parent_tool_use_id: string | null) =>
      channel.receive({
        type: 'assistant',
        parent_tool_use_id,
        message: {
          content: [
            {
              type: 'tool_use',
              id: 'todo1',
              name: 'TodoWrite',
              input: { todos: [{ content, status: 'in_progress' }] },
            },
          ],
        },
      });
    todos('Review changes', null);
    todos('Other work', 'nested');
    expect(channel.progress?.tasks).toEqual([{ text: 'Review changes', state: 'active' }]);
    expect(channel.progress?.count).toBe(1);
  });

  it('streams and saves Claude thinking blocks without duplicating them', () => {
    const { channel, uuid } = claude();
    channel.send('7', 'Plan it');
    channel.receive({ type: 'user', uuid: uuid(), parent_tool_use_id: null });
    channel.receive({
      type: 'stream_event',
      parent_tool_use_id: null,
      event: { type: 'content_block_start', content_block: { type: 'thinking', thinking: '' } },
    });
    channel.receive({
      type: 'stream_event',
      parent_tool_use_id: null,
      event: {
        type: 'content_block_delta',
        delta: { type: 'thinking_delta', thinking: 'Checking layout.' },
      },
    });
    expect(channel.progress?.recent).toEqual([
      {
        id: 'claude-thought-1',
        kind: 'thinking',
        action: 'Thinking',
        detail: 'Checking layout.',
        status: 'started',
      },
    ]);
    channel.receive({
      type: 'stream_event',
      parent_tool_use_id: null,
      event: { type: 'content_block_stop' },
    });
    channel.receive({
      type: 'assistant',
      parent_tool_use_id: null,
      message: {
        content: [
          { type: 'thinking', thinking: 'Checking layout.' },
          { type: 'text', text: 'Done.' },
        ],
      },
    });
    expect(channel.open()?.steps).toEqual([
      {
        id: 'claude-thought-1',
        kind: 'thinking',
        label: 'Checking layout.',
        failed: false,
        error: null,
      },
    ]);
    channel.receive({ type: 'result', user_message_uuids: [uuid()], is_error: false });
    expect(channel.turn('7')).toMatchObject({ state: 'done', answer: 'Done.' });
  });

  it('bypasses tool approvals in full access mode while still asking user questions', () => {
    const out: Message[] = [];
    const channel = new Channel();
    channel.attach(new ClaudeProtocol(channel, (m) => out.push(m as Message), true));
    channel.send('7', 'Run');
    channel.receive({
      type: 'control_request',
      request_id: 'b1',
      request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'npm test' } },
    });
    expect(channel.asks).toEqual([]);
    expect(out.at(-1)).toMatchObject({
      response: { request_id: 'b1', response: { behavior: 'allow' } },
    });
    channel.receive({
      type: 'control_request',
      request_id: 'q1',
      request: {
        subtype: 'can_use_tool',
        tool_name: 'AskUserQuestion',
        input: { questions: [{ question: 'Proceed?', options: [], multiSelect: false }] },
      },
    });
    expect(channel.asks).toHaveLength(1);
    expect(channel.asks[0]!.kind).toBe('question');
  });

  it('counts a compaction', () => {
    const { channel } = claude();
    channel.compact();
    expect(channel.activity).toBe('running');
    channel.receive({ type: 'system', subtype: 'init' });
    channel.receive({ type: 'system', subtype: 'compact_boundary' });
    channel.receive({ type: 'result', user_message_uuids: ['other'] });
    expect([channel.compactions, channel.activity]).toEqual([1, 'idle']);
  });
});

function codex(resume: string | null = null, sandbox = 'read-only') {
  const out: Message[] = [];
  const seen: string[] = [];
  const channel = new Channel(undefined, undefined, (id) => seen.push(id));
  channel.attach(
    new CodexProtocol(channel, (m) => out.push(m as Message), {
      cwd: '/x',
      resume,
      model: 'gpt-x',
      effort: 'low',
      sandbox,
      approval: null,
    }),
  );
  const reply = (method: string, result: object | null, error = '') => {
    const id = out.findLast((m) => m.method === method)!.id;
    channel.receive(result ? { id, result } : { id, error: { message: error } });
  };
  return { out, seen, channel, reply };
}

it('keeps Codex plan and credit changes on the live connection without keeping the raw account', () => {
  const { channel } = codex();
  channel.receive({ method: 'account/updated', params: { planType: 'free' } });
  const update = (credits: unknown) =>
    channel.receive({
      method: 'account/rateLimits/updated',
      params: {
        rateLimits: {
          primary: { usedPercent: 99, windowDurationMins: null, resetsAt: 1900000000 },
          credits,
        },
      },
    });
  update({ hasCredits: true, balance: 'sensitive' });
  expect(channel.limits).toMatchObject({
    accountPlan: 'Free',
    creditsAvailable: true,
    windows: [{ usedPercent: 99, windowMinutes: 0 }],
  });
  expect(JSON.stringify(channel.limits)).not.toContain('sensitive');
  channel.receive({ method: 'account/updated', params: { planType: 'plus' } });
  expect(channel.limits?.accountPlan).toBe('Plus');
  update({ hasCredits: false });
  expect(channel.limits).toMatchObject({ accountPlan: 'Plus', creditsAvailable: false });
  update({ hasCredits: 'false' });
  expect(channel.limits?.creditsAvailable).toBeUndefined();
});

describe('the steps of a turn', () => {
  it('says what Claude Code used and how it went wrong, never what it wrote or sent', () => {
    const { channel, uuid } = claude();
    channel.send('7', 'Go');
    channel.receive({ type: 'user', uuid: uuid(), parent_tool_use_id: null });
    const use = (id: string, name: string, input: object, parent: string | null = null) =>
      channel.receive({
        type: 'assistant',
        parent_tool_use_id: parent,
        message: { content: [{ type: 'tool_use', id, name, input }] },
      });
    const end = (tool_use_id: string, is_error: boolean, content: unknown) =>
      channel.receive({
        type: 'user',
        message: { content: [{ type: 'tool_result', tool_use_id, is_error, content }] },
      });
    use('a', 'Bash', { command: 'npm test', description: 'Test' });
    use('b', 'Write', { file_path: 'a.txt', content: 'private' });
    use('c', 'mcp__shelf__look_up', { mug: 'private' });
    use('d', 'Bash', { command: 'of a subagent' }, 'x');
    end('b', false, 'private');
    end('a', true, 'Exit code 1');
    end('c', true, [{ type: 'text', text: 'No such mug' }]);
    expect(channel.open()?.steps).toEqual([
      { id: 'a', label: 'npm test', failed: true, error: 'Exit code 1' },
      { id: 'b', label: 'Write a.txt', failed: false, error: null },
      { id: 'c', label: 'shelf look_up', failed: true, error: 'No such mug' },
    ]);
  });

  it('puts a failure that is told first with its step, once', () => {
    const { channel } = claude();
    channel.send('7', 'Go');
    channel.toolOutcome('failed', 'a', 'Broken');
    channel.toolOutcome('failed', 'a');
    channel.used('npm test', true, '', { id: 'a' });
    expect(channel.open()?.steps).toEqual([
      { id: 'a', label: 'npm test', failed: true, error: 'Broken' },
    ]);
    // A long output keeps its end, and not from the middle of a word: that could be half a key.
    channel.toolOutcome('failed', 'a', `${'x'.repeat(30_000)} the end`);
    expect(channel.open()?.steps[0]!.error).toBe(' the end');
    // Of very many, those that failed stay.
    for (let n = 0; n < 400; n++) channel.used(`step ${n}`);
    expect(channel.open()?.steps).toHaveLength(300);
    expect(channel.open()?.steps[0]).toMatchObject({ label: 'npm test' });
    expect(channel.open()?.steps.at(-1)).toMatchObject({ label: 'step 399' });
  });
});

describe('Codex', () => {
  it('tells of a command that ended after its turn, and of no other', () => {
    const { channel, reply } = codex();
    const say = (method: string, params: object) =>
      channel.receive({ method, params: { threadId: 't1', ...params } });
    const item = (id: string, more = {}) => ({
      item: { type: 'commandExecution', id, command: `run ${id}`, ...more },
    });
    channel.send('7', 'Start it');
    reply('initialize', {});
    reply('thread/start', { thread: { id: 't1' } });
    say('turn/started', { turn: { id: 'u1' } });
    say('item/started', item('short'));
    say('item/started', item('long'));
    say('item/completed', item('short', { exitCode: 0 }));
    expect(channel.open()?.activities.has('tool succeeded')).toBe(true);
    say('item/completed', item('bad', { exitCode: 2, status: 'completed' }));
    expect(channel.open()?.activities.has('tool failed')).toBe(true);
    expect(channel.open()?.steps).toEqual([
      { id: 'short', label: 'run short', failed: false, error: null },
      { id: 'long', label: 'run long', failed: false, error: null },
      { id: 'bad', label: '', failed: true, error: 'Exit code 2' },
    ]);
    say('turn/completed', { turn: { id: 'u1', status: 'completed' } });
    expect(channel.background).toBe(1);
    expect(channel.later()).toEqual([]);
    say('item/completed', item('long', { exitCode: 3, aggregatedOutput: '462\r\n' }));
    expect(channel.background).toBe(0);
    const [{ ended } = {}] = channel.later();
    expect(ended).toBe('Command: run long\nExit code: 3\nThe end of its output:\n462');
  });

  it('opens a conversation, then sends what was waiting', () => {
    const { out, seen, channel, reply } = codex();
    channel.send('7', 'Hello');
    expect(out.map((m) => m.method)).toEqual(['initialize']);
    reply('initialize', {});
    reply('thread/start', { thread: { id: 't1' } });
    expect(out.at(-1)).toMatchObject({
      method: 'turn/start',
      params: { threadId: 't1', effort: 'low' },
    });
    expect(seen).toEqual(['t1']);
    reply('turn/start', { turn: { id: 'u1' } });
    channel.receive({ method: 'turn/started', params: { threadId: 't1', turn: { id: 'u1' } } });
    expect(channel.turn('7')).toMatchObject({ state: 'running' });
    channel.receive({
      method: 'item/completed',
      params: { threadId: 't1', item: { type: 'agentMessage', text: 'Hi' } },
    });
    channel.receive({
      method: 'turn/completed',
      params: { threadId: 't1', turn: { id: 'u1', status: 'completed' } },
    });
    expect(channel.turn('7')).toMatchObject({ state: 'done', answer: 'Hi' });
  });

  it('goes on with a saved conversation', () => {
    const { out, reply } = codex('t9');
    reply('initialize', {});
    expect(out.at(-1)).toMatchObject({ method: 'thread/resume', params: { threadId: 't9' } });
  });

  it('fails what waits, in its own words, when the conversation does not open', () => {
    const { channel, reply } = codex('gone');
    channel.send('7', 'Hello');
    reply('initialize', {});
    reply('thread/resume', null, 'no rollout found');
    expect(channel.turn('7')).toMatchObject({ state: 'done', error: { text: 'no rollout found' } });
    channel.send('8', 'Again');
    expect(channel.turn('8')).toMatchObject({ state: 'done', error: { text: 'no rollout found' } });
    expect(channel.lost).toBe(true);
    // One that was to be new is not lost: it never was.
    const fresh = codex();
    fresh.reply('initialize', {});
    fresh.reply('thread/start', null, 'config is broken');
    expect(fresh.channel.lost).toBe(false);
  });

  it('keeps a Codex interruption distinct from an empty reply', () => {
    const { channel, reply } = codex();
    channel.send('7', 'Hello');
    reply('initialize', {});
    reply('thread/start', { thread: { id: 't1' } });
    channel.receive({
      method: 'turn/completed',
      params: { threadId: 't1', turn: { status: 'interrupted' } },
    });
    expect(channel.turn('7')).toMatchObject({
      state: 'done',
      interrupted: true,
      stopRequested: false,
    });
  });

  it('reports a spent quota as a limit', () => {
    const { channel, reply } = codex();
    channel.send('7', 'Hello');
    reply('initialize', {});
    reply('thread/start', { thread: { id: 't1' } });
    channel.receive({
      method: 'turn/completed',
      params: {
        threadId: 't1',
        turn: {
          status: 'failed',
          error: { message: 'Limit reached', codexErrorInfo: 'usageLimitExceeded' },
        },
      },
    });
    expect(channel.turn('7')).toMatchObject({ error: { kind: 'rate_limit' } });
  });

  it('asks before a command and answers in its terms', () => {
    const { channel, out, reply } = codex();
    reply('initialize', {});
    reply('thread/start', { thread: { id: 't1' } });
    channel.receive({
      id: 41,
      method: 'item/commandExecution/requestApproval',
      params: { threadId: 't1', command: 'rm x', reason: 'Clean up' },
    });
    expect(channel.asks[0]).toMatchObject({ title: 'Run a command', detail: 'rm x\n\nClean up' });
    channel.answer(channel.asks[0]!.id, { allow: false });
    expect(out.at(-1)).toEqual({ id: 41, result: { decision: 'decline' } });
  });

  it('says which files it wants to change, also for a subagent', () => {
    const { channel, reply } = codex();
    reply('initialize', {});
    reply('thread/start', { thread: { id: 't1' } });
    const ask = (threadId: string, itemId: string, id: number) =>
      channel.receive({
        id,
        method: 'item/fileChange/requestApproval',
        params: { threadId, itemId, reason: 'To plant' },
      });
    channel.receive({
      method: 'item/started',
      params: {
        threadId: 'other',
        item: {
          id: 'c1',
          type: 'fileChange',
          status: 'inProgress',
          changes: [{ path: 'a.txt', kind: { type: 'add' }, diff: 'rose\n' }],
        },
      },
    });
    ask('other', 'c1', 42);
    expect(channel.asks[0]).toMatchObject({
      title: 'Change files',
      detail: 'To plant',
      files: [{ path: 'a.txt', kind: 'add', patch: '@@ -0,0 +1,1 @@\n+rose' }],
    });
    ask('t1', 'unknown', 43);
    expect(channel.asks[1]!.detail).toContain('did not say which files');
  });

  it('accepts plan replacements only for this Codex thread and turn and hides unavailable details', () => {
    const { channel, reply } = codex();
    channel.send('7', 'Check');
    reply('initialize', {});
    reply('thread/start', { thread: { id: 't1' } });
    const say = (method: string, params: object) =>
      channel.receive({ method, params: { threadId: 't1', turnId: 'u1', ...params } });
    say('turn/started', { turn: { id: 'u1' } });
    const plan = [
      { step: 'Run checks using fixture-secret', status: 'inProgress' },
      { step: 'Post results', status: 'pending' },
    ];
    channel.setSecrets(null);
    say('turn/plan/updated', { plan });
    expect(channel.progress).toBeUndefined();
    channel.setSecrets(['fixture-secret']);
    expect(channel.progress?.tasks).toEqual([
      { text: 'Run checks using [masked]', state: 'active' },
      { text: 'Post results', state: 'pending' },
    ]);
    expect(channel.open()?.acted).toBe(false);
    expect(channel.progress?.count).toBe(0);
    say('turn/plan/updated', { threadId: 'other', plan: [] });
    say('turn/plan/updated', { turnId: 'other', plan: [] });
    say('turn/plan/updated', { plan: [null, { step: 'bad status', status: 'other' }] });
    expect(channel.progress?.tasks).toHaveLength(2);
    say('turn/plan/updated', { plan: [{ step: 'Finish', status: 'completed' }] });
    expect(channel.progress?.tasks).toEqual([{ text: 'Finish', state: 'done' }]);
    say('turn/plan/updated', { plan: [] });
    expect(channel.progress).toBeUndefined();
    say('turn/plan/updated', { plan });
    say('turn/completed', { turn: { id: 'u1', status: 'completed' } });
    expect(channel.progress).toBeUndefined();
    channel.send('8', 'Next');
    say('turn/started', { turn: { id: 'u2' } });
    say('turn/plan/updated', { plan });
    expect(channel.progress).toBeUndefined();
  });

  it('ignores raw Codex items and deltas when there is no public summary', () => {
    const { channel, reply } = codex();
    channel.send('7', 'Check');
    reply('initialize', {});
    reply('thread/start', { thread: { id: 't1' } });
    channel.receive({ method: 'turn/started', params: { threadId: 't1', turn: { id: 'u1' } } });
    const item = { type: 'reasoning', id: 'r1', summary: [], content: ['ignored'] };
    channel.receive({ method: 'item/started', params: { threadId: 't1', item } });
    channel.receive({
      method: 'item/reasoning/textDelta',
      params: { threadId: 't1', itemId: 'r1', delta: 'ignored' },
    });
    expect(channel.progress?.recent[0]?.detail).toBeUndefined();
    channel.receive({ method: 'item/completed', params: { threadId: 't1', item } });
    expect(channel.open()?.steps).toEqual([]);
  });

  it('streams and saves Codex reasoning summaries without mixing raw reasoning', () => {
    const { channel, reply } = codex();
    channel.send('7', 'Check');
    reply('initialize', {});
    reply('thread/start', { thread: { id: 't1' } });
    channel.receive({ method: 'turn/started', params: { threadId: 't1', turn: { id: 'u1' } } });
    channel.receive({
      method: 'item/started',
      params: { threadId: 't1', item: { id: 'r1', type: 'reasoning', summary: [], content: [] } },
    });
    channel.receive({
      method: 'item/reasoning/summaryTextDelta',
      params: { threadId: 't1', turnId: 'u1', itemId: 'r1', summaryIndex: 0, delta: 'Step one.' },
    });
    channel.receive({
      method: 'item/reasoning/summaryPartAdded',
      params: { threadId: 't1', turnId: 'u1', itemId: 'r1', summaryIndex: 1 },
    });
    channel.receive({
      method: 'item/reasoning/summaryTextDelta',
      params: { threadId: 't1', turnId: 'u1', itemId: 'r1', summaryIndex: 1, delta: 'Step two.' },
    });
    expect(channel.progress?.recent[0]).toMatchObject({
      id: 'r1',
      kind: 'thinking',
      detail: 'Step one.\n\nStep two.',
      status: 'started',
    });
    channel.receive({
      method: 'item/completed',
      params: {
        threadId: 't1',
        item: { id: 'r1', type: 'reasoning', summary: ['Step one.', 'Step two.'] },
      },
    });
    expect(channel.progress?.recent[0]!.status).toBe('completed');
    expect(channel.open()?.steps).toEqual([
      { id: 'r1', kind: 'thinking', label: 'Step one.\n\nStep two.', failed: false, error: null },
    ]);
  });

  it('auto-accepts Codex approvals under full access while still asking user input questions', () => {
    const out: Message[] = [];
    const channel = new Channel();
    channel.attach(
      new CodexProtocol(channel, (m) => out.push(m as Message), {
        cwd: '/x',
        resume: null,
        model: 'gpt-x',
        effort: 'low',
        sandbox: 'danger-full-access',
        approval: 'never',
      }),
    );
    const reply = (method: string, result: object) => {
      const id = out.findLast((m) => m.method === method)!.id;
      channel.receive({ id, result });
    };
    reply('initialize', {});
    reply('thread/start', { thread: { id: 't1' } });
    channel.receive({
      id: 91,
      method: 'item/commandExecution/requestApproval',
      params: { threadId: 't1', command: 'npm test' },
    });
    expect(channel.asks).toEqual([]);
    expect(out.at(-1)).toEqual({ id: 91, result: { decision: 'accept' } });
    channel.receive({
      id: 92,
      method: 'item/tool/requestUserInput',
      params: {
        threadId: 't1',
        questions: [{ id: 'q1', question: 'Which option?', options: [] }],
      },
    });
    expect(channel.asks).toHaveLength(1);
    expect(channel.asks[0]!.kind).toBe('question');
  });

  it('refuses a request it does not know instead of leaving Codex waiting', () => {
    const { channel, out } = codex();
    channel.receive({ id: 5, method: 'item/tool/call', params: {} });
    expect(out.at(-1)).toMatchObject({ id: 5, error: { code: -32601 } });
  });
});

it('keeps the settings of a terminal launch', () => {
  expect(structuredCommand('claude', ['claude', '--model', 'haiku']).argv.slice(-2)).toEqual([
    '--model',
    'haiku',
  ]);
  // Claude Code waits for every hook, and the connection says the same.
  const settings = (value: object) =>
    structuredCommand('claude', ['claude', '--settings', JSON.stringify(value), '--model', 'haiku'])
      .argv;
  expect(settings({ hooks: { Stop: [] }, statusLine: {} })).toEqual(
    structuredCommand('claude', ['claude', '--model', 'haiku']).argv,
  );
  expect(settings({ hooks: {}, permissions: {} })).toContain('{"permissions":{}}');
  const { argv, codex: thread } = structuredCommand('codex', [
    'codex',
    '-c',
    'model_reasoning_effort="high"',
    'resume',
    '--no-alt-screen',
    't1',
    '--model',
    'gpt-x',
    '--sandbox',
    'workspace-write',
  ]);
  expect(argv).toEqual(['codex', '-c', 'model_reasoning_effort="high"', 'app-server']);
  expect(thread).toEqual({
    resume: 't1',
    model: 'gpt-x',
    effort: 'high',
    sandbox: 'workspace-write',
    approval: null,
  });
});

/** Answers each message, and leaves in the middle of one that says so. */
const FAKE = `
const rl = require('node:readline').createInterface({ input: process.stdin });
const say = (m) => console.log(JSON.stringify(m));
rl.on('line', (l) => {
  const m = JSON.parse(l);
  if (m.type !== 'user') return;
  const text = m.message.content[0].text;
  say({ type: 'user', uuid: m.uuid, parent_tool_use_id: null });
  if (text === 'die') { console.error('out of memory'); process.exitCode = 3; rl.close(); process.stdin.destroy(); return; }
  say({ type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'text', text: 'got ' + text }] } });
  say({ type: 'result', user_message_uuids: [m.uuid], is_error: false });
});`;

function run() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'pb-structured-'));
  dirs.push(dir);
  const file = path.join(dir, 'cli.cjs');
  writeFileSync(file, FAKE);
  const proc = spawnStructured(
    'claude',
    [process.execPath, file],
    { cwd: os.tmpdir(), env: process.env as Record<string, string> },
    null,
    { changed: () => undefined, conversation: () => undefined },
  );
  procs.push(proc);
  return proc;
}

describe('a real process', () => {
  it('answers, takes typed text as a message, and logs readable lines', async () => {
    const proc = run();
    let log = '';
    proc.onData((text) => (log += text));
    proc.channel.send('1', 'ünï');
    await vi.waitFor(() => expect(proc.channel.turn('1')?.answer).toBe('got ünï'), 10_000);
    proc.write('\x1b[200~typed\x1b[201~\r');
    await vi.waitFor(() => expect(log).toContain('got typed'), 10_000);
    expect(proc.write('/rename Atlas\r')).toBe(true);
    expect(log).not.toContain('/rename');
  });

  it('says why when it dies in the middle of a turn', async () => {
    const proc = run();
    proc.channel.send('1', 'die');
    await vi.waitFor(() => expect(proc.channel.ended).toBe(true), 10_000);
    expect(proc.channel.turn('1')).toMatchObject({
      state: 'running',
      error: { text: 'out of memory' },
    });
    expect(() => proc.channel.send('2', 'x')).toThrow('closed');
  });
});

it('keeps Claude tool, subagent and sandbox requests outside a turn command approval', () => {
  const { channel, out } = claude();
  const ask = (id: string, tool_name = 'Bash', extra: Message = {}, parent: string | null = null) =>
    channel.receive({
      type: 'control_request',
      request_id: id,
      parent_tool_use_id: parent,
      request: { subtype: 'can_use_tool', tool_name, input: { command: 'npm test', ...extra } },
    });
  channel.send('7', 'Test', [], [], () => true);
  ask('a');
  expect(channel.approveCommands(channel.asks[0]!.commandChoice!, true)).toBe(true);
  ask('b', 'PowerShell');
  expect(out.at(-1)).toMatchObject({
    response: { request_id: 'b', response: { behavior: 'allow' } },
  });
  ask('c', 'Bash', {}, 'parent');
  ask('d', 'mcp__other__Bash');
  ask('e', 'Bash', { dangerouslyDisableSandbox: true });
  ask('f', 'AskUserQuestion');
  expect(channel.asks.map((a) => a.id)).toEqual(['c', 'd', 'e', 'f']);
  expect(channel.asks.every((a) => !a.commandChoice)).toBe(true);
  channel.answer('e', { allow: false });
  expect(channel.commandApproval).toBeUndefined();
});

it('keeps read-only Codex commands separate', () => {
  const { channel, reply } = codex();
  reply('initialize', {});
  reply('thread/start', { thread: { id: 't1' } });
  channel.send(
    '7',
    'Test',
    [],
    [],
    () => true,
    () => true,
  );
  channel.receive({ method: 'turn/started', params: { threadId: 't1', turn: { id: 'turn1' } } });
  channel.receive({
    id: 1,
    method: 'item/commandExecution/requestApproval',
    params: { threadId: 't1', turnId: 'turn1', command: 'npm test' },
  });
  expect(channel.asks).toHaveLength(1);
  expect(channel.asks[0]?.commandChoice).toBeUndefined();
});

it('limits a Codex command approval to the active thread and turn', () => {
  const { channel, out, reply } = codex(null, 'workspace-write');
  reply('initialize', {});
  reply('thread/start', { thread: { id: 't1' } });
  channel.send('7', 'Test', [], [], () => true);
  channel.receive({ method: 'turn/started', params: { threadId: 't1', turn: { id: 'turn1' } } });
  const ask = (id: number, extra: Message = {}, method = 'item/commandExecution/requestApproval') =>
    channel.receive({
      id,
      method,
      params: { threadId: 't1', turnId: 'turn1', command: 'npm test', ...extra },
    });
  ask(5);
  const token = channel.asks[0]!.commandChoice!;
  expect(channel.approveCommands(token, true)).toBe(true);
  ask(6);
  expect(out.at(-1)).toEqual({ id: 6, result: { decision: 'accept' } });
  ask(7, { threadId: 'sub' });
  ask(8, { turnId: 'turn2' });
  ask(9, { networkApprovalContext: { host: 'example.org' } });
  ask(10, { additionalPermissions: { network: { enabled: true } } });
  ask(11, {}, 'item/permissions/requestApproval');
  expect(channel.asks.map((a) => a.id)).toEqual([
    'codex-7',
    'codex-8',
    'codex-9',
    'codex-10',
    'codex-11',
  ]);
  channel.close();
  expect(channel.commandApproval).toBeUndefined();
});

it('releases waiting Claude file-edit approvals when switched to full access while keeping questions', () => {
  const { channel, out } = claude();
  channel.send('1', 'Edit');
  channel.receive({
    type: 'control_request',
    request_id: 'edit-1',
    request: {
      subtype: 'can_use_tool',
      tool_name: 'Edit',
      input: { file_path: 'a.ts', old_string: 'a', new_string: 'b' },
    },
  });
  channel.receive({
    type: 'control_request',
    request_id: 'q-1',
    request: {
      subtype: 'can_use_tool',
      tool_name: 'AskUserQuestion',
      input: { questions: [{ question: 'Which?', options: [{ label: 'A' }] }] },
    },
  });
  expect(channel.asks.map((a) => a.id)).toEqual(['edit-1', 'q-1']);
  channel.refreshPermissions('full');
  expect(out.at(-1)).toMatchObject({
    response: { request_id: 'edit-1', response: { behavior: 'allow' } },
  });
  expect(channel.asks.map((a) => a.id)).toEqual(['q-1']);
});

it('releases waiting Codex file-edit approvals when switched to full access while keeping questions', () => {
  const { channel, out, reply } = codex(null, 'workspace-write');
  reply('initialize', {});
  reply('thread/start', { thread: { id: 't1' } });
  channel.send('1', 'Edit');
  channel.receive({
    id: 21,
    method: 'item/fileChange/requestApproval',
    params: { threadId: 't1', turnId: 'turn1', itemId: 'fc-1' },
  });
  channel.receive({
    id: 22,
    method: 'item/tool/requestUserInput',
    params: {
      threadId: 't1',
      turnId: 'turn1',
      questions: [{ id: 'q', question: 'Pick?', options: [{ label: 'A' }] }],
    },
  });
  expect(channel.asks.map((a) => a.id)).toEqual(['codex-21', 'codex-22']);
  channel.refreshPermissions('full');
  expect(out.at(-1)).toEqual({ id: 21, result: { decision: 'accept' } });
  expect(channel.asks.map((a) => a.id)).toEqual(['codex-22']);
});

it('steers an active Claude turn mid-flight and finishes when result names the steered wire', async () => {
  const { channel, out } = claude();
  channel.send('1', 'Start work');
  const firstWire = out.at(-1)!.uuid as string;
  channel.receive({ type: 'user', uuid: firstWire, isReplay: true });
  expect(channel.canSteer).toBe(true);
  const accepted = await channel.steer('Also make it blue');
  expect(accepted).toBe(true);
  const steeredWire = out.at(-1)!.uuid as string;
  expect(out.at(-1)).toMatchObject({
    type: 'user',
    message: { role: 'user', content: [{ type: 'text', text: 'Also make it blue' }] },
  });
  channel.receive({
    type: 'assistant',
    message: { content: [{ type: 'text', text: 'Done in blue.' }] },
  });
  channel.receive({ type: 'result', user_message_uuids: [steeredWire] });
  expect(channel.turn('1')).toMatchObject({ state: 'done', answer: 'Done in blue.' });
});

it('steers an active Codex turn with turn/steer and returns false if the turn already ended', async () => {
  const { channel, out, reply } = codex();
  reply('initialize', {});
  reply('thread/start', { thread: { id: 't1' } });
  channel.send('1', 'Start work');
  reply('turn/start', {});
  channel.receive({ method: 'turn/started', params: { threadId: 't1', turn: { id: 'turn-1' } } });
  const steerReq = channel.steer('Also check mobile');
  const call = out.at(-1)!;
  expect(call).toMatchObject({
    method: 'turn/steer',
    params: {
      threadId: 't1',
      expectedTurnId: 'turn-1',
      input: [{ type: 'text', text: 'Also check mobile' }],
    },
  });
  channel.receive({ id: call.id, result: { turnId: 'turn-1' } });
  expect(await steerReq).toBe(true);

  const rejectedReq = channel.steer('Too late');
  const call2 = out.at(-1)!;
  channel.receive({ id: call2.id, error: { message: 'turn ended' } });
  expect(await rejectedReq).toBe(false);
});
