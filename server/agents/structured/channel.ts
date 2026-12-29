// What a structured connection to a CLI is doing, whichever CLI it is. The protocol files translate
// one CLI's messages into calls on this class; the team service and the supervisor only read it.

import path from 'node:path';
import type { FileEdit } from './edits.js';
import type { GivenFile } from '../../team/messageFiles.js';
import { randomUUID } from 'node:crypto';
import type { ProviderLimits } from '../../../shared/limits.js';
import type { BotAsk, ContextFill } from '../../../shared/team.js';
import type { Tokens } from '../../../shared/usage.js';
import { sum } from '../../usage/tokens.js';

// Display strings can be commands or paths. Only these fixed labels go into chat search; the steps themselves are kept
// apart, masked, for the bot that took them (server/team/steps.ts).
const activities = new Map([
  ['read', 'file read'],
  ['edit', 'file edit'],
  ['write', 'file write'],
  ['fileChange', 'file edit'],
  ['grep', 'file search'],
  ['glob', 'file search'],
  ['search', 'search'],
  ['webSearch', 'web search'],
  ['webfetch', 'web fetch'],
  ['fetch', 'web fetch'],
  ['mcpToolCall', 'MCP tool'],
  ['imageGeneration', 'image generation'],
  ['collabAgentToolCall', 'subagent'],
  ['agent', 'subagent'],
  ['delete', 'file delete'],
]);

/** One tool it used. As the CLI said it: masked before it is kept. */
export interface Step {
  id: string;
  label: string;
  failed: boolean;
  /** Its output, when it failed. */
  error: string | null;
}

/** One message given to the CLI, and what became of it. */
export interface ChannelTurn {
  activities: Set<string>;
  /** The sender's own id for it, e.g. a delivery's. */
  ref: string;
  /** sent: written to the CLI. running: the CLI said it took it. done: the CLI ended the turn. */
  state: 'sent' | 'running' | 'done';
  answer: string | null;
  error: { kind: string; text: string } | null;
  /** It wrote something or used a tool. */
  acted: boolean;
  interrupted: boolean;
  /** What it changed in files, by its own word, and whether it ran commands. */
  edits: FileEdit[];
  commands: boolean;
  steps: Step[];
}

export interface AskAnswer {
  allow: boolean;
  /** For a question: the chosen or typed answer per question. */
  answers?: Record<string, string>;
}

/** What a protocol writes to its CLI. */
export interface Protocol {
  start(): void;
  receive(message: Record<string, unknown>): void;
  /** `wire` is an id of ours that the CLI repeats where it can. */
  send(wire: string, text: string, pictures?: PictureFile[]): void;
  interrupt(): void;
  compact(): void;
  answer(ask: BotAsk, answer: AskAnswer): void;
}

/** What came of something that went on after a turn had ended. */
export interface Later {
  /** What it wrote in a turn that the CLI began by itself. */
  answer?: string;
  error?: string;
  edits?: FileEdit[];
  commands?: boolean;
  steps?: Step[];
  /** A command that ended, from a CLI that does not wake its model for it. */
  ended?: string;
}

const KEPT_TURNS = 40;
const KEPT_LATER = 20;
const MAX_EDITS = 500;
const MAX_STEPS = 300;
/** Of one label and of one output, before they are masked and cut. */
const MAX_STEP_TEXT = 20_000;
export interface PictureFile {
  path: string;
  type: string;
}
const pathKey = (file: string) => {
  const full = path.resolve(file);
  return process.platform === 'win32' ? full.toLowerCase() : full;
};

export class Channel {
  private readonly turns = new Map<string, ChannelTurn & { wire: string }>();
  private readonly pending = new Map<string, BotAsk>();
  private protocol!: Protocol;
  private given = new Set<string>();
  /** The turn that the CLI began by itself. */
  private own: Pick<
    ChannelTurn,
    'answer' | 'error' | 'acted' | 'edits' | 'commands' | 'steps'
  > | null = null;
  private heard: Later[] = [];
  /** Tokens of the turn under way, and those of turns that ended. Null: a turn without a count. */
  private counting: Tokens | null = null;
  private counted: (Tokens | null)[] = [];
  /** How many commands or subagents it left running. */
  background = 0;
  /** A turn is under way, one of ours or one the CLI began by itself. */
  busy = false;
  compacting = false;
  /** How many compactions finished, so a caller can tell a new one. */
  compactions = 0;
  /** What it is writing now. */
  live = '';
  context: ContextFill | null = null;
  limits: ProviderLimits | null = null;
  /** The provider refused the last request for quota. */
  limited: { resetsAt: string | null } | null = null;
  /** The CLI could not open the conversation it was to go on with, so nothing sent here will ever reach it. */
  lost = false;
  ended = false;

