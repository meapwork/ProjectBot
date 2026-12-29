// What OpenCode and Antigravity print while a subagent works on them (PM-1786). Seen with OpenCode 1.19.0 and
// Antigravity 1.6.4.
import type { SpawnOptions } from 'node:child_process';
import type { Tokens } from '../../shared/usage.js';
import { killTree, type Json, obj, type Parsed, type SpawnFn, str } from './runner.js';
import { sum } from '../usage/tokens.js';

const num = (v: unknown): number => (typeof v === 'number' && v > 0 ? v : 0);
const list = (v: unknown): Json[] => (Array.isArray(v) ? v.map(obj) : []);

/** All five of its numbers stand beside each other. */
function openCodeTokens(raw: unknown): Tokens | null {
  const t = obj(raw);
  if (typeof t.input !== 'number' || typeof t.output !== 'number') return null;
  const cache = obj(t.cache);
  return {
    input: num(t.input) + num(cache.write),
    cached: num(cache.read),
    output: num(t.output) + num(t.reasoning),
  };
}

/** The conversation of the helper that a tool of OpenCode's started. */
function helperOf(part: Json): string | null {
  const id = part.tool === 'task' ? str(obj(obj(part.state).metadata).sessionId) : '';
  return /^ses_\w+$/.test(id) ? id : null;
}

export function openCodeReader(): (event: Json, out: Parsed) => void {
  let message = '';
  return (event, out) => {
    const part = obj(event.part);
    if (event.type === 'step_start') {
      out.midStep = true;
      out.ended = false;
      out.failed = null;
    } else if (event.type === 'step_finish') {
      out.midStep = false;
      out.ended = part.reason !== 'tool-calls';
      out.tokens = sum([out.tokens, openCodeTokens(part.tokens)]);
    } else if (event.type === 'text') {
      // What it says before a tool is not the answer; its last message is.
      const text = str(part.text);
      const more = message !== '' && message === part.messageID;
      message = str(part.messageID);
      if (more) out.answer = capped(`${out.answer}\n${text}`);
      else if (text.trim()) out.answer = capped(text);
    } else if (event.type === 'tool_use') {
      out.toolRan = true;
      const state = obj(part.state);
      if (/rejected permission/.test(str(state.error)))
        out.lastError = `OpenCode stopped: it may not use ${str(part.tool)} for this`;
      const file = str(obj(state.input).filePath);
      if (file && ['write', 'edit'].includes(str(part.tool))) out.files.add(file);
      const helper = helperOf(part);
      if (helper) out.helpers.add(helper);
    } else if (event.type === 'error') {
      const error = obj(event.error);
      // Unless it goes on after it, this was the end.
      out.failed = str(obj(error.data).message) || str(error.name) || 'OpenCode failed';
    }
  };
}

const WRITES =
  /^(write_file|write_to_file|edit_file|replace_file_content|multi_replace_file_content|sed_file)$/;

export function readAntigravity(event: Json, out: Parsed): void {
  // The cache stands beside the input, and thinking is in the output. Its total leaves the cache out.
  const tokens = (raw: unknown): Tokens | null => {
    const u = obj(raw);
    if (typeof u.input_tokens !== 'number' || typeof u.output_tokens !== 'number') return null;
    return {
      input: num(u.input_tokens),
      cached: num(u.cache_read_tokens),
      output: num(u.output_tokens),
    };
  };
  if (event.event === 'step_update') {
    const step = obj(event.step_update);
    out.tokens = sum([out.tokens, tokens(step.usage)]);
    // Leaving its plan is no work.
    if (step.step_type !== 'tool' || step.tool_name === 'exit_plan_mode') return;
    out.toolRan = true;
    const given = obj(obj(step.tool_info).parameters);
    const file = str(given.Path) || str(given.TargetFile);
    if (file && WRITES.test(str(step.tool_name))) out.files.add(file);
  } else if (event.event === 'result') {
    const result = obj(event.result);
    out.ended = true;
    out.tokens = tokens(result.usage) ?? out.tokens;
    if (result.status === 'SUCCESS') out.answer = capped(str(result.response).trim());
    // After the reason it may list every model it has.
    else
      out.failed =
        str(result.error).split('\nAvailable models')[0]!.trim() ||
        str(result.status) ||
        'Antigravity failed';
  }
}

// The runner cuts the answer to its size; this only keeps a runaway one from filling the memory.
const capped = (text: string): string => text.slice(0, 1024 * 1024);

const HELPERS_MAX = 20;
const EXPORT_MS = 15_000;
const EXPORT_MAX = 64 * 1024 * 1024;

/** What OpenCode's own helpers used, and theirs. Its events leave that out, but it can export each conversation. */
export async function helperTokens(
  first: Iterable<string>,
  start: (args: string[]) => Promise<{ argv: string[]; options: SpawnOptions; spawn: SpawnFn }>,
): Promise<Tokens | null> {
  const ids = new Set(first);
  const found: (Tokens | null)[] = [];
  let read = 0;
  // A set gives what is added to it meanwhile too.
  for (const id of ids) {
    if (++read > HELPERS_MAX) break;
    try {
      const text = await output(await start(['export', id]));
      const said = obj(JSON.parse(text.slice(text.indexOf('{'))));
      const messages = list(said.messages);
      found.push(
        openCodeTokens(obj(said.info).tokens) ??
          sum(messages.map((m) => openCodeTokens(obj(m.info).tokens))),
      );
      for (const part of messages.flatMap((m) => list(m.parts))) {
        const helper = helperOf(part);
        if (helper) ids.add(helper);
      }
    } catch (error) {
      console.warn(
        `[specialists] A helper of OpenCode was not counted: ${(error as Error).message.slice(0, 120)}`,
      );
    }
  }
  return sum(found);
}

function output(run: { argv: string[]; options: SpawnOptions; spawn: SpawnFn }): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = run.spawn(run.argv, run.options);
    const pieces: Buffer[] = [];
    let size = 0;
    const stop = (why: string) => {
      if (child.pid && child.exitCode === null) killTree(child.pid);
      reject(new Error(why));
    };
    const timer = setTimeout(() => stop('it took too long'), EXPORT_MS);
    child.stdout?.on('data', (piece: Buffer) => {
      pieces.push(piece);
      size += piece.length;
      if (size > EXPORT_MAX) stop('it is too long');
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', () => {
      clearTimeout(timer);
      resolve(Buffer.concat(pieces).toString('utf8'));
    });
  });
}
