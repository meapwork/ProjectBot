// Which models an AI tool offers. Each login has its own list. No
// message is sent, so it costs nothing. The last answer is kept, so a form opens with a list at once.

import { TOOL_ORDER } from '../../shared/tools.js';
import { namedModels, type ToolModel, type ToolModels } from '../../shared/models.js';
import { run, type Running } from '../accounts/process.js';
import { readMuse } from '../accounts/muse.js';
import { lines } from '../accounts/probe.js';
import type { Db } from '../db.js';
import { deleteSetting, getSetting, setSetting } from '../store.js';
import { processEnv } from './proc.js';
import { VALID_MODEL_ID } from './providers.js';
import { list, record, str } from './structured/channel.js';
import { CLAUDE_ARGS } from './structured/claude.js';

type Message = Record<string, unknown>;

/** `null` while the answer is not there yet. */
export function claudeModels(m: Message): ToolModel[] | null {
  const response = record(m.response);
  if (m.type !== 'control_response' || response.request_id !== 'models') return null;
  return list(record(response.response).models).flatMap((model) => {
    const id = str(model.value);
    if (!id) return [];
    const description = str(model.description);
    return [
      {
        id,
        // "Default (recommended)" says nothing; its description starts with the model's name.
        label: (id === 'default' && description.split(' · ')[0]) || str(model.displayName) || id,
        description: description || null,
        efforts: model.supportsEffort === true ? words(model.supportedEffortLevels) : [],
        isDefault: id === 'default',
        ...(str(model.resolvedModel) && { fullName: str(model.resolvedModel) }),
      },
    ];
  });
}

export function codexModels(result: unknown): ToolModel[] {
  return list(record(result).data).flatMap((model) => {
    const id = str(model.model) || str(model.id);
    if (!id || model.hidden === true) return [];
    return [
      {
        id,
        label: str(model.displayName) || id,
        description: str(model.description) || null,
        efforts: words(list(model.supportedReasoningEfforts).map((e) => e.reasoningEffort)),
        isDefault: model.isDefault === true,
      },
    ];
  });
}

const words = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];

const plain = (
  id: string,
  label: string,
  efforts: string[] = [],
  isDefault = false,
): ToolModel => ({
  id,
  label,
  description: null,
  efforts,
  isDefault,
});

const GROK_EFFORTS = ['low', 'medium', 'high'];

/** `  * grok-4.7 (default)` */
export const grokModels = (text: string): ToolModel[] =>
  [...text.matchAll(/^\s*[*-]\s+([\w.:-]+)(\s+\(default\))?\s*$/gm)].map((m) =>
    plain(m[1]!, m[1]!, GROK_EFFORTS, !!m[2]),
  );

/** `gemini-4-neon-high<tab>Gemini Neon (High)`: the effort is part of the model. */
export const antigravityModels = (text: string): ToolModel[] =>
  [...text.matchAll(/^([\w.:-]+)\t+(.+?)\s*$/gm)].map((m) => plain(m[1]!, m[2]!));

/** `opencode/claude-opus-5-6`, one per line. */
export const openCodeModels = (text: string): ToolModel[] =>
  [...text.matchAll(/^([\w.-]+\/[\w./:@-]+)\s*$/gm)].map((m) => plain(m[1]!, m[1]!));

const PRINTED: Record<string, { args: string[]; parse: (text: string) => ToolModel[] }> = {
  grok: { args: ['grok', 'models'], parse: grokModels },
  antigravity: { args: ['agy', 'models'], parse: antigravityModels },
  opencode: { args: ['opencode', 'models'], parse: openCodeModels },
};

const ACP_MODEL_ARGS: Record<string, string[]> = {
  muse: ['muse', 'acp', '--no-session-log'],
  copilot: ['copilot', '--acp', '--no-auto-update'],
  cline: ['cline', '--acp'],
  devin: ['devin', 'acp'],
  mistral: ['vibe-acp'],
};

