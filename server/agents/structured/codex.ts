// Codex through its app server (`codex app-server`): JSON-RPC lines, one thread per connection. Shapes
// follow the schema Codex 0.180 prints itself (`codex app-server generate-json-schema`).

import { asked, codexEdits } from './edits.js';
import type { UsageWindow } from '../../../shared/limits.js';
import { tokensOf } from '../../usage/tokens.js';
import type { BotAsk } from '../../../shared/team.js';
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

export interface CodexThread {
  cwd: string;
  /** The conversation to go on with. */
  resume: string | null;
  model: string | null;
  effort: string | null;
  sandbox: string | null;
  approval: string | null;
  /** Codex keeps it in memory only. */
  apiKey?: string | null;
}

function codexWindows(snapshot: unknown): UsageWindow[] {
  const s = record(snapshot);
  return [s.primary, s.secondary].flatMap((raw) => {
    const w = record(raw);
    const used = num(w.usedPercent);
    const minutes = num(w.windowDurationMins);
    if (used === null || used < 0) return [];
    if (minutes === null || minutes <= 0)
      return [
        { label: 'Limit', windowMinutes: 0, usedPercent: used, resetsAt: resetIso(w.resetsAt) },
      ];
    const label =
      minutes === 300
        ? '5-hour'
        : minutes === 10_080
          ? 'Weekly'
          : minutes % 1440 === 0
            ? `${minutes / 1440}-day`
            : `${Math.round(minutes / 60)}-hour`;
    return [{ label, windowMinutes: minutes, usedPercent: used, resetsAt: resetIso(w.resetsAt) }];
  });
}

function planName(value: unknown): string | undefined {
  const name = str(value).trim();
  return /^[a-z0-9_-]{1,48}$/i.test(name)
    ? name[0]!.toUpperCase() + name.slice(1).replaceAll('_', ' ')
    : undefined;
}

/** The live connection and an idle account check must agree on what each login can still use. */
export function codexUsage(snapshot: unknown) {
  const source = record(snapshot);
  const credits = record(source.credits);
  const accountPlan = planName(source.planType);
  return {
    windows: codexWindows(source),
    ...(accountPlan && { accountPlan }),
    ...(typeof credits.hasCredits === 'boolean' || typeof credits.unlimited === 'boolean'
      ? { creditsAvailable: credits.hasCredits === true || credits.unlimited === true }
      : {}),
  };
}

/** Codex names an error with a word or a one-key object, e.g. "usageLimitExceeded". */
function errorName(info: unknown): string {
  const name = typeof info === 'string' ? info : (Object.keys(record(info))[0] ?? '');
  if (/(Limit|SpendLimit)Exceeded$/.test(name)) return 'rate_limit';
  if (name === 'unauthorized') return 'authentication_failed';
  if (name === 'modelNotFound') return 'model_not_found';
  if (name === 'serverOverloaded' || name === 'internalServerError') return 'overloaded';
  return '';
}

const TOOLS: Record<string, (item: Record<string, unknown>) => string> = {
  commandExecution: (i) => str(i.command),
  fileChange: () => 'file change',
  mcpToolCall: (i) => `${str(i.server)} ${str(i.tool)}`,
  webSearch: () => 'web search',
  imageGeneration: () => 'image',
  collabAgentToolCall: () => 'subagent',
};

/** What its bot is told about a command that went on after its turn. */
function endOf(item: Record<string, unknown>): string {
  const code = num(item.exitCode);
  const output = str(item.aggregatedOutput).trim();
  return [
    `Command: ${str(item.command).slice(0, 500)}`,
    code === null ? '' : `Exit code: ${code}`,
    output && `The end of its output:\n${output.slice(-2000)}`,
  ]
    .filter(Boolean)
    .join('\n');
}

export class CodexProtocol implements Protocol {
  /** Commands of this turn that have not ended, and those that went on after theirs. */
  private readonly commands = new Set<string>();
  private readonly left = new Set<string>();
  private readonly reasoning = new Map<string, boolean>();
  private count = 0;
  private readonly calls = new Map<
    number,
    (result: Record<string, unknown> | null, error: string) => void
  >();
  private readonly requests = new Map<string, { id: unknown; method: string; params: unknown }>();
  private threadId: string | null = null;
  private accountPlan?: string;
  /** Of the whole conversation, at the last count. */
  private total: number | null = null;
  /** The model that Codex moved this turn to by itself. */
  private rerouted = '';
  private turnId: string | null = null;
  /** Why the conversation did not open. */
  private failure: string | null = null;
  /** What was sent before the thread was open. */
  private early: (() => void)[] = [];

  private readonly changes = new Map<string, Record<string, unknown>>();
  private fullAccess: boolean;

