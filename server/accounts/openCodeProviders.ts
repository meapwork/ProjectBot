import { createHash } from 'node:crypto';
import type {
  DetectedLocalServer,
  OpenCodeCustomModel,
  OpenCodeCustomProvider,
  OpenCodeCustomProviderInput,
} from '../../shared/openCodeProviders.js';
import { record } from '../agents/structured/channel.js';
import type { Db } from '../db.js';
import { getSetting, setSetting } from '../store.js';
import type { VaultKey } from '../vault/key.js';
import { AccountError } from './service.js';

const SETTINGS_KEY = 'opencode_custom_providers';
const PROVIDER_ID_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/;
const MODEL_ID_RE = /^[A-Za-z0-9._:/-]{1,120}$/;
const RESERVED_IDS = new Set(['opencode', 'opencode-go']);
const MAX_PROVIDERS = 25;
const MAX_MODELS = 50;
const MAX_KEY_LENGTH = 8_000;

const LOCAL_SERVERS: readonly { id: string; name: string; baseURL: string }[] = [
  { id: 'ollama', name: 'Ollama', baseURL: 'http://127.0.0.1:11434/v1' },
  { id: 'lm-studio', name: 'LM Studio', baseURL: 'http://127.0.0.1:1234/v1' },
  { id: 'vllm', name: 'vLLM', baseURL: 'http://127.0.0.1:8000/v1' },
  { id: 'llama-cpp', name: 'llama.cpp', baseURL: 'http://127.0.0.1:8080/v1' },
];

interface StoredProvider {
  id: string;
  name: string;
  baseURL: string;
  sealedApiKey?: string;
  models: OpenCodeCustomModel[];
}

const about = (id: string) => `opencode_custom_provider|${id}`;

function validateBaseURL(raw: string): string {
  const trimmed = raw.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new AccountError(400, 'Enter a valid http:// or https:// base URL.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new AccountError(400, 'Base URL must use http:// or https://.');
  }
  if (parsed.username || parsed.password) {
    throw new AccountError(400, 'Put credentials in the API key field, not in the URL.');
  }
  return trimmed.replace(/\/+$/, '');
}

function validateModels(models: OpenCodeCustomModel[]): OpenCodeCustomModel[] {
  if (!models.length) {
    throw new AccountError(400, 'Add at least one model ID.');
  }
  if (models.length > MAX_MODELS) {
    throw new AccountError(400, `Add at most ${MAX_MODELS} models per provider.`);
  }
  const seen = new Set<string>();
  return models.map((entry) => {
    const id = entry.id.trim();
    const name = entry.name.trim() || id;
    if (!MODEL_ID_RE.test(id)) {
      throw new AccountError(
        400,
        'Model IDs can contain letters, numbers, dots, dashes, underscores, slashes, and colons only.',
      );
    }
    if (seen.has(id)) {
      throw new AccountError(400, `Duplicate model ID: ${id}`);
    }
    seen.add(id);
    return { id, name: name.slice(0, 120) };
  });
}

function parseOpenAIModels(text: string): OpenCodeCustomModel[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new AccountError(400, 'The endpoint did not return valid JSON.');
  }
  const body = record(parsed);
  const items = Array.isArray(body.data)
    ? body.data
    : Array.isArray(body.models)
      ? body.models
      : Array.isArray(parsed)
        ? parsed
        : [];
  const seen = new Set<string>();
  const models: OpenCodeCustomModel[] = [];
  for (const raw of items) {
    const item = record(raw);
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    if (!id || !MODEL_ID_RE.test(id) || seen.has(id)) continue;
    seen.add(id);
    const name =
      (typeof item.name === 'string' && item.name.trim()) ||
      (typeof item.display_name === 'string' && item.display_name.trim()) ||
      id;
    models.push({ id, name: name.slice(0, 120) });
    if (models.length >= MAX_MODELS) break;
  }
  return models;
}

/** OpenAI-compatible custom providers merged into OpenCode's OPENCODE_CONFIG_CONTENT. */
export class OpenCodeProvidersStore {
  changed?: () => void;

  constructor(
    private readonly db: Db,
    private readonly key: Pick<VaultKey, 'seal' | 'open'>,
  ) {}

  private load(): StoredProvider[] {
    const raw = getSetting<StoredProvider[]>(this.db, SETTINGS_KEY);
    return Array.isArray(raw) ? raw : [];
  }

  private saveAll(next: StoredProvider[]): void {
    setSetting(this.db, SETTINGS_KEY, next);
  }

  list(): OpenCodeCustomProvider[] {
    return this.load()
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
      .map((p) => ({
        id: p.id,
        name: p.name,
        baseURL: p.baseURL,
        hasApiKey: !!p.sealedApiKey,
        models: p.models,
      }));
  }

  mark(): string {
    const items = this.load();
    if (!items.length) return '';
    return `ocp:${createHash('sha256').update(JSON.stringify(items)).digest('hex').slice(0, 12)}`;
  }

