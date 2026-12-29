// Which models an AI tool offers. Each tool is asked for its own list, on this computer's login. No
// message is sent, so it costs nothing. The last answer is kept, so a form opens with a list at once.

import { TOOL_ORDER } from '../../shared/tools.js';
import type { ToolModel, ToolModels } from '../../shared/models.js';
import { run } from '../accounts/process.js';
import { lines } from '../accounts/probe.js';
import type { Db } from '../db.js';
import { getSetting, setSetting } from '../store.js';
import { processEnv } from './proc.js';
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

const TIMEOUT_MS = 45_000;

/** Asks the tool. Throws with a reason when it gives no list. */
export async function askModels(
  providerId: string,
  env: Record<string, string> = processEnv(),
): Promise<ToolModel[]> {
  const printed = Object.hasOwn(PRINTED, providerId) ? PRINTED[providerId]! : null;
  let models: ToolModel[] | null = null;
  let timedOut: boolean;
  if (printed) {
    const child = await run(printed.args, env, TIMEOUT_MS);
    child.end();
    const result = await child.done;
    timedOut = result.timedOut;
    models = printed.parse(result.stdout);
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
    const child = await run(
      claude ? ['claude', ...CLAUDE_ARGS, '--no-session-persistence'] : ['codex', 'app-server'],
      processEnv(),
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
    if (refused) throw new Error(refused);
  }
  if (!models?.length)
    throw new Error(timedOut ? 'It did not answer in time' : 'It gave no list of models');
  return models;
}

const FRESH_MS = 6 * 60 * 60_000;
const RETRY_MS = 5 * 60_000;
export const MODEL_TOOLS: string[] = [...TOOL_ORDER];

/** Keeps each tool's list, and asks again when it is old. */
export class ModelBook {
  private readonly asking = new Map<string, Promise<ToolModels>>();
  private readonly tried = new Map<string, number>();

  constructor(
    private readonly db: Db,
    private readonly ask: (providerId: string) => Promise<ToolModel[]> = askModels,
    private readonly clock: () => number = Date.now,
  ) {}

  /** The kept list at once, or the first one when there is none. An old one is renewed behind it. */
  async get(providerId: string, refresh = false): Promise<ToolModels> {
    const kept = getSetting<ToolModels>(this.db, key(providerId));
    const now = this.clock();
    const old = !kept?.asOf || now - Date.parse(kept.asOf) > FRESH_MS;
    const waited = now - (this.tried.get(providerId) ?? -Infinity) > RETRY_MS;
    if (!refresh && kept && !(old && waited)) return kept;
    const answer = this.renew(providerId);
    return kept?.models.length && !refresh ? kept : answer;
  }

  private renew(providerId: string): Promise<ToolModels> {
    const running = this.asking.get(providerId);
    if (running) return running;
    this.tried.set(providerId, this.clock());
    const answer = this.ask(providerId)
      .then(
        (models): ToolModels => ({
          models,
          asOf: new Date(this.clock()).toISOString(),
          error: null,
        }),
        (e: unknown): ToolModels => ({
          ...(getSetting<ToolModels>(this.db, key(providerId)) ?? NOTHING),
          error: (e as Error).message.slice(0, 300),
        }),
      )
      .then((next) => {
        setSetting(this.db, key(providerId), next);
        return next;
      })
      .finally(() => this.asking.delete(providerId));
    this.asking.set(providerId, answer);
    return answer;
  }
}

const NOTHING: ToolModels = { models: [], asOf: null, error: null };
const key = (providerId: string): string => `tool-models:${providerId}`;

/** Its logins changed, so the next look asks the tool again. */
export const forgetModels = (db: Db, providerId: string): void =>
  void db.prepare('DELETE FROM settings WHERE key = ?').run(key(providerId));