/** Parses ACP `session/new` models from either `result.models.availableModels` or `result.configOptions`. */
export function acpModels(result: unknown): ToolModel[] {
  const res = record(result);
  const models = record(res.models);
  const current = str(models.currentModelId);
  const legacy = list(models.availableModels).flatMap((raw) => {
    const id = str(raw.modelId);
    if (!id) return [];
    const name = str(raw.name) || id;
    return [plain(id, name, [], id === current)];
  });
  if (legacy.length) return legacy;

  const options = list(res.configOptions);
  const modelOpt =
    options.find((opt) => str(opt.category) === 'model') ??
    options.find((opt) => str(opt.id) === 'model');
  if (!modelOpt) return [];
  const effortOpt =
    options.find((opt) => str(opt.category) === 'thought_level') ??
    options.find((opt) => str(opt.id) === 'effort' || str(opt.id) === 'reasoning_effort');
  const efforts = effortOpt
    ? list(effortOpt.options)
        .map((o) => str(o.value) || str(o.id))
        .filter(Boolean)
    : [];
  const currentVal = str(modelOpt.currentValue);
  return list(modelOpt.options).flatMap((raw) => {
    const id = str(raw.value) || str(raw.id);
    if (!id) return [];
    const name = str(raw.name) || id;
    const description = str(raw.description) || null;
    return [{ id, label: name, description, efforts, isDefault: id === currentVal }];
  });
}

const TIMEOUT_MS = 45_000;

type Start = (argv: string[], timeout: number, read?: (chunk: string) => void) => Promise<Running>;

/** Muse ACP can list only the session's startup model. Ask the login's own MSP catalog first. */
async function museCatalog(start: Start): Promise<ToolModel[]> {
  const catalog = await readMuse('model/list', start);
  const models = new Map<string, ToolModel>();
  for (const row of catalog.providerId === 'meta' ? list(catalog.models) : []) {
    const model = str(row.modelId);
    if (row.providerId !== 'meta' || row.hidden === true || !VALID_MODEL_ID.test(model)) continue;
    // ACP has no startup effort flag. Only advertise choices the chat can apply.
    models.set(model, {
      ...plain(model, str(row.displayLabel) || model, [], row.isDefault === true),
      description: str(row.description) || null,
    });
  }
  // A bundled list can label a choice, but it tells us nothing about this login's access.
  const current =
    catalog.source === undefined ||
    catalog.source === 'providerCatalog' ||
    catalog.source === 'configCatalog';
  if (current && models.size > 1) return [...models.values()];

  const child = await start(['muse', 'exec', '--list-models'], 15_000);
  child.end();
  const { stdout, code } = await child.done;
  const available = current ? models : new Map<string, ToolModel>();
  if (code === 0) {
    for (const line of stdout.split(/\r?\n/)) {
      const id = line.trim();
      if (/^muse-[\w.-]{1,155}$/.test(id)) available.set(id, models.get(id) ?? plain(id, id));
    }
  }
  return [...available.values()];
}

/** Asks the tool. Throws with a reason when it gives no list. */
export async function askModels(
  providerId: string,
  start: Start = (args, ms, read) => run(args, processEnv(), ms, read),
): Promise<ToolModel[]> {
  if (providerId === 'muse') {
    const catalog = await museCatalog(start);
    if (catalog.length) return catalog;
    // Older versions may support only ACP.
  }
  const printed = Object.hasOwn(PRINTED, providerId) ? PRINTED[providerId]! : null;
  const acpArgs = Object.hasOwn(ACP_MODEL_ARGS, providerId) ? ACP_MODEL_ARGS[providerId]! : null;
  let models: ToolModel[] | null = null;
  let timedOut: boolean;
  if (printed) {
    const child = await start(printed.args, TIMEOUT_MS);
    child.end();
    const result = await child.done;
    timedOut = result.timedOut;
    models = printed.parse(result.stdout);
  } else if (acpArgs) {
    let refused = '';
    const read = lines((m) => {
      if (m.id === 1) {
        if (m.error) {
          refused = str(record(m.error).message) || 'refused';
          child.kill();
          return;
        }
        child.write(
          JSON.stringify({
            jsonrpc: '2.0',
            id: 2,
            method: 'session/new',
            params: { cwd: process.cwd(), mcpServers: [] },
          }),
        );
      } else if (m.id === 2) {
        if (m.error) refused = str(record(m.error).message) || 'refused';
        else models = acpModels(m.result);
        child.kill();
      }
    });
    const child = await start(acpArgs, providerId === 'muse' ? 15_000 : TIMEOUT_MS, read);
    child.write(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: 1,
          clientCapabilities: {},
          clientInfo: { name: 'projectbot', version: '1.0.0' },
        },
      }),
    );
    timedOut = (await child.done).timedOut;
    if (refused) throw new Error('The tool refused to list its models.');
  } else {
    const claude = providerId === 'claude';
    let refused = '';
    const read = lines((m) => {
      if (claude) models ??= claudeModels(m);
      else if (m.id === 1) {
        child.write(JSON.stringify({ method: 'initialized' }));
        child.write(JSON.stringify({ id: 2, method: 'model/list', params: { limit: 100 } }));
      } else if (m.id === 2) {
        refused = str(record(m.error).message);
        models = codexModels(m.result);
      }
      if (models) child.kill();
    });
    const child = await start(
      claude ? ['claude', ...CLAUDE_ARGS, '--no-session-persistence'] : ['codex', 'app-server'],
      TIMEOUT_MS,
      read,
    );
    child.write(
      JSON.stringify(
        claude
          ? { type: 'control_request', request_id: 'models', request: { subtype: 'initialize' } }
          : {
              id: 1,
              method: 'initialize',
              params: {
                clientInfo: { name: 'projectbot', title: 'ProjectBot', version: '1.0.0' },
              },
            },
      ),
    );
    timedOut = (await child.done).timedOut;
    if (refused) throw new Error('The tool refused to list its models.');
  }
  if (!models?.length)
    throw new Error(timedOut ? 'It did not answer in time' : 'It gave no list of models');
  return models;
}

