// What a structured connection to a CLI is doing, whichever CLI it is. The protocol files translate
// one CLI's messages into calls on this class; the team service and the supervisor only read it.

import path from 'node:path';
import type { FileEdit } from './edits.js';
import type { GivenFile } from '../../team/messageFiles.js';
import { isSecretPath, keptThought, maskStep } from '../../team/steps.js';
import { randomUUID } from 'node:crypto';
import type { ProviderLimits } from '../../../shared/limits.js';
import type {
  BotAsk,
  ContextFill,
  LiveProgress,
  LiveStep,
  LiveTask,
  PublicReply,
} from '../../../shared/team.js';
import type { PermissionLevel } from '../../../shared/types.js';
import { type Counted, sum } from '../../usage/tokens.js';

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

// Only these phrases can appear while the CLI is working. Its own tool titles can contain secrets.
const actions = new Map([
  ['command', 'Running a command'],
  ['file read', 'Reading a file'],
  ['file edit', 'Editing a file'],
  ['file write', 'Writing a file'],
  ['file search', 'Searching files'],
  ['file delete', 'Deleting a file'],
  ['search', 'Searching'],
  ['web search', 'Searching the web'],
  ['web fetch', 'Reading a web page'],
  ['MCP tool', 'Using a connected tool'],
  ['image generation', 'Creating an image'],
  ['subagent', 'Calling a subagent'],
]);

type Progress = LiveProgress;
export type StepKind = 'tool' | 'thinking';

interface RawLiveStep {
  id: string;
  kind: StepKind;
  action: string;
  step: Step;
  status: 'started' | 'completed' | 'failed';
}

interface LiveTrack {
  tasks?: LiveTask[];
  startedAt: string;
  count: number;
  recent: RawLiveStep[];
}

/** One tool or thinking step it took. As the CLI said it: masked before it is shown or kept. */
export interface Step {
  id: string;
  kind?: StepKind;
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
  /** Direct chats only. A provider turn may cover several owner messages. */
  replies?: {
    messageId: number;
    pending: (PublicReply & { messageId: number })[];
    last?: string;
  };
  error: { kind: string; text: string } | null;
  /** It wrote something or used a tool. */
  acted: boolean;
  interrupted: boolean;
  /** Stop or terminal Escape came from here. A provider can also interrupt a turn on its own. */
  stopRequested: boolean;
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
  /** Injects a follow-up owner message into the active turn without interrupting it. */
  readyToSteer?(): boolean;
  steer?(
    wire: string,
    text: string,
    pictures: PictureFile[],
    done: (accepted: boolean) => void,
    received: () => void,
  ): void;
  interrupt(): void;
  compact(): void;
  answer(ask: BotAsk, answer: AskAnswer): void;
  refreshPermissions?(level: PermissionLevel): void;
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
const MAX_LIVE_STEPS = 40;
const LIVE_DETAIL_LIMIT = 180;
const LIVE_THOUGHT_LIMIT = 1_500;
const LIVE_ERROR_LIMIT = 400;
/** Of one label and of one output, before they are masked and cut. */
const MAX_STEP_TEXT = 20_000;

function liveDetail(action: string, label: string, secrets: string[]): string | undefined {
  if (!label) return undefined;
  if (isSecretPath(label)) return '(a file for passwords or keys)';
  const [first = '', ...rest] = maskStep(label, secrets).trim().split('\n');
  const trimmed = first.trim();
  if (!trimmed || trimmed.toLowerCase() === action.toLowerCase()) return undefined;
  return trimmed.length > LIVE_DETAIL_LIMIT || rest.length
    ? `${trimmed.slice(0, LIVE_DETAIL_LIMIT)} …`
    : trimmed;
}

function liveError(label: string, error: string | null, secrets: string[]): string | undefined {
  if (!error || isSecretPath(label)) return undefined;
  const masked = maskStep(error, secrets)
    .replace(/^[ \t]+at .*(?:\n|$)/gm, '')
    .trim();
  if (!masked) return undefined;
  return masked.length > LIVE_ERROR_LIMIT ? `${masked.slice(0, LIVE_ERROR_LIMIT)}…` : masked;
}
export interface PictureFile {
  path: string;
  type: string;
}
const pathKey = (file: string) => {
  const full = path.resolve(file);
  return process.platform === 'win32' ? full.toLowerCase() : full;
};

export class Channel {
  private readonly turns = new Map<string, ChannelTurn & { wire: string; wires: string[] }>();
  private readonly pending = new Map<string, { ask: BotAsk; ownerId: string }>();
  // One direct request only. A CLI may reuse both session and request ids.
  private commands?: {
    turn: ChannelTurn;
    eligible: () => boolean;
    saved?: () => boolean;
    paused?: boolean;
    savedGrant?: boolean;
    approval?: string;
  };
  private protocol!: Protocol;
  private pendingSteer?: () => void;
  private given = new Set<string>();
  /** The turn that the CLI began by itself. */
  private own: Pick<
    ChannelTurn,
    'answer' | 'error' | 'acted' | 'edits' | 'commands' | 'steps'
  > | null = null;
  private heard: Later[] = [];
  /** Tokens of the turn under way, and those of turns that ended. Null: a turn without a count. */
  private counting: Counted | null = null;
  private counted: (Counted | null)[] = [];
  /** How many commands or subagents it left running. */
  background = 0;
  /** A turn is under way, one of ours or one the CLI began by itself. */
  busy = false;
  compacting = false;
  /** How many compactions finished, so a caller can tell a new one. */
  compactions = 0;
  private draft = '';
  private draftFor?: number;

