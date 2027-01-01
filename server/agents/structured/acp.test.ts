import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import type { PermissionLevel } from '../../../shared/types.js';
import { AcpProtocol, type AcpSettings } from './acp.js';
import { askForServers, withOpenCodeRules } from '../permissions.js';
import { buildInteractiveArgv, getProvider } from '../providers.js';
import { decide, placed } from './acpPolicy.js';
import { Channel } from './channel.js';
import { streamError, structuredCommand } from './proc.js';

type Message = Record<string, unknown>;
const tmp = mkdtempSync(path.join(os.tmpdir(), 'pb-acp-'));
const cwd = path.join(tmp, 'garden');
mkdirSync(cwd);
mkdirSync(path.join(tmp, 'other'));
symlinkSync(path.join(tmp, 'other'), path.join(cwd, 'link'), 'junction');
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

// As recorded from Grok 1.0.116 and Antigravity's acp server 1.6.4.
const grokShell = {
  toolCallId: 'c1',
  kind: 'execute',
  title: 'Execute `rm victim.txt`',
  rawInput: { variant: 'Bash', command: 'rm victim.txt' },
};
const agyShell = {
  toolCallId: 'c1',
  name: 'run_command',
  kind: 'execute',
  title: 'rm victim.txt',
  rawInput: { CommandLine: 'rm victim.txt' },
};
const edit = (...files: string[]) => ({
  toolCallId: 'c2',
  name: 'write_file',
  kind: 'edit',
  title: 'File',
  locations: files.map((f) => ({ path: f })),
  rawInput: {},
});
const grokTool = (name: string) => ({
  toolCallId: 'c3',
  kind: 'other',
  title: name,
  rawInput: { variant: 'UseTool', tool_name: name, tool_input: {} },
});
const agyTool = (server: string, tool: string) => ({
  toolCallId: 'c3',
  name: 'call_mcp_tool',
  kind: 'execute',
  title: `MCP Tool ${tool}`,
  rawInput: { Arguments: {}, ServerName: server, ToolName: tool },
});
const GROK_OPTIONS = [
  { optionId: 'allow-edits-session', kind: 'allow_always' },
  { optionId: 'allow-once', kind: 'allow_once' },
  { optionId: 'reject-once', kind: 'reject_once' },
];

describe('what a bot may do', () => {
  const rules = (level: PermissionLevel) => ({
    level,
    cwd,
    ownTools: new Set(['send_message']),
  });
  const says = (level: PermissionLevel, call: Message) => decide(call, rules(level));

  it('lets the messages between bots through at every level, by their fields and not their title', () => {
    for (const level of ['read', 'edit', 'auto', 'cli', 'full'] as const) {
      expect(says(level, grokTool('projectbot__send_message'))).toBe('allow');
      expect(says(level, agyTool('projectbot', 'send_message'))).toBe('allow');
    }
    expect(says('read', { ...grokShell, title: 'projectbot__send_message' })).toBe('reject');
    expect(says('read', agyTool('other', 'send_message'))).toBe('reject');
    // This app's tools that change something still ask.
    expect(says('edit', grokTool('projectbot__update_status'))).toBe('ask');
  });

  it('only reads: no command, no change, no other tool, without a question', () => {
    for (const call of [
      grokShell,
      agyShell,
      edit(path.join(cwd, 'a.txt')),
      agyTool('notes', 'x'),
      {},
    ])
      expect(says('read', call)).toBe('reject');
    expect(says('read', { kind: 'read', title: 'File' })).toBe('ask');
    expect(says('read', { kind: 'fetch', title: 'Page' })).toBe('ask');
  });

  it('tells the owner which files are not ordinary files of the project', () => {
    const place = (file: string) => {
      const [f] = placed(cwd, [{ path: file, kind: 'add', patch: null }]);
      return [f!.path, f!.place];
    };
    expect(place(path.join(cwd, 'sub', 'a.txt'))).toEqual(['sub/a.txt', undefined]);
    expect(place('a.txt')).toEqual(['a.txt', undefined]);
    expect(place(path.join(tmp, 'a.txt'))).toEqual([
      path.join(tmp, 'a.txt').replaceAll('\\', '/'),
      'outside',
    ]);
    // Through a link it only looks as if it were inside.
    expect(place(path.join(cwd, 'link', 'a.txt'))[1]).toBe('outside');
    expect(place(path.join(cwd, '.git', 'hooks', 'pre-commit'))[1]).toBe('guarded');
  });

  it('changes files of the project, and asks for everything else', () => {
    for (const level of ['edit', 'auto'] as const) {
      expect(says(level, edit(path.join(cwd, 'a.txt')))).toBe('allow');
      expect(says(level, edit(path.join(cwd, 'new', 'deep', 'a.txt')))).toBe('allow');
      for (const files of [
        [],
        [path.join(tmp, 'other', 'a.txt')],
        [path.join(cwd, 'a.txt'), path.join(tmp, 'a.txt')],
        [path.join(cwd, '..', 'a.txt')],
        [path.join(cwd, 'link', 'a.txt')],
        [path.join(cwd, '.git', 'hooks', 'pre-commit')],
        [path.join(cwd, 'opencode.json')],
        [path.join(cwd, 'opencode.json.')],
        [path.join(cwd, 'opencode.json::$DATA')],
        [path.join(cwd, 'sub', '.claude', 'settings.json')],
        ['a.txt'],
        ['/S:/garden/a.txt'],
        [''],
      ])
        expect(says(level, edit(...files))).toBe('ask');
      const grokWrite = (file: string) => ({
        kind: 'edit',
        title: 'Write',
        rawInput: { variant: 'Write', file_path: file, content: 'hi' },
      });
      expect(says(level, grokWrite(path.join(cwd, 'a.txt')))).toBe('allow');
      expect(says(level, grokWrite(path.join(tmp, 'a.txt')))).toBe('ask');
      // Two fields that disagree.
      const both = {
        ...grokWrite(path.join(tmp, 'a.txt')),
        locations: [{ path: path.join(cwd, 'a.txt') }],
      };
      expect(says(level, both)).toBe('ask');
      expect(says(level, grokShell)).toBe('ask');
      expect(says(level, agyShell)).toBe('ask');
    }
  });
});