const FRESH_MS = 6 * 60 * 60_000;
const RETRY_MS = 5 * 60_000;
export const MODEL_TOOLS: string[] = [...TOOL_ORDER];

type Login = number | null;
// Earlier Muse lists could come from a shared data folder or just the startup session.
const key = (provider: string, login: Login) =>
  `tool-models:${provider}:${login ?? 0}${provider === 'muse' ? ':profile' : ''}`;
const NOTHING: ToolModels = { models: [], asOf: null, error: null };
const CHANGED: ToolModels = { ...NOTHING, error: 'The login changed. Check its models again.' };

/** Keep the list for each login. Several forms can ask at once, including for a large pool. */
export class ModelBook {
  private readonly known = new Map<string, ToolModels | null>();
  private readonly asking = new Map<string, Promise<ToolModels>>();
  private readonly tried = new Map<string, number>();
  private readonly waiting: (() => void)[] = [];
  private active = 0;
  private stopped = false;

  constructor(
    private readonly db: Db,
    private readonly ask: (providerId: string, login: Login) => Promise<ToolModel[]> = (
      providerId,
    ) => askModels(providerId),
    private readonly clock: () => number = Date.now,
  ) {}

  private kept(provider: string, login: Login) {
    const id = key(provider, login);
    if (!this.known.has(id)) this.known.set(id, getSetting<ToolModels>(this.db, id));
    return this.known.get(id) ?? null;
  }

  private fresh(list: ToolModels | null) {
    return !!list?.asOf && this.clock() - Date.parse(list.asOf) <= FRESH_MS;
  }

  /** Read only cached evidence at dispatch. A custom model absent from all lists stays usable. */
  matching(provider: string, logins: Login[], model: string, effort?: string | null) {
    const matches = new Set<Login>();
    const exact = new Set<Login>();
    const unknown = new Set<Login>();
    for (const login of logins) {
      const list = this.kept(provider, login);
      if (!this.fresh(list)) {
        unknown.add(login);
        continue;
      }
      const offered = list?.models.find((m) => m.id === model || m.fullName === model);
      if (!offered) continue;
      matches.add(login);
      if (effort && offered.efforts.includes(effort)) exact.add(login);
    }
    if (exact.size) return new Set([...exact, ...unknown]);
    if (matches.size) return new Set([...matches, ...unknown]);
    return null;
  }

  /** The kept list at once, or the first one when there is none. An old one is renewed behind it. */
  async get(provider: string, refresh = false, login: Login = null): Promise<ToolModels> {
    if (this.stopped) return CHANGED;
    const kept = this.kept(provider, login);
    const id = key(provider, login);
    const waited = this.clock() - (this.tried.get(id) ?? -Infinity) > RETRY_MS;
    if (!refresh && kept && (this.fresh(kept) || !waited))
      return this.asking.has(id) ? { ...kept, pending: true } : kept;
    const answer = this.renew(provider, login);
    return kept?.models.length && !refresh ? { ...kept, pending: true } : answer;
  }

  /** A routine can be first to use a pool, before anyone opens a picker. */
  prepare(provider: string, logins: Login[], refresh = false): Promise<void> | undefined {
    if (this.stopped) return;
    const pending: Promise<ToolModels>[] = [];
    for (const login of logins) {
      const id = key(provider, login);
      const running = this.asking.get(id);
      if (running) pending.push(running);
      else if (
        refresh ||
        (!this.fresh(this.kept(provider, login)) &&
          this.clock() - (this.tried.get(id) ?? -Infinity) > RETRY_MS)
      )
        pending.push(this.renew(provider, login));
    }
    if (pending.length) return Promise.all(pending).then(() => undefined);
  }