  /** A message that started before the next owner input stays there until its last delta. */
  get live(): string {
    return this.draft;
  }
  set live(text: string) {
    if (!text) this.draftFor = undefined;
    else if (!this.draft) this.draftFor = this.open()?.replies?.messageId;
    this.draft = text;
  }
  get writingFor(): number | undefined {
    return this.draftFor ?? this.open()?.replies?.messageId;
  }
  /** Bot secrets kept in memory only so live steps mask them; null while pending or unreadable (fail-closed). */
  private secrets: string[] | null = [];
  private readingSecrets?: Promise<string[]>;
  private readonly progressByTurn = new WeakMap<Step[], LiveTrack>();
  private readonly liveSteps = new WeakMap<Step, RawLiveStep>();
  private readonly updates = new WeakMap<Step[], NonNullable<LiveProgress['updates']>>();

  /** Supplies the bot's vault and env secrets for masking live thinking and tool details. */
  setSecrets(secrets: string[] | null): void {
    this.readingSecrets = undefined;
    this.secrets = secrets;
  }

  get waitingForSecrets(): boolean {
    return !!this.readingSecrets;
  }

  /** Fail-closed until the bot's secrets load; unreadable secrets keep live steps at fixed labels only. */
  awaitSecrets(pending: Promise<string[]>): void {
    this.readingSecrets = pending;
    this.secrets = null;
    const ready = (list: string[] | null) => {
      if (this.readingSecrets !== pending) return;
      this.setSecrets(list);
      this.notify();
    };
    void pending.then(ready, () => ready(null));
  }

  /** Keep the last public text visible between tools until the next reply starts streaming. */
  get update(): string {
    const turn = this.own ?? this.open();
    if (!turn || this.secrets === null || !this.progressByTurn.has(turn.steps)) return '';
    const latest = this.updates.get(turn.steps)?.at(-1);
    return latest ? keptThought(latest.text, this.secrets, 4000) : '';
  }

  get writing(): string {
    return this.live && this.secrets !== null ? maskStep(this.live, this.secrets).slice(-4000) : '';
  }

  /** Only complete public text comes through here. Wait for the masking keys before storing it. */
  publicReplies(turn: ChannelTurn): (PublicReply & { messageId: number })[] {
    const { secrets } = this;
    if (!turn.replies || secrets === null) return [];
    return turn.replies.pending.map((reply) => ({
      ...reply,
      text: maskStep(reply.text, secrets).slice(-8_000),
    }));
  }