  constructor(
    private readonly channel: Channel,
    private readonly write: (message: object) => void,
    private readonly thread: CodexThread,
  ) {
    this.fullAccess = thread.sandbox === 'danger-full-access' && thread.approval === 'never';
  }

  private call(
    method: string,
    params: object,
    then: (result: Record<string, unknown> | null, error: string) => void = () => undefined,
  ): void {
    const id = ++this.count;
    this.calls.set(id, then);
    this.write({ id, method, params });
  }

  start(): void {
    const { cwd, resume, model, sandbox, approval, apiKey } = this.thread;
    this.call(
      'initialize',
      { clientInfo: { name: 'projectbot', title: 'ProjectBot', version: '1.0.0' } },
      (ready, error) => {
        if (!ready) return this.broken(error);
        this.write({ method: 'initialized' });
        if (!apiKey) this.readUsage();
        const options = {
          cwd,
          ...(model ? { model } : {}),
          ...(sandbox ? { sandbox } : {}),
          ...(approval ? { approvalPolicy: approval } : {}),
        };
        const opened = (result: Record<string, unknown> | null, failure: string) => {
          this.threadId = str(record(result?.thread).id) || null;
          if (!this.threadId) {
            this.channel.lost = !!resume;
            return this.broken(failure || 'Codex did not open a conversation');
          }
          this.channel.onConversation(this.threadId);
          for (const later of this.early.splice(0)) later();
        };
        const open = () => {
          if (resume)
            this.call(
              'thread/resume',
              { ...options, threadId: resume, excludeTurns: true },
              opened,
            );
          else this.call('thread/start', options, opened);
        };
        if (!apiKey) return open();
        this.call('account/login/start', { type: 'apiKey', apiKey }, (done, failure) =>
          done ? open() : this.broken(failure || 'Codex did not take the key'),
        );
      },
    );
  }

  /** The conversation will never open: what waits for it fails now, with Codex's own words. */
  private broken(error: string): void {
    this.failure = error || 'Codex did not start';
    for (const waiting of this.early.splice(0)) waiting();
  }

  readUsage(): void {
    this.call('account/rateLimits/read', {}, (result) => this.usage(record(result).rateLimits));
  }

  private usage(snapshot: unknown): void {
    const reading = codexUsage(snapshot);
    if (!reading.windows.length) return;
    if (reading.accountPlan) this.accountPlan = reading.accountPlan;
    this.channel.limits = {
      providerId: 'codex',
      ...reading,
      ...(this.accountPlan && { accountPlan: this.accountPlan }),
      asOf: new Date().toISOString(),
      source: 'Codex',
    };
    const reached = str(record(snapshot).rateLimitReachedType);
    if (reached) {
      const full = reading.windows.find((w) => w.usedPercent >= 100);
      this.channel.limited = { resetsAt: full?.resetsAt ?? null };
    }
  }

  private whenOpen(run: () => void): void {
    const now = () => {
      if (this.failure === null) return run();
      this.channel.compacting = false;
      this.channel.failed('', this.failure);
      this.channel.finished();
    };
    if (this.threadId || this.failure !== null) now();
    else this.early.push(now);
  }

  send(wire: string, text: string, pictures: PictureFile[] = []): void {
    this.whenOpen(() =>
      this.call(
        'turn/start',
        {
          threadId: this.threadId,
          input: [
            { type: 'text', text },
            ...pictures.map((p) => ({ type: 'localImage', path: p.path })),
          ],
          clientUserMessageId: wire,
          ...(this.thread.effort ? { effort: this.thread.effort } : {}),
        },
        (result, error) => {
          if (result) return this.channel.accepted(wire);
          this.channel.failed('', error);
          this.channel.finished([wire]);
        },
      ),
    );
  }

  steer(
    wire: string,
    text: string,
    pictures: PictureFile[],
    done: (accepted: boolean) => void,
  ): void {
    if (!this.threadId || !this.turnId || this.failure !== null) return done(false);
    this.call(
      'turn/steer',
      {
        threadId: this.threadId,
        expectedTurnId: this.turnId,
        clientUserMessageId: wire,
        input: [
          { type: 'text', text },
          ...pictures.map((p) => ({ type: 'localImage', path: p.path })),
        ],
      },
      (result) => done(!!result),
    );
  }

  interrupt(): void {
    if (this.threadId && this.turnId)
      this.call('turn/interrupt', { threadId: this.threadId, turnId: this.turnId });
  }

  compact(): void {
    this.whenOpen(() =>
      this.call('thread/compact/start', { threadId: this.threadId }, (result) => {
        if (!result) this.channel.compacting = false;
      }),
    );
  }

