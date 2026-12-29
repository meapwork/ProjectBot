// CLIs that speak the Agent Client Protocol (agentclientprotocol.com): JSON-RPC lines, one conversation
// per process. Checked with Grok 1.0.116, Antigravity 1.6.4 and OpenCode 1.19.0.

import { tokensOf } from '../../usage/tokens.js';
import { acpEdits, asked, type FileEdit, wantedEdits } from './edits.js';
import { readFileSync } from 'node:fs';
import type { BotAsk } from '../../../shared/team.js';
import { type AcpRules, decide, describe, filesOf, mcpCall, opensGiven } from './acpPolicy.js';
import {
  type PictureFile,
  type AskAnswer,
  type Channel,
  list,
  num,
  type Protocol,
  record,
  str,
} from './channel.js';

export interface AcpSettings extends AcpRules {
  /** The conversation to go on with. */
  resume: string | null;
  /** Set in the protocol; null when the command line does it, or for the CLI's own. */
  model: string | null;
  effort: string | null;
  /** The mode that carries the bot's rules, for OpenCode. Without it nothing is sent. */
  mode?: string | null;
  /** This app's tools. */
  board: { url: string; token: string } | null;
  /** The servers the owner connected (docs/TOOL-SERVERS.md), and their names. */
  tools?: object[];
  toolNames?: string[];
  /** How to sign in with the API key in its environment. Without it the login of its folder counts. */
  signIn?: string | undefined;
}
type Result = Record<string, unknown> | null;

const REFUSED =
  '(ProjectBot: that was not allowed. Do not try another way to do the same. Go on without it, and say in your answer what you could not do.)';
/** Waiting a moment does not help against these. */
const USED_UP = /usage limit|limit reached|quota|insufficient|credits?\b|billing|payment required/i;
const EXECUTOR = /^⚠ agent executor error:\s*([\s\S]+)/m;
/** How long a CLI may go on trying by itself after another error. */
const TRYING_MS = 60_000;
/** The protocol's code for "sign in first". */
const AUTH_REQUIRED = -32000;

/** These CLIs call a command that failed "completed", and say its exit code where only they do. */
function exitCode(u: Record<string, unknown>): number | null {
  const raw = record(u.rawOutput);
  // Grok, OpenCode, Antigravity.
  const said = /^Command exited with code (-?\d+)/.exec(str(raw.output))?.[1];
  return num(raw.exit_code) ?? num(record(raw.metadata).exit) ?? (said ? Number(said) : null);
}

/** What a tool said, in the shapes these CLIs send it. */
function outputOf(u: Record<string, unknown>): string {
  const said = list(u.content)
    .map((c) => str(record(c.content).text))
    .filter(Boolean)
    .join('\n');
  const raw = record(u.rawOutput);
  return said || str(u.rawOutput) || str(raw.error) || str(raw.output) || str(raw.message);
}

export class AcpProtocol implements Protocol {
  private count = 0;
  private readonly calls = new Map<number, (result: Result, error: string, code: number) => void>();
  private readonly requests = new Map<
    string,
    { id: unknown; options: Record<string, unknown>[] }
  >();
  private sessionId: string | null = null;
  private takesPictures = false;
  private failure: { kind: string; text: string } | null = null;
  private early: (() => void)[] = [];
  /** What it writes now, up to the next tool or the end. */
  private text = '';
  private part = '';
  /** Something was refused, and it has written nothing since. */
  private refused = '';
  private window: number | null = null;
  private readonly seen = new Set<string>();
  /** What each tool was called with: OpenCode leaves that out of its question. */
  private readonly inputs = new Map<string, unknown>();

  /** Why the turn under way was given up, until the CLI has let go of it. */
  private gaveUp: { usedUp: boolean; text: string } | null = null;
  private trying: NodeJS.Timeout | null = null;

  /** The turn that Grok began by itself. */
  private own = '';

  constructor(
    private readonly channel: Channel,
    private readonly write: (message: object) => void,
    private readonly settings: AcpSettings,
  ) {}

  private send_(message: object): void {
    this.write({ jsonrpc: '2.0', ...message });
  }
  private call(
    method: string,
    params: object,
    then: (result: Result, error: string, code: number) => void = () => undefined,
  ): void {
    const id = ++this.count;
    this.calls.set(id, then);
    this.send_({ id, method, params });
  }