  get progress(): Progress | undefined {
    const turn = this.own ?? this.open();
    if (!turn || this.ended || this.compacting) return;
    const track = this.progressByTurn.get(turn.steps);
    if (!track) return;
    const { secrets } = this;
    const recent: LiveStep[] = track.recent.map((row) => {
      if (row.kind === 'thinking') {
        const detail =
          secrets !== null ? keptThought(row.step.label, secrets, LIVE_THOUGHT_LIMIT) : '';
        return {
          id: row.id,
          kind: 'thinking',
          action: 'Thinking',
          ...(detail ? { detail } : {}),
          status: row.status,
        };
      }
      const detail = secrets !== null ? liveDetail(row.action, row.step.label, secrets) : undefined;
      const error =
        secrets !== null && row.status === 'failed'
          ? liveError(row.step.label, row.step.error, secrets)
          : undefined;
      return {
        id: row.id,
        kind: 'tool',
        action: row.action,
        ...(detail ? { detail } : {}),
        status: row.status,
        ...(error ? { error } : {}),
      };
    });
    const tasks =
      secrets === null
        ? []
        : track.tasks?.flatMap(({ text, state }) => {
            const label = keptThought(text, secrets, 240);
            return label ? [{ text: label, state }] : [];
          });
    if (!tasks?.length && !recent.length && !track.count) return;
    const updates =
      secrets === null
        ? []
        : this.updates.get(turn.steps)?.flatMap(({ after, text }) => {
            if (after < track.count - recent.length) return [];
            const masked = keptThought(text, secrets, 4000);
            return masked ? [{ after, text: masked }] : [];
          });
    return {
      startedAt: track.startedAt,
      count: track.count,
      recent,
      ...(updates?.length && { updates }),
      ...(tasks?.length && { tasks }),
    };
  }

  /** Providers replace the whole checklist. It belongs only to this live turn and is never a tool call. */
  plan(value: unknown, field: 'step' | 'content'): void {
    const turn = this.own ?? this.open();
    if (!turn || this.compacting || !Array.isArray(value)) return;
    const tasks: LiveTask[] = [];
    for (const entry of value.slice(0, 40)) {
      const item = record(entry);
      const text = str(item[field]).trim();
      if (!text || text.length > MAX_STEP_TEXT) continue;
      const status = item.status;
      const state =
        status === 'completed'
          ? 'done'
          : status === 'in_progress' || status === 'inProgress'
            ? 'active'
            : status === 'pending'
              ? 'pending'
              : null;
      if (state) tasks.push({ text, state });
    }
    if (!value.length || tasks.length) this.trackOf(turn.steps).tasks = tasks;
  }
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
  spent(): (Counted | null)[] {
    return this.counted.splice(0);
  }

  get asks(): BotAsk[] {
    return Array.from(this.pending.values(), ({ ask }) => ask);
  }

  /** CLI request IDs can repeat. A reply from a stale tab must expire with its card. */
  get ownerAsks(): BotAsk[] {
    return Array.from(this.pending.values(), ({ ask, ownerId }) => ({ ...ask, id: ownerId }));
  }

  answerOwner(ownerId: string, answer: AskAnswer): boolean {
    for (const [id, pending] of this.pending)
      if (pending.ownerId === ownerId) return this.answer(id, answer);
    return false;
  }

  turn(ref: string): ChannelTurn | null {
    return this.turns.get(ref) ?? null;
  }