  answer(ask: BotAsk, { allow, answers = {} }: AskAnswer): void {
    const request = this.requests.get(ask.id);
    this.requests.delete(ask.id);
    if (!request) return;
    const params = record(request.params);
    let result: object;
    if (request.method === 'item/tool/requestUserInput')
      result = {
        answers: Object.fromEntries(
          ask.questions.map((q) => [q.id, { answers: answers[q.id] ? [answers[q.id]] : [] }]),
        ),
      };
    else if (request.method === 'item/permissions/requestApproval')
      result = { permissions: allow ? params.permissions : {}, scope: 'turn' };
    else if (request.method === 'mcpServer/elicitation/request')
      result = allow ? { action: 'accept', content: {} } : { action: 'decline' };
    else result = { decision: allow ? 'accept' : 'decline' };
    this.write({ id: request.id, result });
  }

  refreshPermissions(level: PermissionLevel): void {
    this.fullAccess = level === 'full';
    if (!this.fullAccess) return;
    for (const ask of this.channel.asks) {
      if (ask.kind === 'approval') this.channel.answer(ask.id, { allow: true });
    }
  }

  receive(m: Record<string, unknown>): void {
    const method = str(m.method);
    if (!method) {
      const done = this.calls.get(num(m.id) ?? -1);
      this.calls.delete(num(m.id) ?? -1);
      done?.(m.error ? null : record(m.result), str(record(m.error).message));
      return;
    }
    const params = record(m.params);
    if (m.id !== undefined) return this.asks(m.id, method, params);
    // Its question about them names no file. A subagent asks too.
    if (method === 'item/started' || method === 'item/completed') {
      const item = record(params.item);
      if (item.type === 'fileChange')
        if (method === 'item/started') this.changes.set(str(item.id), item);
        else this.changes.delete(str(item.id));
    }
    // Subagent threads share the connection.
    if (params.threadId !== undefined && this.threadId && params.threadId !== this.threadId) return;
    const channel = this.channel;
    switch (method) {
      case 'turn/started':
        this.turnId = str(record(params.turn).id);
        this.rerouted = '';
        this.reasoning.clear();
        channel.began();
        channel.accepted();
        return;
      case 'turn/plan/updated':
        if (this.turnId && params.turnId === this.turnId) channel.plan(params.plan, 'step');
        return;
      case 'item/agentMessage/delta':
        channel.live += str(params.delta);
        return;
      case 'item/reasoning/summaryPartAdded': {
        const id = str(params.itemId);
        if (id && this.reasoning.get(id)) channel.thought(id, '\n\n', true);
        return;
      }
      case 'item/reasoning/summaryTextDelta': {
        const id = str(params.itemId);
        const delta = str(params.delta);
        if (!id || !delta) return;
        this.reasoning.set(id, true);
        channel.thought(id, delta, true);
        return;
      }
      case 'item/started': {
        const item = record(params.item);
        if (item.type === 'reasoning') {
          const id = str(item.id);
          const summary = Array.isArray(item.summary)
            ? item.summary.map(str).filter(Boolean).join('\n\n')
            : '';
          // Only the public summary belongs in the timeline. Ignore raw content and text deltas.
          if (id) {
            this.reasoning.set(id, !!summary);
            channel.thought(id, summary, false);
          }
          return;
        }
        const tool = TOOLS[str(item.type)];
        if (tool)
          channel.used(tool(item).slice(0, 200), item.type === 'commandExecution', str(item.type), {
            id: str(item.id),
            label: tool(item),
          });
        if (item.type === 'agentMessage') channel.live = '';
        if (item.type === 'commandExecution') this.commands.add(str(item.id));
        return;
      }
      case 'item/completed': {
        const item = record(params.item);
        if (item.type === 'reasoning') {
          const id = str(item.id);
          const summary = Array.isArray(item.summary)
            ? item.summary.map(str).filter(Boolean).join('\n\n')
            : '';
          if (id) {
            if (summary) channel.thought(id, summary, false);
            channel.thoughtDone(id);
            this.reasoning.delete(id);
          }
          return;
        }
        if (!this.left.has(str(item.id)) && Object.hasOwn(TOOLS, str(item.type))) {
          if (item.type === 'commandExecution' && typeof item.exitCode === 'number')
            channel.toolOutcome(
              item.exitCode === 0 && item.status !== 'failed' ? 'completed' : 'failed',
              str(item.id),
              str(item.aggregatedOutput) || `Exit code ${item.exitCode}`,
            );
          else channel.toolOutcome(item.status, str(item.id), str(record(item.error).message));
        }
        if (item.type === 'agentMessage' && str(item.text).trim())
          channel.wrote(str(item.text).trim());
        channel.edited(codexEdits(item));
        if (item.type === 'contextCompaction') channel.compacted();
        this.commands.delete(str(item.id));
        if (this.left.delete(str(item.id))) {
          channel.background = this.left.size;
          channel.happened({ ended: endOf(item) });
        }
        return;
      }
      case 'thread/compacted':
        if (channel.compacting) channel.compacted();
        return;
      case 'thread/tokenUsage/updated': {
        const usage = record(params.tokenUsage);
        const used = num(record(usage.last).totalTokens);
        const window = num(usage.modelContextWindow);
        if (used !== null && window) channel.context = { used, window };
        // Told again without a new request, the total stays. On resuming it tells the last request once more.
        const total = num(record(usage.total).totalTokens);
        const tokens = tokensOf(usage.last);
        if (this.turnId && total !== this.total)
          channel.counts(tokens && this.rerouted ? { ...tokens, ran: [this.rerouted] } : tokens);
        this.total = total;
        return;
      }
      // Codex gave the rest of the turn to another model.
      case 'model/rerouted':
        this.rerouted = str(params.toModel);
        return;
      case 'account/updated':
        this.accountPlan = planName(params.planType);
        if (channel.limits)
          channel.limits = { ...channel.limits, accountPlan: this.accountPlan ?? null };
        return;
      case 'account/rateLimits/updated':
        return this.usage(params.rateLimits);
      case 'serverRequest/resolved':
        for (const [key, r] of this.requests)
          if (r.id === params.requestId) {
            this.requests.delete(key);
            channel.withdrawn(key);
          }
        return;
      case 'error': {
        if (params.willRetry === true) return;
        const error = record(params.error);
        channel.failed(errorName(error.codexErrorInfo), str(error.message) || 'Codex failed');
        return;
      }
      case 'turn/completed': {
        for (const id of this.reasoning.keys()) channel.thoughtDone(id);
        this.reasoning.clear();
        const turn = record(params.turn);
        const error = record(turn.error);
        if (turn.status === 'failed')
          channel.failed(errorName(error.codexErrorInfo), str(error.message) || 'Codex failed');
        if (turn.status === 'interrupted') {
          const open = channel.open();
          if (open) open.interrupted = true;
        }
        this.turnId = null;
        // Codex does not tell its model when one of these ends.
        if (turn.status === 'completed') for (const id of this.commands) this.left.add(id);
        this.commands.clear();
        channel.background = this.left.size;
        if (channel.compacting && !channel.open()) channel.compacting = false;
        channel.finished();
        return;
      }
    }
  }