  async save(input: OpenCodeCustomProviderInput): Promise<OpenCodeCustomProvider[]> {
    const id = input.id.trim().toLowerCase();
    if (!PROVIDER_ID_RE.test(id)) {
      throw new AccountError(
        400,
        'Provider ID must start with a lowercase letter or digit and use lowercase letters, digits, - or _ only.',
      );
    }
    if (RESERVED_IDS.has(id)) {
      throw new AccountError(400, `${id} is reserved by OpenCode.`);
    }
    const name = input.name.trim() || id;
    const baseURL = validateBaseURL(input.baseURL);
    const models = validateModels(input.models);

    const current = this.load();
    const existing = current.find((p) => p.id === id);
    if (!existing && current.length >= MAX_PROVIDERS) {
      throw new AccountError(400, `You can configure at most ${MAX_PROVIDERS} custom providers.`);
    }

    let sealedApiKey = existing?.sealedApiKey;
    if (input.apiKey === null) {
      sealedApiKey = undefined;
    } else if (typeof input.apiKey === 'string' && input.apiKey.trim().length > 0) {
      if (input.apiKey.length > MAX_KEY_LENGTH) {
        throw new AccountError(400, 'That API key is too long.');
      }
      sealedApiKey = Buffer.from(await this.key.seal(input.apiKey.trim(), about(id))).toString(
        'base64',
      );
    }

    const entry: StoredProvider = {
      id,
      name: name.slice(0, 80),
      baseURL,
      ...(sealedApiKey ? { sealedApiKey } : {}),
      models,
    };
    const next = existing ? current.map((p) => (p.id === id ? entry : p)) : [...current, entry];
    this.saveAll(next);
    this.changed?.();
    return this.list();
  }

  remove(id: string): OpenCodeCustomProvider[] {
    const clean = id.trim().toLowerCase();
    const current = this.load();
    const next = current.filter((p) => p.id !== clean);
    if (next.length !== current.length) {
      this.saveAll(next);
      this.changed?.();
    }
    return this.list();
  }

  /** Fetches an OpenAI-compatible `/models` list from this computer. Keeps stored keys scoped to their saved origin. */
  async loadModels(input: {
    id?: string;
    baseURL: string;
    apiKey?: string;
  }): Promise<{ models: OpenCodeCustomModel[] }> {
    const baseURL = validateBaseURL(input.baseURL);
    const targetOrigin = new URL(baseURL).origin;
    let bearer = input.apiKey?.trim() || '';
    if (!bearer && input.id) {
      const existing = this.load().find((p) => p.id === input.id!.trim().toLowerCase());
      if (existing?.sealedApiKey) {
        if (new URL(existing.baseURL).origin !== targetOrigin) {
          throw new AccountError(
            400,
            'Enter a new API key when loading models from a different server origin.',
          );
        }
        try {
          bearer = await this.key.open(
            Buffer.from(existing.sealedApiKey, 'base64'),
            about(existing.id),
          );
        } catch {
          throw new AccountError(400, 'Could not read the saved API key. Enter it again.');
        }
      }
    }
    let response: Response;
    try {
      response = await fetch(`${baseURL}/models`, {
        headers: {
          Accept: 'application/json',
          ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
        },
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new AccountError(400, 'Could not reach that endpoint to load models.');
    }
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        throw new AccountError(400, 'That endpoint refused the API key.');
      }
      throw new AccountError(400, `That endpoint answered with an error (${response.status}).`);
    }
    const text = await response.text();
    if (text.length > 1_000_000) {
      throw new AccountError(400, 'The endpoint returned a model list that is too large.');
    }
    return { models: parseOpenAIModels(text) };
  }

  /** Probes fixed loopback OpenAI-compatible ports and marks origins already saved. */
  async detectLocal(): Promise<DetectedLocalServer[]> {
    const savedOrigins = new Set(
      this.load()
        .map((p) => {
          try {
            return new URL(p.baseURL).origin;
          } catch {
            return '';
          }
        })
        .filter(Boolean),
    );
    const results = await Promise.all(
      LOCAL_SERVERS.map(async (server): Promise<DetectedLocalServer | null> => {
        try {
          const response = await fetch(`${server.baseURL}/models`, {
            headers: { Accept: 'application/json' },
            redirect: 'error',
            signal: AbortSignal.timeout(1_200),
          });
          if (!response.ok) return null;
          const text = await response.text();
          if (text.length > 1_000_000) return null;
          const models = parseOpenAIModels(text);
          return {
            ...server,
            models,
            saved: savedOrigins.has(new URL(server.baseURL).origin),
          };
        } catch {
          return null;
        }
      }),
    );
    return results.filter((entry): entry is DetectedLocalServer => entry !== null);
  }

  /** Plaintext keys for step log masking only. */
  async secrets(): Promise<string[]> {
    const out: string[] = [];
    for (const p of this.load()) {
      if (!p.sealedApiKey) continue;
      try {
        out.push(await this.key.open(Buffer.from(p.sealedApiKey, 'base64'), about(p.id)));
      } catch {
        // Skip unreadable sealed entries rather than breaking unrelated runs.
      }
    }
    return out;
  }

  /** Merges configured OpenAI-compatible providers into OPENCODE_CONFIG_CONTENT without touching other keys. */
  async mergeEnv(env: Record<string, string>): Promise<Record<string, string>> {
    const items = this.load();
    if (!items.length) return env;
    const base = env.OPENCODE_CONFIG_CONTENT || process.env.OPENCODE_CONFIG_CONTENT || '{}';
    let parsed: Record<string, unknown>;
    try {
      parsed = record(JSON.parse(base));
    } catch {
      parsed = {};
    }
    const providers = { ...record(parsed.provider) };
    for (const p of items) {
      const options: Record<string, unknown> = { baseURL: p.baseURL };
      if (p.sealedApiKey) {
        try {
          options.apiKey = await this.key.open(Buffer.from(p.sealedApiKey, 'base64'), about(p.id));
        } catch {
          // Leave apiKey unset if the key could not be decrypted.
        }
      }
      const models: Record<string, { name: string }> = {};
      for (const m of p.models) models[m.id] = { name: m.name };
      providers[p.id] = {
        npm: '@ai-sdk/openai-compatible',
        name: p.name,
        options,
        models,
      };
    }
    return {
      ...env,
      OPENCODE_CONFIG_CONTENT: JSON.stringify({
        ...parsed,
        provider: providers,
      }),
    };
  }
}