  /** `given`: every file it was handed in this conversation, those of this message included. */
  send(
    ref: string,
    text: string,
    files: GivenFile[] = [],
    given = files,
    allowCommands?: () => boolean,
    saved?: () => boolean,
    messageId?: number,
  ): void {
    if (this.ended) throw new Error('Its connection has closed');
    const wire = randomUUID();
    const turn: ChannelTurn & { wire: string; wires: string[] } = {
      ref,
      wire,
      wires: [wire],
      ...(messageId && { replies: { messageId, pending: [] } }),
      state: 'sent',
      answer: null,
      error: null,
      acted: false,
      interrupted: false,
      stopRequested: false,
      edits: [],
      commands: false,
      steps: [],
      activities: new Set(),
    };
    this.turns.set(ref, turn);
    this.commands =
      allowCommands && !this.own && this.open() === turn
        ? { turn, eligible: allowCommands, saved }
        : undefined;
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

  get canSteer(): boolean {
    return (
      !this.ended &&
      !this.compacting &&
      !this.pending.size &&
      !this.pendingSteer &&
      !this.own &&
      !this.open()?.interrupted &&
      typeof this.protocol?.steer === 'function' &&
      (this.protocol.readyToSteer?.() ?? true)
    );
  }

  /** A lost receipt is not a refusal. Sending it again could repeat a command. */
  steer(
    text: string,
    files: GivenFile[] = [],
    given = files,
    messageId?: number,
  ): Promise<boolean | 'unknown'> {
    const active = this.open() as (ChannelTurn & { wire: string; wires: string[] }) | null;
    if (!this.canSteer || active?.state !== 'running') return Promise.resolve(false);
    const wire = randomUUID();
    return new Promise<boolean | 'unknown'>((resolve) => {
      let settled = false;
      const done = (accepted: boolean | 'unknown') => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        delete this.pendingSteer;
        if (accepted === true) {
          active.wires.push(wire);
          if (active.replies && messageId) {
            // The previous reply is complete. It cannot answer a message that just arrived.
            active.replies.messageId = messageId;
            delete active.replies.last;
            active.answer = null;
          }
          this.print(`\r\n> ${text}\r\n`);
          for (const f of given) this.given.add(pathKey(f.path));
          this.notify();
        }
        resolve(accepted);
      };
      this.pendingSteer = () => done('unknown');
      const timeout = setTimeout(this.pendingSteer, 12_000).unref();
      try {
        this.protocol.steer!(
          wire,
          text,
          files.flatMap((f) => (f.picture ? [{ path: f.path, type: f.picture }] : [])),
          done,
          () => clearTimeout(timeout),
        );
      } catch {
        done(false);
      }
    });
  }

  endSteer(): void {
    this.pendingSteer?.();
  }

  interrupt(): void {
    const open = this.open();
    if (open) {
      open.stopRequested = true;
      open.interrupted = true;
    }
    this.endSteer();
    this.commands = undefined;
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
    const ask = this.pending.get(id)?.ask;
    if (!ask) return false;
    this.pending.delete(id);
    if (!answer.allow && this.commands) {
      this.commands.paused = true;
      delete this.commands.approval;
      delete this.commands.savedGrant;
    }
    this.protocol.answer(ask, answer);
    this.notify();
    return true;
  }

  /** Applies a permission level change to a live connection, releasing asks it now allows. */
  refreshPermissions(level: PermissionLevel): void {
    this.protocol?.refreshPermissions?.(level);
    this.notify();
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
    const turn = wire ? [...this.turns.values()].find((t) => t.wires.includes(wire)) : this.open();
    if (turn?.state === 'sent') turn.state = 'running';
  }

  /** The CLI says what a request or a whole turn used. */
  counts(tokens: Counted | null): void {
    this.counting = sum([this.counting, tokens]);
  }
  private endCount(acted: boolean): void {
    if (this.counting || acted) this.counted.push(this.counting);
    this.counting = null;
  }

  private finishOpenThoughts(steps: Step[]): void {
    const track = this.progressByTurn.get(steps);
    if (!track) return;
    for (const row of track.recent) {
      if (row.kind === 'thinking' && row.status === 'started') row.status = 'completed';
    }
  }

  private trackOf(steps: Step[]): LiveTrack {
    let track = this.progressByTurn.get(steps);
    if (!track) {
      track = { startedAt: new Date().toISOString(), count: 0, recent: [] };
      this.progressByTurn.set(steps, track);
    }
    return track;
  }

  /** Model thinking or reasoning text streamed during a turn. Does not count as mutating work (`acted`). */
  thought(id: string, text: string, append = true): void {
    if (this.compacting) return;
    const turn = this.own ?? this.open();
    if (!turn) return;
    const key = id || `thought-${turn.steps.length + 1}`;
    let entry = turn.steps.find((s) => s.id === key && s.kind === 'thinking');
    if (!entry) {
      entry = this.addStep(turn.steps, {
        id: key,
        kind: 'thinking',
        label: '',
        failed: false,
        error: null,
      });
    }
    if (append) entry.label = (entry.label + text).slice(0, MAX_STEP_TEXT);
    else if (text.trim()) entry.label = text.slice(0, MAX_STEP_TEXT);
    if (!this.liveSteps.has(entry)) {
      this.finishOpenThoughts(turn.steps);
      const track = this.trackOf(turn.steps);
      const row: RawLiveStep = {
        id: key,
        kind: 'thinking',
        action: 'Thinking',
        step: entry,
        status: 'started',
      };
      this.liveSteps.set(entry, row);
      track.count++;
      track.recent = [...track.recent.slice(-(MAX_LIVE_STEPS - 1)), row];
    }
  }