  private asks(id: unknown, method: string, params: Record<string, unknown>): void {
    const key = `codex-${String(id)}`;
    const ask = (
      title: string,
      detail: string,
      questions: BotAsk['questions'] = [],
      files?: BotAsk['files'],
    ) => {
      const botAsk: BotAsk = {
        id: key,
        kind: questions.length ? 'question' : 'approval',
        title,
        detail: detail.slice(0, 4000),
        questions,
        ...(files?.length ? { files } : {}),
      };
      this.requests.set(key, { id, method, params });
      if (!questions.length && this.fullAccess) {
        this.answer(botAsk, { allow: true });
        return;
      }
      this.channel.ask(
        botAsk,
        method === 'item/commandExecution/requestApproval' &&
          !!this.turnId &&
          params.turnId === this.turnId &&
          !!this.threadId &&
          params.threadId === this.threadId &&
          !!str(params.command).trim() &&
          !params.networkApprovalContext &&
          !params.additionalPermissions &&
          this.thread.sandbox !== 'read-only',
      );
    };
    const reason = str(params.reason);
    switch (method) {
      case 'item/commandExecution/requestApproval':
        return ask('Run a command', [str(params.command), reason].filter(Boolean).join('\n\n'));
      case 'item/fileChange/requestApproval': {
        const root = str(params.grantRoot);
        const files = asked(
          codexEdits({ ...this.changes.get(str(params.itemId)), status: 'completed' }),
        );
        const words = [
          root && `It may then change everything in ${root} until this session ends.`,
          reason,
          !files.length && 'Codex did not say which files.',
        ];
        return ask('Change files', words.filter(Boolean).join('\n\n'), [], files);
      }
      case 'item/permissions/requestApproval':
        return ask('More access', [reason, JSON.stringify(params.permissions, null, 1)].join('\n'));
      case 'item/tool/requestUserInput': {
        const questions = list(params.questions).map((q) => ({
          id: str(q.id),
          question: str(q.question),
          options: list(q.options).map((o) => ({
            label: str(o.label),
            description: str(o.description),
          })),
          several: false,
        }));
        return ask(questions[0]?.question ?? 'A question', '', questions);
      }
      case 'mcpServer/elicitation/request':
        // A form would need its own fields; without them the only honest answer is no.
        if (Object.keys(record(record(params.requestedSchema).properties)).length) break;
        return ask(`${str(params.serverName) || 'A connected service'} asks`, str(params.message));
    }
    if (method === 'mcpServer/elicitation/request')
      this.write({ id, result: { action: 'decline' } });
    else this.write({ id, error: { code: -32601, message: 'Not supported by ProjectBot' } });
  }
}