  constructor(
    private readonly notify: () => void = () => undefined,
    /** A few readable lines for the session's log. */
    readonly print: (text: string) => void = () => undefined,
    /** The CLI's id for this conversation, to resume it later. */
    readonly onConversation: (id: string) => void = () => undefined,
  ) {}

  attach(protocol: Protocol): void {
    this.protocol = protocol;
    protocol.start();
  }

  receive(message: Record<string, unknown>): void {
    this.protocol.receive(message);
    this.notify();
  }

  // ---- For the app --------------------------------------------------------------------------------

  get activity(): 'running' | 'input' | 'idle' {
    if (this.pending.size) return 'input';
    return this.busy || this.compacting || this.open() ? 'running' : 'idle';
  }

  /** What was heard outside of our turns, each thing once. */
  later(): Later[] {
    return this.heard.splice(0);
  }

  /** What each turn used that ended since the last call. */
  spent(): (Tokens | null)[] {
    return this.counted.splice(0);
  }

  get asks(): BotAsk[] {
    return [...this.pending.values()];
  }

  turn(ref: string): ChannelTurn | null {
    return this.turns.get(ref) ?? null;
  }

  /** `given`: every file it was handed in this conversation, those of this message included. */
  send(ref: string, text: string, files: GivenFile[] = [], given = files): void {
    if (this.ended) throw new Error('Its connection has closed');
    const wire = randomUUID();
    this.turns.set(ref, {
      ref,
      wire,
      state: 'sent',
      answer: null,
      error: null,
      acted: false,
      interrupted: false,
      edits: [],
      commands: false,
      steps: [],
      activities: new Set(),
    });
    for (const key of this.turns.keys()) {
      if (this.turns.size <= KEPT_TURNS) break;
      if (this.turns.get(key)!.state === 'done') this.turns.delete(key);
      else break;
    }
    this.limited = null;
    this.print(`\r\n> ${text}\r\n`);
    this.given = new Set(given.map((f) => pathKey(f.path)));
    this.protocol.send(
      wire,
      text,
      files.flatMap((f) => (f.picture ? [{ path: f.path, type: f.picture }] : [])),
    );
    this.notify();
  }

  interrupt(): void {
    const open = this.open();
    if (open) open.interrupted = true;
    // A question nobody will answer now.
    for (const ask of this.asks) this.answer(ask.id, { allow: false });
    this.protocol.interrupt();
    this.notify();
  }

  compact(): void {
    this.compacting = true;
    this.protocol.compact();
    this.notify();
  }

  answer(id: string, answer: AskAnswer): boolean {
    const ask = this.pending.get(id);
    if (!ask) return false;
    this.pending.delete(id);
    this.protocol.answer(ask, answer);
    this.notify();
    return true;
  }

  // ---- For the protocols --------------------------------------------------------------------------

  /** The turn that is under way: the oldest one not done. */
  open(): ChannelTurn | null {
    for (const t of this.turns.values()) if (t.state !== 'done') return t;
    return null;
  }

  /** The CLI starts a turn. It is its own when nothing of ours waits. */
  began(): void {
    this.busy = true;
    if (!this.open() && !this.compacting)
      this.own ??= {
        answer: null,
        error: null,
        acted: false,
        edits: [],
        commands: false,
        steps: [],
      };
  }

  happened(later: Later): void {
    this.heard = [...this.heard, later].slice(-KEPT_LATER);
  }

  accepted(wire?: string): void {
    this.busy = true;
    const turn = wire ? [...this.turns.values()].find((t) => t.wire === wire) : this.open();
    if (turn?.state === 'sent') turn.state = 'running';
  }

  /** The CLI says what a request or a whole turn used. */
  counts(tokens: Tokens | null): void {
    this.counting = sum([this.counting, tokens]);
  }
  private endCount(acted: boolean): void {
    if (this.counting || acted) this.counted.push(this.counting);
    this.counting = null;
  }

  wrote(text: string): void {
    this.live = '';
    const turn = this.own ?? this.open();
    if (turn) {
      turn.answer = text;
      turn.error = null;
      turn.acted = true;
    }
    this.print(`\r\n${text}\r\n`);
  }