  /** Marks a streaming thinking step complete; drops empty placeholder thoughts. */
  thoughtDone(id: string): void {
    const turn = this.own ?? this.open();
    if (!turn || !id) return;
    const idx = turn.steps.findIndex((s) => s.id === id && s.kind === 'thinking');
    if (idx < 0) return;
    const entry = turn.steps[idx]!;
    const row = this.liveSteps.get(entry);
    if (!entry.label.trim()) {
      turn.steps.splice(idx, 1);
      const track = this.progressByTurn.get(turn.steps);
      if (track && row) {
        const at = track.recent.indexOf(row);
        if (at >= 0) {
          track.recent.splice(at, 1);
          track.count = Math.max(0, track.count - 1);
        }
      }
      return;
    }
    if (row) row.status = 'completed';
  }

  wrote(text: string): void {
    const direct = this.own ? null : this.open();
    const turn = this.own ?? direct;
    const replies = direct?.replies;
    const earlier = replies && this.draftFor !== undefined && this.draftFor !== replies.messageId;
    if (replies) {
      delete replies.last;
      // These are chat messages. Only the separate live activity list has a rolling window.
      if (text.trim()) {
        const id = randomUUID();
        replies.pending.push({
          id,
          messageId: this.draftFor ?? replies.messageId,
          text,
          at: new Date().toISOString(),
        });
        if (!earlier) replies.last = id;
      }
    }
    if (turn) this.finishOpenThoughts(turn.steps);
    if (
      turn &&
      this.live.trim() &&
      this.live.trim() === text.trim() &&
      text.length <= MAX_STEP_TEXT
    ) {
      const updates = this.updates.get(turn.steps) ?? [];
      const after = this.progressByTurn.get(turn.steps)?.count ?? 0;
      if (updates.at(-1)?.text !== text)
        this.updates.set(turn.steps, [...updates.slice(-4), { after, text }]);
    }
    this.live = '';
    if (turn) {
      turn.answer = earlier ? null : text;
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
      this.finishOpenThoughts(turn.steps);
      turn.acted = true;
      turn.commands ||= command;
      const label = (step?.label || tool).slice(0, MAX_STEP_TEXT);
      const known = step?.id
        ? turn.steps.find((s) => s.id === step.id && s.kind !== 'thinking')
        : undefined;
      const entry =
        known ??
        this.addStep(turn.steps, { id: step?.id ?? '', label, failed: false, error: null });
      entry.label = label;
      const activity = command ? 'command' : (activities.get(kind) ?? 'tool call');
      sent?.activities.add(activity);
      if (!this.liveSteps.has(entry)) {
        const track = this.trackOf(turn.steps);
        const row: RawLiveStep = {
          id: entry.id || `step-${track.count + 1}`,
          kind: 'tool',
          action: actions.get(activity) ?? 'Using a tool',
          step: entry,
          status: entry.failed ? 'failed' : 'started',
        };
        this.liveSteps.set(entry, row);
        track.count++;
        track.recent = [...track.recent.slice(-(MAX_LIVE_STEPS - 1)), row];
      }
    }
    this.print(`\r\n[${tool}]\r\n`);
  }