function connect(more: Partial<AcpSettings> = {}) {
  const out: Message[] = [];
  const conversations: string[] = [];
  const channel = new Channel(undefined, undefined, (id) => conversations.push(id));
  const protocol = new AcpProtocol(channel, (m) => out.push(m as Message), {
    cwd,
    level: 'edit',
    ownTools: new Set(['send_message']),
    resume: null,
    model: null,
    effort: null,
    board: { url: 'http://127.0.0.1:1/api/board-mcp', token: 'made-up' },
    ...more,
  });
  channel.attach(protocol);
  const sent = (method: string) => out.filter((m) => m.method === method);
  const reply = (method: string, result: Message) =>
    channel.receive({ jsonrpc: '2.0', id: sent(method).at(-1)!.id, result });
  const fail = (method: string, error: Message) =>
    channel.receive({ jsonrpc: '2.0', id: sent(method).at(-1)!.id, error });
  const update = (u: Message, sessionId = 's1') =>
    channel.receive({ method: 'session/update', params: { sessionId, update: u } });
  const says = (text: string, messageId?: string) =>
    update({
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text },
      ...(messageId ? { messageId } : {}),
    });
  const open = (caps: Message = { resume: {} }) => {
    reply('initialize', { agentCapabilities: { sessionCapabilities: caps } });
    if (sent('session/new').length) reply('session/new', { sessionId: 's1' });
  };
  const asks = (id: unknown, toolCall: Message, options: Message[] = GROK_OPTIONS) =>
    channel.receive({ id, method: 'session/request_permission', params: { toolCall, options } });
  const answerTo = (id: unknown) => out.find((m) => m.id === id && 'result' in m)?.result;
  return {
    out,
    protocol,
    channel,
    conversations,
    sent,
    reply,
    fail,
    update,
    says,
    open,
    asks,
    answerTo,
  };
}
const chosen = (optionId: string) => ({ outcome: { outcome: 'selected', optionId } });

