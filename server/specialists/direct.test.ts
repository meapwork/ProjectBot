import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { SpecialistAccess } from '../../shared/specialists.js';
import { killTree } from './runner.js';
import { runDirect } from './direct.js';

// Answers as `agy acp` does, and asks before it writes a file and before it runs a command.
const FAKE = `
const fs = require('node:fs'), path = require('node:path');
const [dir, ...args] = process.argv.slice(2);
fs.writeFileSync(path.join(dir, 'args'), JSON.stringify(args));
const say = (m) => console.log(JSON.stringify({ jsonrpc: '2.0', ...m }));
const file = path.join(process.cwd(), 'a.txt');
const answers = [];
let prompt;
const ask = (id, toolCall) => say({ id, method: 'session/request_permission', params: { sessionId: 's', toolCall,
  options: [{ optionId: 'yes', kind: 'allow_once' }, { optionId: 'no', kind: 'reject_once' }] } });
const text = (t) => say({ method: 'session/update', params: { sessionId: 's',
  update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: t } } } });
require('node:readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l);
  if (m.method === 'initialize') say({ id: m.id, result: { agentCapabilities: {} } });
  else if (m.method === 'session/new') fs.writeFileSync(path.join(dir, 'servers'), JSON.stringify(m.params.mcpServers)), fs.existsSync(path.join(dir, 'out'))
    ? say({ id: m.id, error: { code: -32000, message: 'Authentication required' } })
    : say({ id: m.id, result: { sessionId: 's' } });
  else if (m.method === 'session/prompt') {
    prompt = m.id;
    if (fs.existsSync(path.join(dir, 'hang'))) return;
    ask('w', { toolCallId: 't1', kind: 'edit', title: 'Write', locations: [{ path: file }], rawInput: {} });
  } else if (m.id === 'w') {
    answers.push(m.result.outcome.optionId);
    ask('c', { toolCallId: 't2', kind: 'execute', title: 'Run', rawInput: { CommandLine: 'rm x' } });
  } else if (m.id === 'c' && fs.existsSync(path.join(dir, 'tools'))) {
    answers.push(m.result.outcome.optionId);
    const tool = (id, ToolName, title) => ask(id, { toolCallId: id, kind: 'other', name: 'call_mcp_tool', title,
      rawInput: { ServerName: 'shelf', ToolName } });
    tool('m1', 'look_up', 'Tool');
    tool('m2', 'write_note', 'look_up of shelf');
    ask('m3', { toolCallId: 'm3', kind: 'other', title: 'look_up of shelf', rawInput: {} });
  } else if (['m1', 'm2'].includes(m.id)) answers.push(m.result.outcome.optionId);
  else if (m.id === 'c' || m.id === 'm3') {
    answers.push(m.result.outcome.optionId);
    text('Answers: ' + answers.join(','));
    say({ id: prompt, result: { stopReason: 'end_turn' } });
  }
});`;

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'pb-direct-'));
  mkdirSync(path.join(dir, 'project'));
  writeFileSync(path.join(dir, 'fake.cjs'), FAKE);
});
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

const start = (
  access: SpecialistAccess,
  timeoutMs = 30_000,
  signal = new AbortController().signal,
  more: Partial<Parameters<typeof runDirect>[0]> = {},
) =>
  runDirect(
    {
      target: { providerId: 'antigravity', accountId: '4', model: null, reasoningEffort: null },
      access,
      prompt: 'Do it',
      cwd: path.join(dir, 'project'),
      home: path.join(dir, 'home'),
      env: { ...process.env } as Record<string, string>,
      binary: [process.execPath, path.join(dir, 'fake.cjs'), dir],
      logPath: path.join(dir, 'log'),
      timeoutMs,
      signal,
      ...more,
    },
    killTree,
  );

it('works on the login it was given, and may change files but run nothing', async () => {
  const run = await start('edit');
  expect(run).toMatchObject({ outcome: 'completed', answer: 'Answers: yes,no' });
  expect(JSON.parse(readFileSync(path.join(dir, 'args'), 'utf8'))).toEqual(
    expect.arrayContaining(['acp', '--gemini-dir', path.join(dir, 'home')]),
  );
});

it('refuses everything that is asked of one that only reads', async () => {
  expect((await start('read')).answer).toBe('Answers: no,no');
});

it('says when the login has ended, takes too long or is stopped', async () => {
  writeFileSync(path.join(dir, 'out'), '');
  expect(await start('read')).toMatchObject({
    outcome: 'failed',
    errorText: 'Authentication required',
  });
  rmSync(path.join(dir, 'out'));
  writeFileSync(path.join(dir, 'hang'), '');
  expect((await start('read', 1500)).outcome).toBe('timed_out');
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 1000);
  expect((await start('read', 30_000, stop.signal)).outcome).toBe('cancelled');
});

it('may use the ticked tools of a server, by what the CLI names and not by a title', async () => {
  writeFileSync(path.join(dir, 'tools'), '');
  const tools = {
    servers: [{ name: 'shelf' }],
    names: ['shelf'],
    mayCall: new Set(['shelf/look_up']),
  };
  const run = await start('edit', undefined, undefined, { tools });
  expect(run).toMatchObject({ outcome: 'completed', answer: 'Answers: yes,no,yes,no,no' });
  expect(JSON.parse(readFileSync(path.join(dir, 'servers'), 'utf8'))).toEqual([{ name: 'shelf' }]);
});

it('tells Grok to ask, whatever its own settings allow', async () => {
  await start('edit', undefined, undefined, {
    target: { providerId: 'grok', accountId: null, model: null, reasoningEffort: null },
    home: undefined,
  });
  expect(readFileSync(path.join(dir, 'args'), 'utf8')).toContain('"--permission-mode","default"');
});