  /** What a step was about, when that is only known later. */
  named(id: string, label: string): void {
    const step = (this.own ?? this.open())?.steps.find((s) => s.id === id && s.kind !== 'thinking');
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
    const known = id ? steps?.find((s) => s.id === id && s.kind !== 'thinking') : undefined;
    const row = known && this.liveSteps.get(known);
    if (row && (status === 'completed' || status === 'failed') && !known?.failed)
      row.status = status;
    if (steps && id && status === 'failed') {
      const step = known ?? this.addStep(steps, { id, label: '', failed: true, error: null });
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
    if (turn && edits.length) turn.acted = true;
    if (turn && turn.edits.length < MAX_EDITS) turn.edits.push(...edits);
  }

  failed(kind: string, text: string): void {
    const turn = this.own ?? this.open();
    if (turn) turn.error = { kind, text };
    this.print(`\r\n${text}\r\n`);
  }

  /** A cancellation may arrive between the last public text delta and the complete message. */
  private keepPartialReply(): void {
    const turn = this.open();
    if (!this.own && turn?.interrupted && this.live.trim()) {
      if (turn.replies) {
        this.wrote(this.live.trim());
        return;
      }
      turn.answer = this.secrets === null ? null : maskStep(this.live, this.secrets).trim();
      turn.acted = true;
    }
  }

  /** The CLI ended a turn. `wires`: whose, when it says so. */
  finished(wires?: string[]): void {
    this.busy = false;
    this.keepPartialReply();
    this.live = '';
    this.commands = undefined;
    this.pending.clear();
    const mine = [...this.turns.values()].filter((t) => t.state !== 'done');
    const { own } = this;
    this.own = null;
    let over = wires
      ? mine.filter((t) => t.wires.some((w) => wires.includes(w)))
      : mine.slice(0, 1);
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
    if (over.length) this.endSteer();
    this.endCount(own?.acted || over.some((t) => t.acted));
  }

  /** The owner handed it this file, so opening it needs no question. */
  wasGiven(file: string): boolean {
    return path.isAbsolute(file) && this.given.has(pathKey(file));
  }

  get commandApproval(): string | undefined {
    return this.commands?.approval;
  }

  private commandTurn() {
    const active = this.commands;
    if (
      !active ||
      this.own ||
      this.compacting ||
      this.ended ||
      active.turn.interrupted ||
      active.turn !== this.open() ||
      !active.eligible()
    ) {
      this.commands = undefined;
      return;
    }
    return active;
  }

  /** A fresh choice binds the click to the exact pending question, even across restarts. */
  approveCommands(token: string, allow: boolean, save?: () => void): boolean {
    if (!allow) {
      if (save || !this.commands?.approval || this.commands.approval !== token) return false;
      this.commands.paused = true;
      delete this.commands.approval;
      delete this.commands.savedGrant;
      this.notify();
      return true;
    }
    const active = this.commandTurn();
    if (!active || !token || !this.asks.some((a) => a.commandChoice === token)) return false;
    // Check this exact pending choice before changing a persistent rule.
    save?.();
    active.approval = token;
    active.paused = false;
    active.savedGrant = !!save;
    this.answerCommands();
    return true;
  }

  private answerCommands(): void {
    const active = this.commands;
    if (!active?.approval) return;
    for (const ask of this.asks) {
      if (!ask.commandChoice || this.pending.get(ask.id)?.ask !== ask) continue;
      if (this.commandTurn() !== active || !active.approval) break;
      this.answer(ask.id, { allow: true });
    }
  }

  private savedCommands() {
    const active = this.commandTurn();
    if (active?.approval && !active.savedGrant) return active;
    if (active && !active.paused && active.saved?.()) {
      active.approval ??= randomUUID();
      active.savedGrant = true;
    } else if (active?.savedGrant) {
      delete active.approval;
      delete active.savedGrant;
    }
    return active;
  }

  /** A settings change can release commands already waiting. Ask again still wins this turn. */
  refreshCommands(): void {
    if (!this.commands?.savedGrant && !this.asks.some((ask) => ask.commandChoice)) return;
    this.savedCommands();
    this.answerCommands();
    this.notify();
  }

  /** Only the protocol adapter can identify a command. Never infer one from a display name. */
  ask(ask: BotAsk, command = false): void {
    const turn = this.open();
    if (turn) turn.acted = true;
    const active = command && ask.kind === 'approval' ? this.savedCommands() : undefined;
    if (active?.approval) {
      this.pending.delete(ask.id);
      this.protocol.answer(ask, { allow: true });
      return;
    }
    this.pending.set(ask.id, {
      ask: active ? { ...ask, commandChoice: randomUUID() } : ask,
      ownerId: randomUUID(),
    });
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
    this.endSteer();
    this.keepPartialReply();
    this.ended = true;
    this.commands = undefined;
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
