// Claude Code with JSON lines in and out (`-p --input-format stream-json`). Every message we send has
// an id that its `result` names again, so an answer always belongs to one message. Shapes were read
// from Claude Code 2.1.358; unknown messages are ignored.

import { asked, claudeEdits, wantedEdits } from './edits.js';
import { readFileSync } from 'node:fs';
import type { UsageWindow } from '../../../shared/limits.js';
import { claudeTokens } from '../../usage/tokens.js';
import type { AskQuestion, BotAsk } from '../../../shared/team.js';
import {
  type PictureFile,
  type AskAnswer,
  type Channel,
  list,
  num,
  type Protocol,
  record,
  resetIso,
  str,
} from './channel.js';

export const CLAUDE_ARGS = [
  '-p',
  '--input-format',
  'stream-json',
  '--output-format',
  'stream-json',
  '--verbose',
  '--replay-user-messages',
  '--include-partial-messages',
  '--permission-prompt-tool',
  'stdio',
];

/** What a tool was used on. Never what it writes, nor what a connected service was given. */
const ABOUT = ['command', 'file_path', 'notebook_path', 'pattern', 'url', 'query'];
function labelOf(name: string, input: Record<string, unknown>): string {
  if (name.startsWith('mcp__')) return name.slice('mcp__'.length).replace('__', ' ');
  const about = ABOUT.map((key) => str(input[key])).find(Boolean);
  if (!about) return name;
  return input.command === about ? about : `${name} ${about}`;
}
const textOf = (content: unknown): string =>
  str(content) ||
  list(content)
    .map((block) => str(block.text))
    .filter(Boolean)
    .join('\n');

const WINDOWS: Record<string, { label: string; windowMinutes: number }> = {
  five_hour: { label: '5-hour', windowMinutes: 300 },
  seven_day: { label: 'Weekly', windowMinutes: 10_080 },
};

/** Both shapes: an event's share of 1 (`unifiedWindows`), and a reading's percent (`get_usage`). */
export function claudeWindows(raw: unknown, scale: number): UsageWindow[] {
  return Object.entries(WINDOWS).flatMap(([key, window]) => {
    const w = record(record(raw)[key]);
    const used = num(w.utilization_precise) ?? num(w.utilization);
    if (used === null) return [];
    return [
      {
        ...window,
        usedPercent: Math.min(100, Math.round(used * scale * 10) / 10),
        resetsAt: resetIso(w.resetsAt ?? w.resets_at),
      },
    ];
  });
}

/** The tool's name, and for one that came from an MCP server also whose it is. */
function titleOf(tool: string, shown: string): string {
  const [, server, name] = /^mcp__(.+?)__(.+)$/.exec(tool) ?? [];
  return server ? `${shown || name} (${server})` : shown || tool;
}

/** What a tool is about to do, in one short text for the person who decides. */
function detailOf(input: Record<string, unknown>): string {
  const main = ['command', 'file_path', 'notebook_path', 'url', 'path', 'plan', 'query', 'pattern']
    .map((key) => str(input[key]))
    .find(Boolean);
  return (main || JSON.stringify(input, null, 1)).slice(0, 4000);
}

const imageBlock = ({ path, type }: PictureFile) => ({
  type: 'image',
  source: { type: 'base64', media_type: type, data: readFileSync(path, 'base64') },
});

export class ClaudeProtocol implements Protocol {
  private count = 0;
  private readonly inputs = new Map<string, Record<string, unknown>>();
  private readonly asked = new Map<string, string>();
  private readonly partial = new Map<string, string>();

  constructor(
    private readonly channel: Channel,
    private readonly write: (message: object) => void,
  ) {}

  start(): void {
    this.control({ subtype: 'initialize' });
  }

  private control(request: { subtype: string }): void {
    const id = `pb-${++this.count}`;
    this.asked.set(id, request.subtype);
    this.write({ type: 'control_request', request_id: id, request });
  }

  send(wire: string, text: string, pictures: PictureFile[] = []): void {
    this.write({
      type: 'user',
      uuid: wire,
      session_id: '',
      parent_tool_use_id: null,
      message: { role: 'user', content: [{ type: 'text', text }, ...pictures.map(imageBlock)] },
    });
  }

  interrupt(): void {
    this.control({ subtype: 'interrupt' });
  }

  compact(): void {
    this.send(crypto.randomUUID(), '/compact');
  }

  /** Asks for the plan usage and the context fill; the answers arrive as messages. */
  read(): void {
    this.control({ subtype: 'get_context_usage' });
  }

  readUsage(): void {
    this.control({ subtype: 'get_usage' });
  }

  answer(ask: BotAsk, { allow, answers }: AskAnswer): void {
    const input = this.inputs.get(ask.id) ?? {};
    this.inputs.delete(ask.id);
    this.write({
      type: 'control_response',
      response: {
        subtype: 'success',
        request_id: ask.id,
        response: allow
          ? { behavior: 'allow', updatedInput: answers ? { ...input, answers } : input }
          : { behavior: 'deny', message: 'The owner said no. Do not try it another way.' },
      },
    });
  }

