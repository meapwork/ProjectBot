// Claude Code with JSON lines in and out (`-p --input-format stream-json`). Every message we send has
// an id that its `result` names again, so an answer always belongs to one message. Shapes were read
// from Claude Code 2.1.358; unknown messages are ignored.

import { asked, claudeEdits, wantedEdits } from './edits.js';
import { readFileSync } from 'node:fs';
import type { UsageWindow } from '../../../shared/limits.js';
import { claudeTokens } from '../../usage/tokens.js';
import type { AskQuestion, BotAsk } from '../../../shared/team.js';
import type { PermissionLevel } from '../../../shared/types.js';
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
  private thoughtSeq = 0;
  private thoughtId: string | null = null;
  private streamedThoughts: string[] = [];
  private readonly inputs = new Map<string, Record<string, unknown>>();
  private readonly asked = new Map<string, string>();
  private readonly partial = new Map<string, string>();

  constructor(
    private readonly channel: Channel,
    private readonly write: (message: object) => void,
    private fullAccess = false,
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

  steer(
    wire: string,
    text: string,
    pictures: PictureFile[],
    done: (accepted: boolean) => void,
  ): void {
    if (!this.channel.busy || this.channel.ended) return done(false);
    this.send(wire, text, pictures);
    done(true);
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

  refreshPermissions(level: PermissionLevel): void {
    this.fullAccess = level === 'full';
    if (!this.fullAccess) return;
    for (const ask of this.channel.asks) {
      if (ask.kind === 'approval') this.channel.answer(ask.id, { allow: true });
    }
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
        if (event.type === 'content_block_start') {
          const block = record(event.content_block);
          if (block.type === 'thinking') {
            this.thoughtId = `claude-thought-${++this.thoughtSeq}`;
            this.streamedThoughts.push(this.thoughtId);
            channel.thought(this.thoughtId, str(block.thinking), false);
          } else {
            channel.live = '';
          }
        }
        if (event.type === 'content_block_stop' && this.thoughtId) {
          channel.thoughtDone(this.thoughtId);
          this.thoughtId = null;
        }
        const delta = record(event.delta);
        if (delta.type === 'text_delta') channel.live += str(delta.text);
        if (delta.type === 'thinking_delta') {
          if (!this.thoughtId) {
            this.thoughtId = `claude-thought-${++this.thoughtSeq}`;
            this.streamedThoughts.push(this.thoughtId);
          }
          channel.thought(this.thoughtId, str(delta.thinking), true);
        }
        return;
      }
      case 'assistant': {
        if (nested) return;
        const blocks = list(record(m.message).content);
        const streamed = this.streamedThoughts.splice(0);
        this.thoughtId = null;
        for (const b of blocks) {
          if (b.type !== 'thinking') continue;
          const id = streamed.shift() ?? `claude-thought-${++this.thoughtSeq}`;
          channel.thought(id, str(b.thinking), false);
          channel.thoughtDone(id);
        }
        for (const id of streamed) channel.thoughtDone(id);
        const text = blocks
          .filter((b) => b.type === 'text')
          .map((b) => str(b.text))
          .join('')
          .trim();
        const kind = str(m.error);
        if (kind) channel.failed(kind, text || kind);
        else if (text) channel.wrote(text);
        for (const b of blocks)
          if (b.type === 'tool_use') {
            if (b.name === 'TodoWrite') channel.plan(record(b.input).todos, 'content');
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
          }
        return;
      }
      case 'rate_limit_event': {
        const info = record(m.rate_limit_info);
        this.usage(claudeWindows(info.unifiedWindows, 100));
        if (info.status === 'rejected') channel.limited = { resetsAt: resetIso(info.resetsAt) };
        return;
      }
      case 'control_request':
        return this.asks(str(m.request_id), record(m.request), nested);
      case 'control_cancel_request':
        this.inputs.delete(str(m.request_id));
        return channel.withdrawn(str(m.request_id));
      case 'control_response':
        return this.reply(record(m.response));
      case 'result': {
        if (this.thoughtId) {
          channel.thoughtDone(this.thoughtId);
          this.thoughtId = null;
        }
        for (const id of this.streamedThoughts.splice(0)) channel.thoughtDone(id);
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

  private asks(id: string, request: Record<string, unknown>, nested: boolean): void {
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
    if (this.fullAccess && !questions.length) return this.answer(ask, { allow: true });
    if (tool === 'Read' && this.channel.wasGiven(str(input.file_path)))
      return this.answer(ask, { allow: true });
    const command =
      !nested &&
      !request.agent_id &&
      !request.parent_tool_use_id &&
      (tool === 'Bash' || tool === 'PowerShell') &&
      !!str(input.command).trim() &&
      !input.dangerouslyDisableSandbox &&
      !request.blocked_path;
    this.channel.ask(ask, command);
  }
}