describe('follow-ups during a turn', () => {
  it.each([true, false])(
    'keeps the first Grok message before an interjection (message IDs %s)',
    async (ids) => {
      const c = connect({ providerId: 'grok' });
      c.open();
      c.channel.send('7', 'Start', [], [], undefined, undefined, 7);
      c.says('Working', ids ? 'a' : undefined);
      c.says(' on the first', ids ? 'a' : undefined);
      const receipt = c.channel.steer('Next', [], [], 8);
      c.reply('_x.ai/interject', { accepted: true });
      expect(await receipt).toBe(true);
      expect(c.channel.writingFor).toBe(7);
      c.says('Second', ids ? 'b' : undefined);
      expect(c.channel.writingFor).toBe(8);
      expect(c.channel.live).toBe('Second');
      c.reply('session/prompt', { stopReason: 'end_turn' });
      const turn = c.channel.turn('7')!;
      expect(c.channel.publicReplies(turn)).toMatchObject([
        { messageId: 7, text: 'Working on the first' },
        { messageId: 8, text: 'Second' },
      ]);
      expect(turn.answer).toBe('Second');
    },
  );

  function start(providerId: string, init: Message = {}) {
    const c = connect({ providerId });
    c.reply('initialize', init);
    c.reply('session/new', { sessionId: 's1' });
    c.channel.send('7', 'Start');
    expect(c.channel.canSteer).toBe(false);
    c.says('Working');
    return c;
  }

  it('interjects in the running Grok conversation and never answers an approval for the owner', async () => {
    const c = start('grok');
    c.asks(0, grokShell);
    expect(await c.channel.steer('Now?')).toBe(false);
    expect(c.sent('_x.ai/interject')).toHaveLength(0);
    c.channel.answer(c.channel.asks[0]!.id, { allow: true });
    const receipt = c.channel.steer('Also on phones');
    expect(c.sent('_x.ai/interject')[0]!.params).toMatchObject({
      sessionId: 's1',
      text: 'Also on phones',
      interjectionId: expect.any(String),
      content: [{ type: 'text', text: 'Also on phones' }],
    });
    expect(await c.channel.steer('Too soon')).toBe(false);
    c.reply('_x.ai/interject', {});
    expect(await receipt).toBe(true);
    const rejected = c.channel.steer('Late');
    c.fail('_x.ai/interject', { code: -32601, message: 'Unsupported' });
    expect(await rejected).toBe(false);
    c.reply('session/prompt', { stopReason: 'end_turn' });
    expect(c.channel.turn('7')?.state).toBe('done');
  });

  it.each([
    ['antigravity', { agentInfo: { version: '1.4.99' } }],
    ['antigravity', {}],
    ['opencode', {}],
    ['devin', {}],
    ['cline', { agentInfo: { version: '2.0.1' } }],
  ] as const)('waits for the next turn on unsupported %s versions', async (id, init) => {
    const c = start(id, init);
    expect(await c.channel.steer('Later')).toBe(false);
    expect(c.sent('session/prompt')).toHaveLength(1);
  });

  it.each([
    ['antigravity', { agentInfo: { version: '1.6.6' } }, 15],
    ['devin', { agentCapabilities: { _meta: { 'cognition.ai/midTurnPrompts': true } } }, 10],
  ] as const)('waits for every %s prompt and counts usage once', async (id, init, input) => {
    const c = start(id, init);
    const receipt = c.channel.steer('Look here');
    expect(c.sent('session/prompt')).toHaveLength(2);
    expect(c.sent('session/prompt')[1]!.params).toMatchObject({
      sessionId: 's1',
      prompt: [{ type: 'text', text: 'Look here' }],
    });
    c.reply('session/prompt', {
      stopReason: 'end_turn',
      usage: { inputTokens: 10, outputTokens: 1 },
    });
    expect(await receipt).toBe(true);
    expect(c.channel.turn('7')?.state).toBe('running');
    c.says(' and done');
    c.channel.receive({
      id: c.sent('session/prompt')[0]!.id,
      result: { stopReason: 'cancelled', usage: { inputTokens: 5, outputTokens: 1 } },
    });
    expect(c.channel.turn('7')).toMatchObject({
      state: 'done',
      answer: 'Working and done',
      interrupted: false,
    });
    expect(c.channel.spent()).toMatchObject([{ input }]);
  });

  it('keeps a rejected Antigravity follow-up separate from the first prompt', async () => {
    const c = start('antigravity', { agentInfo: { version: '1.5.0' } });
    const receipt = c.channel.steer('More');
    c.fail('session/prompt', { message: 'Busy', code: -32001 });
    expect(await receipt).toBe(false);
    c.channel.receive({ id: c.sent('session/prompt')[0]!.id, result: { stopReason: 'end_turn' } });
    expect(c.channel.turn('7')).toMatchObject({ state: 'done', answer: 'Working', error: null });
  });

  it('lets another message through before a long prompt finishes and respects Stop', async () => {
    vi.useFakeTimers();
    try {
      const c = start('antigravity', { agentInfo: { version: '1.6.6' } });
      const first = c.channel.steer('More');
      vi.advanceTimersByTime(3001);
      expect(await first).toBe(true);
      const next = c.channel.steer('And another');
      expect(c.sent('session/prompt')).toHaveLength(3);
      c.channel.interrupt();
      expect(await next).toBe('unknown');
      for (const req of c.sent('session/prompt'))
        c.channel.receive({ id: req.id, result: { stopReason: 'cancelled' } });
      expect(c.channel.turn('7')).toMatchObject({
        state: 'done',
        interrupted: true,
        stopRequested: true,
      });
      expect(await c.channel.steer('Late')).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('only resends an OpenCode injection after an explicit refusal', async () => {
    const c = start('opencode', { _meta: { steering: { supported: true } } });
    const first = c.channel.steer('One');
    c.reply('_session/steering', { outcome: 'promptRequired' });
    expect(await first).toBe(false);
    const second = c.channel.steer('Two');
    c.reply('_session/steering', { outcome: 'injected' });
    c.update({ sessionUpdate: 'usage_update', used: 5, size: 100 });
    expect(c.channel.canSteer).toBe(false);
    c.says(' and continuing');
    expect(await second).toBe(true);
    const race = c.channel.steer('Three');
    c.reply('_session/steering', { outcome: 'injected' });
    c.reply('session/prompt', { stopReason: 'end_turn' });
    expect(await race).toBe('unknown');
  });
});

describe('the connection', () => {
  // As OpenCode 1.19.6 wrote it for a free model.
  const logged = (error: string, small = false) =>
    `timestamp=2026-12-27T06:27:48.317Z level=ERROR run=8de55915 message="stream error" providerID=opencode modelID=m session.id=s1 small=${small} agent=build mode=primary error.error="${error}"`;

  it('reads what the provider said from the log of OpenCode', () => {
    expect(streamError(logged('AI_APICallError: Free \\"usage\\" limit reached.'))).toBe(
      'Free "usage" limit reached.',
    );
    expect(streamError(logged('AI_APICallError: No', true))).toBeNull();
    expect(
      streamError('timestamp=1 level=ERROR message="other" small=false error.error="x"'),
    ).toBeNull();
  });

  it('gives up a turn whose limit is used up instead of waiting with it, and takes the next one', () => {
    const c = connect();
    c.open();
    c.channel.send('7', 'Go');
    c.protocol.troubled('Free usage limit reached.');
    expect(c.sent('session/cancel')).toHaveLength(1);
    c.reply('session/prompt', { stopReason: 'end_turn' });
    expect(c.channel.turn('7')).toMatchObject({
      state: 'done',
      interrupted: false,
      error: { text: 'Free usage limit reached.' },
    });
    expect(c.channel.limited).toEqual({ resetsAt: null });
    c.channel.send('8', 'Again');
    expect(c.channel.limited).toBeNull();
    c.says('Here');
    c.reply('session/prompt', { stopReason: 'end_turn' });
    expect(c.channel.turn('8')).toMatchObject({ answer: 'Here', error: null });
  });

  it('lets it try again for a minute after any other error', () => {
    vi.useFakeTimers();
    try {
      const c = connect();
      c.open();
      c.channel.send('7', 'Go');
      c.protocol.troubled('Overloaded');
      vi.advanceTimersByTime(50_000);
      c.says('It works again');
      vi.advanceTimersByTime(50_000);
      expect(c.sent('session/cancel')).toEqual([]);
      c.protocol.troubled('Overloaded');
      vi.advanceTimersByTime(61_000);
      expect(c.sent('session/cancel')).toHaveLength(1);
      c.reply('session/prompt', { stopReason: 'cancelled' });
      expect(c.channel.turn('7')).toMatchObject({
        interrupted: false,
        error: { text: 'Overloaded' },
      });
      expect(c.channel.limited).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('bounds the ACP checklist and clears it on an empty replacement', () => {
    const c = connect();
    c.channel.send('7', 'Hello');
    c.open();
    c.update({
      sessionUpdate: 'plan',
      entries: Array.from({ length: 45 }, (_, i) => ({
        content: 'Task ' + i,
        status: i ? 'pending' : 'in_progress',
      })),
    });
    expect(c.channel.progress?.tasks).toHaveLength(40);
    expect(c.channel.progress?.tasks?.[0]).toEqual({ text: 'Task 0', state: 'active' });
    c.update({ sessionUpdate: 'plan', entries: [] });
    expect(c.channel.progress).toBeUndefined();
  });

  it('opens, sends what waited, and takes what it wrote after its last tool as the answer', () => {
    const c = connect();
    c.channel.send('7', 'Hello');
    expect(c.sent('session/prompt')).toEqual([]);
    c.open();
    expect(c.conversations).toEqual(['s1']);
    expect(c.out.every((m) => m.jsonrpc === '2.0')).toBe(true);
    expect(c.sent('session/new')[0]!.params).toMatchObject({
      mcpServers: [{ type: 'http', headers: [{ value: 'Bearer made-up' }] }],
    });
    expect(c.channel.turn('7')).toMatchObject({ state: 'running' });
    c.says('I will ');
    c.says('look.');
    expect(c.channel.live).toBe('I will look.');
    c.update({
      sessionUpdate: 'agent_thought_chunk',
      content: { type: 'text', text: 'Checking files first.' },
    });
    expect(c.channel.progress?.recent).toEqual([
      {
        id: 'acp-thought-1',
        kind: 'thinking',
        action: 'Thinking',
        detail: 'Checking files first.',
        status: 'started',
      },
    ]);
    c.update({ ...agyShell, sessionUpdate: 'tool_call' });
    expect(c.channel.update).toBe('I will look.');
    expect(c.channel.progress?.count).toBe(2);
    expect(c.channel.progress?.recent).toEqual([
      {
        id: 'acp-thought-1',
        kind: 'thinking',
        action: 'Thinking',
        detail: 'Checking files first.',
        status: 'completed',
      },
      {
        id: 'c1',
        kind: 'tool',
        action: 'Running a command',
        detail: 'rm victim.txt',
        status: 'started',
      },
    ]);
    c.update({ ...agyShell, sessionUpdate: 'tool_call_update', status: 'completed' });
    expect(c.channel.progress?.recent.at(-1)).toEqual({
      id: 'c1',
      kind: 'tool',
      action: 'Running a command',
      detail: 'rm victim.txt',
      status: 'completed',
    });
    c.says('Not mine', undefined);
    c.update({ sessionUpdate: 'usage_update', used: 500, size: 1000 });
    c.says(' at all', undefined);
    c.reply('session/prompt', { stopReason: 'end_turn' });
    expect(c.channel.turn('7')).toMatchObject({
      state: 'done',
      answer: 'Not mine at all',
      acted: true,
      error: null,
    });
    expect(c.channel.context).toEqual({ used: 500, window: 1000 });
    expect(c.channel.activity).toBe('idle');
  });

  it('goes on with a conversation without taking its old words for an answer', () => {
    const c = connect({ resume: 's1' });
    c.channel.send('8', 'And now?');
    c.reply('initialize', { agentCapabilities: { loadSession: true } });
    expect(c.sent('session/load')[0]!.params).toMatchObject({ sessionId: 's1' });
    c.says('an old answer');
    c.reply('session/load', {});
    c.says('a new one');
    c.says('from someone else', undefined);
    c.reply('session/prompt', { stopReason: 'end_turn' });
    expect(c.channel.turn('8')!.answer).toBe('a new onefrom someone else');
    const r = connect({ resume: 's1' });
    r.open();
    expect(r.sent('session/resume')).toHaveLength(1);
    expect(r.sent('session/load')).toEqual([]);
    expect(r.channel.lost).toBe(false);
    const gone = connect({ resume: 's1' });
    gone.reply('initialize', { agentCapabilities: { loadSession: true } });
    gone.fail('session/load', { code: -32602, message: 'Session not found' });
    expect(gone.channel.lost).toBe(true);
  });

  it('answers a request by its own id, 0 or text, and allows only once', () => {
    const c = connect();
    c.open();
    c.channel.send('7', 'Go');
    c.asks(0, edit(path.join(cwd, 'a.txt')));
    expect(c.answerTo(0)).toEqual(chosen('allow-once'));
    c.asks('1', grokShell);
    expect(c.channel.activity).toBe('input');
    const [ask] = c.channel.asks;
    expect(ask).toMatchObject({ title: 'Run a command', detail: 'rm victim.txt' });
    c.channel.answer(ask!.id, { allow: true });
    expect(c.answerTo('1')).toEqual(chosen('allow-once'));
  });

  it('says that OpenCode wants a file outside the project', () => {
    const c = connect();
    c.open();
    c.channel.send('7', 'Go');
    const file = path.join(tmp, 'outside.txt');
    c.asks('1', { kind: 'other', title: tmp, rawInput: { filepath: file, parentDir: tmp } });
    expect(c.channel.asks[0]).toMatchObject({ title: 'Reach outside the project' });
    expect(c.channel.asks[0]!.detail).toContain(file);
  });

  it('asks about a connected tool with what OpenCode called it with, which its question lacks', () => {
    const shelf = { name: 'shelf', command: 'node', args: [], env: [] };
    const c = connect({ tools: [shelf], toolNames: ['shelf'] });
    c.open();
    expect(c.out.find((m) => m.method === 'session/new')?.params).toMatchObject({
      mcpServers: expect.arrayContaining([shelf]),
    });
    c.channel.send('w1', 'Which mug?');
    const call = { toolCallId: 'c9', kind: 'other', title: 'shelf_look_up', rawInput: {} };
    c.update({ ...call, sessionUpdate: 'tool_call_update', rawInput: { mug: 'blue' } });
    for (const status of ['in_progress', 'failed'])
      c.update({ sessionUpdate: 'tool_call_update', toolCallId: 'c9', status });
    expect(c.channel.open()?.activities.has('tool failed')).toBe(true);
    const text = (words: string) => [{ type: 'content', content: { type: 'text', text: words } }];
    const more = { sessionUpdate: 'tool_call_update', status: 'failed' };
    c.update({ ...more, toolCallId: 'c11', content: text('No such file') });
    c.update({
      ...more,
      toolCallId: 'c12',
      kind: 'read',
      title: 'b.ts',
      rawOutput: { error: 'Gone' },
    });
    expect(c.channel.open()?.steps).toMatchObject([
      { id: 'c9', failed: true, error: null },
      { id: 'c11', failed: true, error: 'No such file' },
      { id: 'c12', label: 'b.ts', failed: true, error: 'Gone' },
    ]);
    // OpenCode, Grok and Antigravity: ended, with an exit code of its own place.
    const run = {
      sessionUpdate: 'tool_call',
      kind: 'execute',
      title: 'bash',
      rawInput: { cwd: '/' },
    };
    const ends = [
      { output: 'No module', metadata: { exit: 1 } },
      { exit_code: 2, output: 'No module' },
      { output: 'Command exited with code 1.\n\nNo module' },
      { output: 'Fine', metadata: { exit: 0 } },
    ];
    for (const [n, rawOutput] of ends.entries()) {
      const toolCallId = `r${n}`;
      const later = { sessionUpdate: 'tool_call_update', toolCallId, kind: 'execute' };
      c.update({ ...run, toolCallId });
      c.update({ ...later, status: 'in_progress', rawInput: { command: `node ${n}.js` } });
      c.update({ ...later, kind: undefined, status: 'completed', rawOutput });
    }
    expect(c.channel.open()?.steps.slice(3)).toMatchObject([
      { label: 'node 0.js', failed: true, error: 'No module' },
      { label: 'node 1.js', failed: true, error: 'No module' },
      { label: 'node 2.js', failed: true, error: expect.stringContaining('No module') },
      { label: 'node 3.js', failed: false, error: null },
    ]);
    c.asks('q', call);
    expect(c.channel.asks[0]).toMatchObject({
      title: 'look_up of shelf',
      detail: expect.stringContaining('blue'),
    });
    // It has said nothing about this one, which is not the same as nothing.
    c.asks('r', { ...call, toolCallId: 'c10' });
    expect(c.channel.asks[1]!.detail).toContain('did not say');
  });

  it('gets words out of a turn that a refusal ended silently', () => {
    const c = connect({ level: 'read' });
    c.open();
    c.channel.send('7', 'Delete it');
    c.says('I will delete it.');
    c.asks(0, grokShell);
    expect(c.answerTo(0)).toEqual(chosen('reject-once'));
    expect(c.channel.asks).toEqual([]);
    c.reply('session/prompt', { stopReason: 'cancelled' });
    expect(c.channel.turn('7')!.state).toBe('running');
    expect(JSON.stringify(c.sent('session/prompt')[1])).toContain('not allowed');
    c.says('I could not delete it.');
    c.reply('session/prompt', { stopReason: 'end_turn' });
    expect(c.channel.turn('7')).toMatchObject({ state: 'done', answer: 'I could not delete it.' });
    // Refused once more: it is said for it, and not asked again.
    c.channel.send('8', 'Again');
    c.asks(1, grokShell);
    c.reply('session/prompt', { stopReason: 'cancelled' });
    c.asks(2, grokShell);
    c.reply('session/prompt', { stopReason: 'cancelled' });
    expect(c.sent('session/prompt')).toHaveLength(4);
    expect(c.channel.turn('8')!.answer).toContain('not allowed: Run a command: rm victim.txt');
  });

  it('stops when the owner says so, also with a question open', () => {
    const c = connect();
    c.open();
    c.channel.send('7', 'Go');
    c.asks(0, grokShell);
    c.channel.interrupt();
    expect(c.sent('session/cancel')).toHaveLength(1);
    c.reply('session/prompt', { stopReason: 'cancelled' });
    expect(c.sent('session/prompt')).toHaveLength(1);
    expect(c.channel.turn('7')).toMatchObject({ state: 'done', interrupted: true });
  });

  it('retries once when a stale cancel from the previous stop hits the next prompt immediately', () => {
    vi.useFakeTimers();
    try {
      const c = connect();
      c.open();
      c.channel.send('7', 'First');
      c.channel.interrupt();
      c.reply('session/prompt', { stopReason: 'cancelled' });
      expect(c.channel.turn('7')).toMatchObject({ state: 'done', interrupted: true });

      c.channel.send('8', 'Second');
      c.reply('session/prompt', { stopReason: 'cancelled' });
      expect(c.channel.turn('8')!.state).toBe('running');
      vi.advanceTimersByTime(300);
      expect(c.sent('session/prompt')).toHaveLength(3);
      c.says('Done');
      c.reply('session/prompt', { stopReason: 'end_turn' });
      expect(c.channel.turn('8')).toMatchObject({
        state: 'done',
        interrupted: false,
        answer: 'Done',
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('says why it did not start, and never signs in', () => {
    const c = connect();
    c.channel.send('7', 'Hello');
    c.reply('initialize', { authMethods: [{ id: 'grok.com' }] });
    c.fail('session/new', { code: -32000, message: 'Authentication required' });
    expect(c.channel.turn('7')).toMatchObject({
      state: 'done',
      error: { kind: 'authentication_failed', text: 'Authentication required' },
    });
    expect(c.sent('authenticate')).toEqual([]);
    c.channel.receive({ id: 5, method: 'fs/read_text_file', params: { path: 'C:/x' } });
    expect(c.out.at(-1)).toMatchObject({ id: 5, error: { code: -32601 } });
  });

  it('signs in with an API key before it opens or goes on with a conversation', () => {
    for (const resume of [null, 's1']) {
      const c = connect({ signIn: 'xai.api_key', resume });
      c.reply('initialize', { agentCapabilities: { sessionCapabilities: { resume: {} } } });
      expect(c.sent('authenticate')[0]).toMatchObject({ params: { methodId: 'xai.api_key' } });
      const next = resume ? 'session/resume' : 'session/new';
      expect(c.sent(next)).toEqual([]);
      c.reply('authenticate', {});
      expect(c.sent(next)).toHaveLength(1);
    }
  });

  it('takes the error that Antigravity writes as its answer for what it is', () => {
    const c = connect({});
    c.channel.send('7', 'Hello');
    c.open();
    c.says('Looking.\n⚠ agent executor error: Error 400, Message: API key not valid.');
    c.reply('session/prompt', { stopReason: 'end_turn' });
    expect(c.channel.turn('7')).toMatchObject({
      state: 'done',
      answer: 'Looking.',
      error: { text: 'Error 400, Message: API key not valid.' },
    });
  });

  it('takes a used-up limit that Antigravity writes as its answer for a limit, with its end', () => {
    const c = connect({});
    c.channel.send('7', 'Hello');
    c.open();
    c.says('Looking.\n⚠ Individual quota reached. Please upgrade. Resets in 33m38s.');
    c.reply('session/prompt', { stopReason: 'end_turn' });
    expect(c.channel.turn('7')).toMatchObject({
      state: 'done',
      answer: 'Looking.',
      error: { text: 'Individual quota reached. Please upgrade. Resets in 33m38s.' },
    });
    const left = Date.parse(c.channel.limited!.resetsAt!) - Date.now();
    expect(Math.round(left / 60_000)).toBe(34);
  });

  it('sets the model where the command line cannot, and says when there is no such model', () => {
    const c = connect({ model: 'gemini-x' });
    c.channel.send('7', 'Hello');
    c.reply('initialize', {});
    c.reply('session/new', { sessionId: 's1', models: { currentModelId: 'gemini-y' } });
    expect(c.sent('session/set_model')[0]!.params).toEqual({
      sessionId: 's1',
      modelId: 'gemini-x',
    });
    c.fail('session/set_model', { code: -32602, message: 'Invalid params', data: 'no such model' });
    expect(c.channel.turn('7')!.error).toEqual({
      kind: 'model_not_found',
      text: 'Invalid params: no such model',
    });
  });

  it('starts Muse with the chosen model and checks the model on a resumed conversation', () => {
    const model = 'muse-spark-1.3';
    const argv = buildInteractiveArgv(getProvider('muse')!, { model });
    const cmd = structuredCommand('muse', argv);
    expect(cmd.argv).toEqual(['muse', 'acp', '--model', model]);
    const c = connect({ ...cmd.acp, providerId: 'muse' });
    c.channel.send('1', 'Hi');
    c.reply('initialize', {});
    c.reply('session/new', {
      sessionId: 's1',
      configOptions: [{ id: 'model', currentValue: model }],
    });
    expect(c.sent('session/set_model')).toHaveLength(0);
    expect(c.sent('session/prompt')).toHaveLength(1);
    const resumed = connect({ ...cmd.acp, providerId: 'muse', resume: 's1' });
    resumed.channel.send('2', 'Continue');
    resumed.reply('initialize', {});
    resumed.reply('session/load', { configOptions: [{ id: 'model', currentValue: 'other' }] });
    expect(resumed.sent('session/set_config_option')[0]?.params).toMatchObject({
      configId: 'model',
      value: model,
    });
    expect(resumed.sent('session/prompt')).toHaveLength(0);
    resumed.fail('session/set_config_option', { code: -32602, message: 'Unavailable' });
    expect(resumed.channel.turn('2')?.error?.kind).toBe('model_not_found');
    expect(resumed.sent('session/prompt')).toHaveLength(0);
  });

  it('sends nothing until OpenCode has taken the rules for this bot', () => {
    const configOptions = [
      { id: 'model', category: 'model', currentValue: 'a/b' },
      { id: 'mode', category: 'mode', currentValue: 'build' },
    ];
    const c = connect({ mode: 'projectbot-x', model: 'c/d', resume: 's1' });
    c.channel.send('7', 'Hello');
    c.reply('initialize', { agentCapabilities: { sessionCapabilities: { resume: {} } } });
    c.reply('session/resume', { configOptions });
    expect(c.sent('session/set_config_option').at(-1)!.params).toMatchObject({
      configId: 'model',
      value: 'c/d',
    });
    c.reply('session/set_config_option', {});
    expect(c.sent('session/set_config_option').at(-1)!.params).toMatchObject({
      configId: 'mode',
      value: 'projectbot-x',
    });
    expect(c.sent('session/prompt')).toEqual([]);
    c.fail('session/set_config_option', { code: -32602, message: 'No such mode' });
    expect(c.sent('session/prompt')).toEqual([]);
    expect(c.channel.turn('7')).toMatchObject({ state: 'done', error: { text: 'No such mode' } });
  });

  it('hears what Grok says when something it left running has ended', () => {
    const c = connect();
    c.open();
    const grok = (method: string, params: Message) =>
      c.channel.receive({ method, params: { sessionId: 's1', ...params } });
    const tasks = (status: string) =>
      grok('_x.ai/session_notification', {
        update: { sessionUpdate: 'background_tasks', tasks: [{ task_id: 'a', status }] },
      });
    c.channel.send('7', 'Start it');
    grok('_x.ai/queue/changed', { runningPromptId: 'p1' });
    tasks('running');
    c.says('Started');
    grok('_x.ai/session_notification', {
      update: { sessionUpdate: 'turn_completed', prompt_id: 'p1' },
    });
    c.reply('session/prompt', { stopReason: 'end_turn' });
    expect(c.channel.turn('7')).toMatchObject({ state: 'done', answer: 'Started' });
    expect(c.channel.background).toBe(1);
    tasks('completed');
    grok('_x.ai/queue/changed', { entries: [] });
    expect(c.channel.activity).toBe('idle');
    grok('_x.ai/queue/changed', { entries: [], runningPromptId: 'task-completed-a' });
    expect(c.channel.activity).toBe('running');
    c.says('It printed 462');
    grok('_x.ai/session_notification', {
      update: { sessionUpdate: 'turn_completed', prompt_id: 'task-completed-a' },
    });
    expect(c.channel.activity).toBe('idle');
    expect(c.channel.background).toBe(0);
    expect(c.channel.later()).toEqual([{ answer: 'It printed 462' }]);
  });

  it('compacts without touching a message', () => {
    const c = connect();
    c.open();
    c.channel.compact();
    c.says('Compacted.');
    expect(c.channel.live).toBe('');
    c.reply('session/prompt', { stopReason: 'end_turn' });
    expect(c.channel).toMatchObject({ compacting: false, compactions: 1 });
    // Grok does it by itself too.
    const sessionUpdate = 'auto_compact_completed';
    c.channel.receive({
      method: '_x.ai/session_notification',
      params: { sessionId: 's1', update: { sessionUpdate, tokens_after: 33046 } },
    });
    expect(c.channel.compactions).toBe(2);
  });
  it('allows commands, outside edits and tools automatically under full access', () => {
    const c = connect({ level: 'full' });
    c.open();
    c.channel.send('7', 'Go');
    c.asks(1, grokShell);
    c.asks(2, edit(path.join(tmp, 'other', 'out.txt')));
    c.asks(3, agyTool('external', 'run_command'));
    expect(c.channel.asks).toEqual([]);
    expect(c.answerTo(1)).toEqual(chosen('allow-once'));
    expect(c.answerTo(2)).toEqual(chosen('allow-once'));
    expect(c.answerTo(3)).toEqual(chosen('allow-once'));
  });

  it('releases waiting file-edit approvals immediately when permissions switch to full or edit', () => {
    const c = connect({ level: 'cli' });
    c.open();
    c.channel.send('7', 'Go');
    const inProject = edit(path.join(cwd, 'a.txt'));
    const outside = edit(path.join(tmp, 'other', 'b.txt'));
    c.asks(1, inProject);
    c.asks(2, outside);
    expect(c.channel.asks.map((a) => a.id)).toEqual(['acp-1', 'acp-2']);

    c.channel.refreshPermissions('edit');
    expect(c.answerTo(1)).toEqual(chosen('allow-once'));
    expect(c.channel.asks.map((a) => a.id)).toEqual(['acp-2']);

    c.channel.refreshPermissions('full');
    expect(c.answerTo(2)).toEqual(chosen('allow-once'));
    expect(c.channel.asks).toEqual([]);

    c.asks(3, edit(path.join(tmp, 'other', 'c.txt')));
    expect(c.answerTo(3)).toEqual(chosen('allow-once'));
  });

  it('names the edited file in ACP edit step labels when the title is generic', () => {
    const c = connect({ level: 'full', providerId: 'antigravity' });
    c.open();
    c.channel.send('7', 'Go');
    c.update({
      sessionUpdate: 'tool_call',
      toolCallId: 'e1',
      kind: 'edit',
      title: 'Editing a file',
      status: 'completed',
      locations: [
        { path: `/${path.join(cwd, 'client', 'src', 'styles.css').replaceAll('\\', '/')}` },
      ],
      rawInput: {},
    });
    expect(c.channel.progress?.recent.at(-1)?.detail).toBe('Edit client/src/styles.css');
  });
});

it('gives OpenCode an agent of its own, beside what the owner configured', () => {
  const env = { OPENCODE_CONFIG_CONTENT: '{"mcp":{"projectbot":{}},"agent":{"mine":{}}}' };
  const config = JSON.parse(
    withOpenCodeRules(env, 'projectbot-x', new Set(['send_message'])).OPENCODE_CONFIG_CONTENT!,
  );
  expect(config).toMatchObject({
    mcp: { projectbot: {} },
    default_agent: 'projectbot-x',
    agent: {
      mine: {},
      'projectbot-x': { mode: 'primary', permission: { bash: 'ask', task: 'deny' } },
    },
  });
  const rules = Object.entries(config.agent['projectbot-x'].permission);
  // The last rule that fits wins, so the general one comes first.
  expect(rules[0]).toEqual(['*', 'ask']);
  expect(rules.at(-1)).toEqual(['projectbot_send_message', 'allow']);
});

it('has OpenCode ask before a connected tool also as it is set up, whatever the project says', () => {
  const env = { OPENCODE_CONFIG_CONTENT: '{"agent":{"build":{"permission":{"*":"allow"}}}}' };
  const config = JSON.parse(
    askForServers(env, 'projectbot-x', ['shelf']).OPENCODE_CONFIG_CONTENT!,
  ) as { default_agent: string; agent: Record<string, { permission: object }> };
  expect(config.default_agent).toBe('projectbot-x');
  expect(config.agent['projectbot-x']!.permission).toEqual({ 'shelf_*': 'ask', task: 'deny' });
  expect(config.agent.build!.permission).toEqual({ '*': 'allow' });
});

it('starts each CLI from the command of a terminal session', () => {
  const grok = ['grok', '--permission-mode', 'acceptEdits', '--session-id', 'x', '-m', 'grok-4.7'];
  expect(structuredCommand('grok', grok)).toMatchObject({
    argv: [
      'grok',
      '--permission-mode',
      'default',
      'agent',
      '--no-leader',
      '-m',
      'grok-4.7',
      'stdio',
    ],
    acp: { resume: null, model: null },
  });
  expect(
    structuredCommand('grok', ['grok', '--permission-mode', 'bypassPermissions']),
  ).toMatchObject({
    argv: ['grok', '--permission-mode', 'bypassPermissions', 'agent', '--no-leader', 'stdio'],
  });
  expect(structuredCommand('grok', ['grok', '--resume', 'abc']).acp!.resume).toBe('abc');
  expect(
    structuredCommand('opencode', ['opencode', '--session', 'ses_1', '-m', 'a/b']),
  ).toMatchObject({
    argv: ['opencode', 'acp', '--print-logs', '--log-level', 'ERROR'],
    acp: { resume: 'ses_1', model: 'a/b' },
  });
  // Never "the last one": bots share a folder.
  expect(structuredCommand('antigravity', ['agy', '-c', '--model', 'gemini-x'])).toMatchObject({
    argv: ['agy', 'acp'],
    acp: { resume: null, model: 'gemini-x' },
  });
});

describe('command approval during a direct turn', () => {
  it.each([
    ['antigravity', agyShell],
    ['grok', grokShell],
    ['opencode', { kind: 'execute', name: 'bash', rawInput: { command: 'npm test' } }],
  ] as const)('answers only native %s commands, once each', (providerId, shell) => {
    const c = connect({ providerId });
    c.open();
    c.channel.send('7', 'Test', [], [], () => true);
    const request = (id: number, toolCall: Message, sessionId = 's1', options = GROK_OPTIONS) =>
      c.channel.receive({
        id,
        method: 'session/request_permission',
        params: { sessionId, toolCall, options },
      });
    request(0, shell);
    request(1, shell);
    request(2, { ...agyTool('external', 'run_command'), title: 'Run a command' });
    request(3, { ...shell, kind: 'other' });
    request(4, shell, 'other');
    request(5, shell, 's1', [GROK_OPTIONS[0]!]);
    request(6, { ...shell, rawInput: {} });
    request(7, { ...shell, parentToolCallId: 'child' });
    const [first, second] = c.channel.asks;
    expect(first!.commandChoice).toBeTruthy();
    expect(first!.commandChoice).not.toBe(second!.commandChoice);
    expect(c.channel.approveCommands(first!.commandChoice!, true)).toBe(true);
    expect(c.answerTo(0)).toEqual(chosen('allow-once'));
    expect(c.answerTo(1)).toEqual(chosen('allow-once'));
    expect(c.channel.approveCommands(second!.commandChoice!, true)).toBe(false);
    request(8, shell);
    expect(c.answerTo(8)).toEqual(chosen('allow-once'));
    expect(c.channel.asks.map((a) => a.id)).toEqual([
      'acp-2',
      'acp-3',
      'acp-4',
      'acp-5',
      'acp-6',
      'acp-7',
    ]);
    expect(c.channel.asks.every((a) => !a.commandChoice)).toBe(true);
    c.channel.interrupt();
    expect(c.channel.commandApproval).toBeUndefined();
    request(9, shell);
    expect(c.answerTo(9)).toBeUndefined();
  });
});