  /** Only the picker may use partial answers. Dispatch needs a complete ranking. */
  private async preview(answers: Promise<void>) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([answers, new Promise<void>((done) => (timer = setTimeout(done, 1200)))]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Return the first answers promptly. Recheck membership before showing any of them. */
  async pool(provider: string, members: () => Login[], refresh = false): Promise<ToolModels> {
    const logins = members();
    if (!logins.length) return { ...NOTHING, error: 'No account in this pool is ready.' };
    const pendingReads = this.prepare(provider, logins, refresh);
    if (pendingReads) await this.preview(pendingReads);
    if (this.stopped) return CHANGED;
    const current = members();
    const pending = current.some(
      (id) => this.asking.has(key(provider, id)) || !logins.includes(id),
    );
    const lists = current
      .flatMap((id) => this.kept(provider, id) ?? [])
      .map((list) => ({ ...list, models: namedModels(list.models) }));
    const models = new Map<string, ToolModel>();
    // Choosing a concrete model must not save "whatever this login defaults to" on another plan.
    const defaults = lists.map((list) => list.models.find((m) => m.isDefault));
    const first = defaults[0];
    const sameDefault =
      !pending &&
      current.length === lists.length &&
      defaults.every(
        (m) => m?.id === first?.id && m?.fullName === first?.fullName && m?.label === first?.label,
      );
    let asOf: string | null = null;
    for (const list of lists) {
      if (list.asOf && (!asOf || list.asOf < asOf)) asOf = list.asOf;
      for (const item of list.models) {
        const existing = models.get(item.id);
        if (existing) {
          existing.efforts = [...new Set([...existing.efforts, ...item.efforts])];
        } else {
          models.set(item.id, { ...item, isDefault: sameDefault && item.id === first?.id });
        }
      }
    }
    const error = models.size || pending ? null : (lists[0]?.error ?? 'No models were listed.');
    return { models: [...models.values()], asOf, error, ...(pending && { pending }) };
  }

  /** Claude Code runs the short name "haiku" on Sonnet in plan mode (PM-1930). */
  async fullName(provider: string, model: string, login: Login = null): Promise<string> {
    if (provider !== 'claude' || model !== 'haiku') return model;
    const of = (answer: ToolModels) => answer.models.find((m) => m.id === model)?.fullName;
    return (
      of(await this.get(provider, false, login)) ??
      of(await this.get(provider, true, login)) ??
      model
    );
  }

  /** After a CLI update retain the last list for display, but ask again on next use. */
  expire(provider: string, logins: Login[]) {
    for (const login of logins) {
      const id = key(provider, login);
      const kept = this.kept(provider, login);
      this.asking.delete(id);
      this.tried.delete(id);
      if (!kept) continue;
      const stale = { ...kept, asOf: null };
      this.known.set(id, stale);
      setSetting(this.db, id, stale);
    }
  }

  /** A late reply from a previous login must never replace the new login's list. */
  forget(provider: string, login: Login) {
    const id = key(provider, login);
    this.asking.delete(id);
    this.tried.delete(id);
    this.known.delete(id);
    deleteSetting(this.db, id);
  }

  stop() {
    this.stopped = true;
    this.asking.clear();
  }

  private renew(provider: string, login: Login): Promise<ToolModels> {
    const id = key(provider, login);
    const running = this.asking.get(id);
    if (running) return running;
    this.tried.set(id, this.clock());
    const current = () => this.asking.get(id) === answer;
    const read = async (): Promise<ToolModels> => {
      if (this.active >= 3) await new Promise<void>((go) => this.waiting.push(go));
      else this.active++;
      try {
        if (!current()) return CHANGED;
        let next: ToolModels;
        try {
          const models = await this.ask(provider, login);
          next = { models, asOf: new Date(this.clock()).toISOString(), error: null };
        } catch (error) {
          if (!current()) return CHANGED;
          next = {
            ...(this.kept(provider, login) ?? NOTHING),
            error: (error as Error).message.slice(0, 300),
          };
        }
        if (!current()) return CHANGED;
        setSetting(this.db, id, next);
        this.known.set(id, next);
        return next;
      } finally {
        if (current()) this.asking.delete(id);
        const go = this.waiting.shift();
        if (go) go();
        else this.active--;
      }
    };
    const answer = Promise.resolve().then(read);
    this.asking.set(id, answer);
    return answer;
  }
}