  receive(m: Record<string, unknown>): void {
    const channel = this.channel;
    // A subagent's own steps are not this conversation's.
    const nested = !!m.parent_tool_use_id;
    switch (m.type) {
      case 'system':
        return this.system(m);
      case 'user':
        if (!nested && !m.isReplay)
          for (const block of list(record(m.message).content))
            if (block.type === 'tool_result' && typeof block.is_error === 'boolean')
              channel.toolOutcome(
                block.is_error ? 'failed' : 'completed',
                str(block.tool_use_id),
                block.is_error ? textOf(block.content) : '',
              );
        if (m.isReplay !== false && !nested && str(m.uuid)) channel.accepted(str(m.uuid));
        // Also those of its own subagents: they are part of the same turn.
        channel.edited(claudeEdits(m.tool_use_result));
        return;
      case 'stream_event': {
        if (nested) return;
        const event = record(m.event);
        if (event.type === 'content_block_start') channel.live = '';
        const delta = record(event.delta);
        if (delta.type === 'text_delta') channel.live += str(delta.text);
        return;
      }
      case 'assistant': {
        if (nested) return;
        const blocks = list(record(m.message).content);
        const text = blocks
          .filter((b) => b.type === 'text')
          .map((b) => str(b.text))
          .join('')
          .trim();
        const kind = str(m.error);
        if (kind) channel.failed(kind, text || kind);
        else if (text) channel.wrote(text);
        for (const b of blocks)
          if (b.type === 'tool_use')
            channel.used(
              str(b.name),
              /^(Bash|PowerShell)$/.test(str(b.name)),
              str(b.name) === 'WebSearch'
                ? 'webSearch'
                : str(b.name).startsWith('mcp__')
                  ? 'mcpToolCall'
                  : str(b.name).toLowerCase(),
              { id: str(b.id), label: labelOf(str(b.name), record(b.input)) },
            );
        return;
      }
      case 'rate_limit_event': {
        const info = record(m.rate_limit_info);
        this.usage(claudeWindows(info.unifiedWindows, 100));
        if (info.status === 'rejected') channel.limited = { resetsAt: resetIso(info.resetsAt) };
        return;
      }
      case 'control_request':
        return this.asks(str(m.request_id), record(m.request));
      case 'control_cancel_request':
        this.inputs.delete(str(m.request_id));
        return channel.withdrawn(str(m.request_id));
      case 'control_response':
        return this.reply(record(m.response));
      case 'result': {
        // An error with no message of its own, e.g. a turn that hit its own limits.
        const open = channel.open();
        const [why] = Array.isArray(m.errors) ? m.errors.map(str) : [];
        if (
          m.startup_failure_reason === 'resume_target_not_found' ||
          (m.is_error === true && why?.startsWith('No conversation found'))
        )
          channel.lost = true;
        if (m.is_error === true && open && !open.error && !open.interrupted)
          channel.failed(
            m.api_error_status === 429 ? 'rate_limit' : '',
            str(m.result) || str(m.terminal_reason) || why || 'The turn ended with an error',
          );
        channel.counts(claudeTokens(m));
        const wires = Array.isArray(m.user_message_uuids) ? m.user_message_uuids.map(str) : [];
        channel.finished(wires);
        if (channel.compacting && channel.open() === null) channel.compacting = false;
        this.read();
        return;
      }
    }
  }

  private system(m: Record<string, unknown>): void {
    const channel = this.channel;
    if (m.subtype === 'init') {
      channel.began();
      if (str(m.session_id)) channel.onConversation(str(m.session_id));
    } else if (m.subtype === 'status' && m.status === 'compacting') channel.compacting = true;
    else if (m.subtype === 'compact_boundary') channel.compacted();
    else if (m.subtype === 'background_tasks_changed') channel.background = list(m.tasks).length;
    else if (m.subtype === 'status' && str(m.compact_result) && m.compact_result !== 'success')
      channel.compacting = false;
  }

  private usage(windows: UsageWindow[]): void {
    if (!windows.length) return;
    this.channel.limits = {
      providerId: 'claude',
      windows,
      asOf: new Date().toISOString(),
      source: 'Claude Code',
    };
  }

  private reply(response: Record<string, unknown>): void {
    const id = str(response.request_id);
    const what = this.asked.get(id);
    this.asked.delete(id);
    const body = record(response.response);
    if (what === 'get_usage') this.usage(claudeWindows(body.rate_limits, 1));
    if (what === 'get_context_usage') {
      const used = num(body.totalTokens);
      const window = num(body.maxTokens);
      if (used !== null && window) this.channel.context = { used, window };
    }
  }

  private asks(id: string, request: Record<string, unknown>): void {
    if (request.subtype !== 'can_use_tool') {
      // Nothing else is offered to the CLI, so anything else is refused rather than left waiting.
      this.write({
        type: 'control_response',
        response: { subtype: 'error', request_id: id, error: 'Not supported by ProjectBot' },
      });
      return;
    }
    const tool = str(request.tool_name);
    const input = record(request.input);
    this.inputs.set(id, input);
    const questions: AskQuestion[] =
      tool === 'AskUserQuestion'
        ? list(input.questions).map((q) => ({
            id: str(q.question),
            question: str(q.question),
            options: list(q.options).map((o) => ({
              label: str(o.label),
              description: str(o.description),
            })),
            several: q.multiSelect === true,
          }))
        : [];
    const files = /^(Edit|Write|NotebookEdit)$/.test(tool) ? asked(wantedEdits(input)) : [];
    const ask: BotAsk = {
      id,
      kind: questions.length ? 'question' : 'approval',
      title: questions.length
        ? questions[0]!.question
        : files.length
          ? 'Change files'
          : titleOf(tool, str(request.display_name)),
      detail: questions.length
        ? ''
        : !files.length
          ? detailOf(input)
          : input.replace_all === true
            ? 'Everywhere it occurs in the file.'
            : '',
      ...(files.length ? { files } : {}),
      questions,
    };
    if (tool === 'Read' && this.channel.wasGiven(str(input.file_path)))
      return this.answer(ask, { allow: true });
    this.channel.ask(ask);
  }
}