  /** `step`: which one it is for the CLI, and what it was about when `tool` does not say. */
  used(tool: string, command = false, kind = '', step?: { id: string; label?: string }): void {
    this.live = '';
    const sent = this.own ? null : this.open();
    const turn = this.own ?? sent;
    if (turn) {
      turn.acted = true;
      turn.commands ||= command;
      const label = (step?.label || tool).slice(0, MAX_STEP_TEXT);
      const known = step?.id ? turn.steps.find((s) => s.id === step.id) : undefined;
      if (known) known.label = label;
      else this.addStep(turn.steps, { id: step?.id ?? '', label, failed: false, error: null });
      sent?.activities.add(command ? 'command' : (activities.get(kind) ?? 'tool call'));
    }
    this.print(`\r\n[${tool}]\r\n`);
  }

  /** What a step was about, when that is only known later. */
  named(id: string, label: string): void {
    const step = (this.own ?? this.open())?.steps.find((s) => s.id === id);
    if (step && label) step.label = label.slice(0, MAX_STEP_TEXT);
  }

  private addStep(steps: Step[], step: Step): Step {
    // Those that failed are worth more than those that worked.
    if (steps.length >= MAX_STEPS)
      steps.splice(
        Math.max(
          0,
          steps.findIndex((s) => !s.failed),
        ),
        1,
      );
    steps.push(step);
    return step;
  }

  /** `id`: of the step. A CLI can say how one ended before what it was. */
  toolOutcome(status: unknown, id = '', output = ''): void {
    const steps = (this.own ?? this.open())?.steps;
    if (steps && id && status === 'failed') {
      const step =
        steps.find((s) => s.id === id) ??
        this.addStep(steps, { id, label: '', failed: true, error: null });
      step.failed = true;
      if (output.length > MAX_STEP_TEXT)
        // Not from the middle of a word: half a key would not be known as one.
        step.error = output.slice(-MAX_STEP_TEXT).replace(/^\S+/, '');
      else if (output) step.error = output;
    }
    if (this.own) return;
    if (status === 'completed') this.open()?.activities.add('tool succeeded');
    if (status === 'failed') this.open()?.activities.add('tool failed');
  }

  edited(edits: FileEdit[]): void {
    const turn = this.own ?? this.open();
    if (turn && turn.edits.length < MAX_EDITS) turn.edits.push(...edits);
  }

  failed(kind: string, text: string): void {
    const turn = this.own ?? this.open();
    if (turn) turn.error = { kind, text };
    this.print(`\r\n${text}\r\n`);
  }

  /** The CLI ended a turn. `wires`: whose, when it says so. */
  finished(wires?: string[]): void {
    this.busy = false;
    this.live = '';
    this.pending.clear();
    const mine = [...this.turns.values()].filter((t) => t.state !== 'done');
    const { own } = this;
    this.own = null;
    let over = wires ? mine.filter((t) => wires.includes(t.wire)) : mine.slice(0, 1);
    if (own) {
      // A message of ours that it took into its own turn was answered there.
      if (!wires) over = [];
      const [ours] = over;
      if (ours) {
        ours.answer = own.answer ?? ours.answer;
        ours.error = own.error;
        ours.acted ||= own.acted;
        ours.edits.push(...own.edits);
        ours.commands ||= own.commands;
        ours.steps.push(...own.steps);
      } else if (own.answer ?? own.error) {
        const { answer, error, edits, commands, steps } = own;
        this.happened({
          ...(answer ? { answer } : { error: error!.text }),
          ...(edits.length ? { edits, commands } : {}),
          ...(steps.length ? { steps } : {}),
        });
      }
    }
    for (const turn of over) turn.state = 'done';
    this.endCount(own?.acted || over.some((t) => t.acted));
  }

  /** The owner handed it this file, so opening it needs no question. */
  wasGiven(file: string): boolean {
    return path.isAbsolute(file) && this.given.has(pathKey(file));
  }

  ask(ask: BotAsk): void {
    this.pending.set(ask.id, ask);
    this.print(`\r\n[asks] ${ask.title}\r\n`);
  }

  withdrawn(id: string): void {
    this.pending.delete(id);
  }

  compacted(): void {
    this.compacting = false;
    this.compactions++;
  }

  /** The process has gone: nothing open will finish. */
  close(): void {
    this.ended = true;
    this.endCount(false);
    this.own = null;
    this.background = 0;
    this.busy = false;
    this.compacting = false;
    this.live = '';
    this.pending.clear();
    this.notify();
  }
}

export const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
export const list = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.map(record) : [];
export const str = (value: unknown): string => (typeof value === 'string' ? value : '');
export const num = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;
/** A reset time in unix seconds, or ISO, as ISO. */
export function resetIso(value: unknown): string | null {
  const ms = typeof value === 'number' ? value * 1000 : Date.parse(str(value));
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}