  start(): void {
    const { cwd, resume, board } = this.settings;
    this.call(
      'initialize',
      {
        protocolVersion: 1,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: 'projectbot', title: 'ProjectBot', version: '1.0.0' },
      },
      (ready, error, code) => {
        if (!ready) return this.broken(error, code);
        this.readWindow(record(record(ready._meta).modelState));
        const can = record(ready.agentCapabilities);
        this.takesPictures = record(can.promptCapabilities).image === true;
        const options = {
          cwd,
          mcpServers: [
            ...(board
              ? [
                  {
                    type: 'http',
                    name: 'projectbot',
                    url: board.url,
                    headers: [{ name: 'Authorization', value: `Bearer ${board.token}` }],
                  },
                ]
              : []),
            ...(this.settings.tools ?? []),
          ],
        };
        const opened = (result: Result, failure: string, failed: number) => {
          const id = str(result?.sessionId) || (result && resume);
          if (!result || !id) {
            this.channel.lost = !!resume;
            return this.broken(failure || 'It did not open a conversation', failed);
          }
          this.readWindow(record(result.models));
          this.choose(id, result, () => {
            if (this.failure) return this.giveUp();
            this.sessionId = id;
            this.channel.onConversation(id);
            for (const later of this.early.splice(0)) later();
          });
        };
        const open = () => {
          if (!resume) return this.call('session/new', options, opened);
          // Loading repeats the whole conversation first; until it has opened, nothing is listened to.
          const how = record(can.sessionCapabilities).resume ? 'session/resume' : 'session/load';
          this.call(how, { ...options, sessionId: resume }, opened);
        };
        const { signIn } = this.settings;
        if (!signIn) return open();
        this.call('authenticate', { methodId: signIn }, (done, failure, failed) =>
          done ? open() : this.broken(failure || 'It did not take the key', failed),
        );
      },
    );
  }

  /** Its model and effort, where the command line has no option for them. */
  private choose(sessionId: string, opened: Record<string, unknown>, then: () => void): void {
    const { model, effort, mode } = this.settings;
    const option = (category: string) =>
      list(opened.configOptions).find((o) => o.category === category);
    const thinking = option('thought_level');
    // A conversation from the terminal comes back in the mode it had there.
    const setMode = () => {
      if (!mode || option('mode')?.currentValue === mode) return then();
      this.call(
        'session/set_config_option',
        { sessionId, configId: 'mode', value: mode },
        (done, error) => {
          if (!done)
            this.failure = { kind: '', text: error || 'It did not take the rules for this bot' };
          then();
        },
      );
    };
    const setEffort = () => {
      if (!effort || !thinking) return setMode();
      const configId = str(thinking.id);
      this.call('session/set_config_option', { sessionId, configId, value: effort }, setMode);
    };
    if (!model || record(opened.models).currentModelId === model) return setEffort();
    const chosen = opened.models ? null : option('model');
    if (chosen?.currentValue === model) return setEffort();
    const [how, params] = chosen
      ? ['session/set_config_option', { sessionId, configId: str(chosen.id), value: model }]
      : ['session/set_model', { sessionId, modelId: model }];
    this.call(how as string, params as object, (done, error) => {
      if (done) return setEffort();
      this.failure = { kind: 'model_not_found', text: error || `It has no model ${model}` };
      this.giveUp();
    });
  }

  /** The conversation will never open: what waits for it fails now, with the CLI's own words. */
  private broken(error: string, code: number): void {
    this.failure =
      code === AUTH_REQUIRED
        ? { kind: 'authentication_failed', text: error || 'It is not signed in' }
        : { kind: '', text: error || 'It did not start' };
    this.giveUp();
  }
  private giveUp(): void {
    for (const waiting of this.early.splice(0)) waiting();
  }

  private whenOpen(run: () => void): void {
    const now = () => {
      if (!this.failure) return run();
      this.channel.compacting = false;
      this.channel.failed(this.failure.kind, this.failure.text);
      this.channel.finished();
    };
    if (this.sessionId || this.failure) now();
    else this.early.push(now);
  }

  send(wire: string, text: string, pictures: PictureFile[] = []): void {
    this.whenOpen(() => {
      this.channel.accepted(wire);
      this.prompt(wire, text, true, pictures);
    });
  }

  /**
   * An error of its provider that the CLI tries to get over by itself. OpenCode says nothing about it in the
   * protocol and waits as long as the provider asks, which is hours when a limit is used up.
   */
  troubled(text: string): void {
    const turn = this.channel.open();
    if (turn?.state !== 'running' || this.gaveUp) return;
    const giveUp = (usedUp: boolean) => {
      this.calm();
      this.gaveUp = { usedUp, text };
      this.interrupt();
    };
    if (USED_UP.test(text)) return giveUp(true);
    this.trying ??= setTimeout(() => giveUp(false), TRYING_MS).unref();
  }
  private calm(): void {
    if (this.trying) clearTimeout(this.trying);
    this.trying = null;
  }

  private prompt(wire: string, text: string, first: boolean, pictures: PictureFile[] = []): void {
    this.inputs.clear();
    this.refused = '';
    this.text = '';
    // The text names the files, for a tool that takes no pictures.
    const images = this.takesPictures
      ? pictures.map((p) => ({
          type: 'image',
          mimeType: p.type,
          data: readFileSync(p.path, 'base64'),
        }))
      : [];
    this.call(
      'session/prompt',
      { sessionId: this.sessionId, prompt: [{ type: 'text', text }, ...images] },
      (result, error, code) => {
        // Antigravity ends such a turn as if it were done, with the error as its last words.
        const broke = result && EXECUTOR.exec(this.text);
        if (broke) this.text = this.text.slice(0, broke.index);
        this.flush();
        this.calm();
        const channel = this.channel;
        const { gaveUp } = this;
        this.gaveUp = null;
        if (gaveUp && !channel.open()?.interrupted) {
          if (gaveUp.usedUp) channel.limited = { resetsAt: null };
          channel.failed('', gaveUp.text);
          return channel.finished([wire]);
        }
        if (broke) {
          if (USED_UP.test(broke[1]!)) channel.limited = { resetsAt: null };
          channel.failed('', broke[1]!.trim().slice(0, 500));
          return channel.finished([wire]);
        }
        if (!result) {
          channel.failed(
            code === AUTH_REQUIRED ? 'authentication_failed' : '',
            error || 'It failed',
          );
          return channel.finished([wire]);
        }
        const meta = record(result._meta);
        this.channel.counts(tokensOf(result.usage) ?? tokensOf(meta.usage));
        const used = num(meta.totalTokens);
        if (used !== null && this.window) channel.context = { used, window: this.window };
        const stop = str(result.stopReason);
        const stopped = channel.open()?.interrupted;
        // After a refusal these CLIs end the turn without a word. Whoever asked needs an answer.
        if (this.refused && !stopped) {
          if (first) return this.prompt(wire, REFUSED, false);
          channel.wrote(`It stopped, because this was not allowed: ${this.refused}`);
        } else if (stop === 'cancelled' && !stopped) {
          const open = channel.open();
          if (open) open.interrupted = true;
        } else if (stop === 'refusal') channel.failed('', 'Its model declined to go on');
        else if (stop.startsWith('max_') && !channel.open()?.answer)
          channel.failed('', 'It reached the limit for one turn');
        channel.finished([wire]);
      },
    );
  }

  /** What it wrote so far is complete. */
  private flush(): void {
    const text = this.text.trim();
    this.text = '';
    if (!text) return;
    this.refused = '';
    this.channel.wrote(text);
  }

  interrupt(): void {
    if (this.sessionId)
      this.send_({ method: 'session/cancel', params: { sessionId: this.sessionId } });
  }

  compact(): void {
    this.whenOpen(() =>
      this.call(
        'session/prompt',
        { sessionId: this.sessionId, prompt: [{ type: 'text', text: '/compact' }] },
        (result) => {
          this.text = '';
          this.channel.live = '';
          if (result) this.channel.compacted();
          else this.channel.compacting = false;
        },
      ),
    );
  }

  answer(ask: BotAsk, { allow }: AskAnswer): void {
    const request = this.requests.get(ask.id);
    this.requests.delete(ask.id);
    if (!request) return;
    if (!allow) this.refused = `${ask.title}: ${ask.detail}`.slice(0, 300);
    this.reply(request.id, request.options, allow);
  }
  private reply(id: unknown, options: Record<string, unknown>[], allow: boolean): void {
    // Only this once: "always" would be a rule of the CLI's own.
    const option = options.find((o) => o.kind === (allow ? 'allow_once' : 'reject_once'));
    this.send_({
      id,
      result: {
        outcome: option
          ? { outcome: 'selected', optionId: option.optionId }
          : { outcome: 'cancelled' },
      },
    });
  }

  receive(m: Record<string, unknown>): void {
    const method = str(m.method);
    if (!method) {
      const id = num(m.id) ?? -1;
      const done = this.calls.get(id);
      this.calls.delete(id);
      const error = record(m.error);
      done?.(m.error ? null : record(m.result), reason(error), num(error.code) ?? 0);
      return;
    }
    const params = record(m.params);
    // Their ids start at 0, and may be text.
    if (m.id !== undefined) {
      if (method === 'session/request_permission') return this.asks(m.id, params);
      return this.send_({ id: m.id, error: { code: -32601, message: 'Not supported' } });
    }
    // Grok's own notice, also when it makes room by itself in the middle of work.
    // Grok starts a turn by itself when something it left running has ended.
    if (method === '_x.ai/queue/changed' && params.sessionId === this.sessionId) {
      const prompt = str(params.runningPromptId);
      if (!prompt || this.channel.open() || this.channel.compacting) return;
      this.own = prompt;
      this.text = '';
      this.refused = '';
      return this.channel.began();
    }
    if (method === '_x.ai/session_notification' && params.sessionId === this.sessionId) {
      const u = record(params.update);
      if (u.sessionUpdate === 'background_tasks')
        this.channel.background = list(u.tasks).filter((t) => t.status === 'running').length;
      if (u.sessionUpdate === 'turn_completed' && this.own && u.prompt_id === this.own) {
        this.own = '';
        this.flush();
        if (this.refused)
          this.channel.wrote(`It stopped, because this was not allowed: ${this.refused}`);
        return this.channel.finished();
      }
      if (u.sessionUpdate !== 'auto_compact_completed') return;
      const used = num(u.tokens_after);
      if (used && this.window) this.channel.context = { used, window: this.window };
      if (!this.channel.compacting) this.channel.compacted();
      return;
    }
    if (method === 'session/update' && this.sessionId && params.sessionId === this.sessionId)
      this.update(record(params.update));
  }

  private update(u: Record<string, unknown>): void {
    this.calm();
    const channel = this.channel;
    switch (u.sessionUpdate) {
      case 'agent_message_chunk': {
        const piece = str(record(u.content).text);
        const part = str(u.messageId);
        if (part !== this.part && this.text.trim()) this.text += '\n\n';
        this.part = part;
        this.text += piece;
        if (!channel.compacting) channel.live = this.text.trimStart();
        return;
      }
      case 'tool_call':
      case 'tool_call_update': {
        this.flush();
        // Grok gives a readable title only with the first update.
        const id = str(u.toolCallId);
        if (
          (u.status === 'in_progress' && u.rawInput != null) ||
          Object.keys(record(u.rawInput)).length
        )
          this.inputs.set(id, u.rawInput);
        const failed = u.status === 'failed' || (u.status === 'completed' && !!exitCode(u));
        channel.toolOutcome(failed ? 'failed' : u.status, id, failed ? outputOf(u) : '');
        if (u.status === 'completed') channel.edited(acpEdits(u, this.inputs.get(id)));
        if (!u.kind) return;
        const { title, detail } = describe(u);
        const command = title === 'Run a command';
        const label = command ? detail : str(u.title) || title;
        // OpenCode says what the command is only after it said that there is one.
        if (this.seen.has(id)) return channel.named(id, label);
        this.seen.add(id);
        channel.used(
          (command ? detail : str(u.title) || title).slice(0, 200),
          command || u.kind === 'execute',
          str(u.kind),
          { id, label },
        );
        return;
      }
      case 'usage_update': {
        const used = num(u.used);
        const window = num(u.size);
        if (used && window) channel.context = { used, window };
        return;
      }
    }
  }

  private asks(id: unknown, params: Record<string, unknown>): void {
    const call = record(params.toolCall);
    const options = list(params.options);
    // Only for the words: the rules look at the question itself.
    const known = Object.keys(record(call.rawInput)).length
      ? call
      : { ...call, rawInput: this.inputs.get(str(call.toolCallId)) };
    const { title, detail } = describe(known, this.settings.toolNames);
    const verdict = !this.sessionId
      ? 'reject'
      : opensGiven(call, (file) => this.channel.wasGiven(file))
        ? 'allow'
        : decide(call, this.settings);
    if (verdict !== 'ask') {
      if (verdict === 'reject') {
        this.flush();
        this.refused = `${title}: ${detail}`.slice(0, 300);
        this.channel.print(`\r\n[not allowed] ${this.refused}\r\n`);
      }
      return this.reply(id, options, verdict === 'allow');
    }
    const key = `acp-${String(id)}`;
    this.requests.set(key, { id, options });
    const files =
      str(known.kind) === 'edit' && !mcpCall(known)
        ? asked(this.wanted(known), filesOf(known))
        : [];
    this.channel.ask({
      id: key,
      kind: 'approval',
      title,
      detail: files.length ? '' : detail.slice(0, 4000),
      questions: [],
      ...(files.length ? { files } : {}),
    });
  }

  private wanted(call: Record<string, unknown>): FileEdit[] {
    const shown = acpEdits(call, null);
    return shown.length ? shown : wantedEdits(record(call.rawInput));
  }

  /** Grok says how much fits with each model, and how much is used with each answer. */
  private readWindow(models: Record<string, unknown>): void {
    const now = list(models.availableModels).find((m) => m.modelId === models.currentModelId);
    this.window = num(record(now?._meta).totalContextTokens) ?? this.window;
  }
}

/** The message, and what the CLI adds to it where that says more. */
function reason(error: Record<string, unknown>): string {
  const data = error.data;
  const more =
    typeof data === 'string' ? data : str(record(data).message) || str(record(data).details);
  return [str(error.message), more].filter(Boolean).join(': ').slice(0, 1000);
}
