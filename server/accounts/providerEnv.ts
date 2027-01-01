import { createHash } from 'node:crypto';
import {
  isEnvProvider,
  type EnvProviderId,
  type ProviderEnvEntry,
  type ProviderEnvInput,
} from '../../shared/providerEnv.js';
import type { Db } from '../db.js';
import { getSetting, setSetting } from '../store.js';
import type { VaultKey } from '../vault/key.js';
import { AccountError } from './service.js';

const SETTINGS_KEY = 'provider_env';
const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const MAX_VALUE = 16_000;

/** Variables owned by the OS, this app, or login home isolation. */
const RESERVED_EXACT = new Set([
  'PATH',
  'PATHEXT',
  'HOME',
  'HOMEDRIVE',
  'HOMEPATH',
  'USERPROFILE',
  'APPDATA',
  'LOCALAPPDATA',
  'PROGRAMDATA',
  'SYSTEMROOT',
  'WINDIR',
  'COMSPEC',
  'SHELL',
  'TEMP',
  'TMP',
  'TMPDIR',
  'PORT',
  'HOST',
  'TERM',
  'PSMODULEPATH',
  'BASH_ENV',
  'ENV',
  'IFS',
  'NODE_OPTIONS',
  'GH_TOKEN',
  'GH_CONFIG_DIR',
  'GIT_CEILING_DIRECTORIES',
  'OPENCODE_CONFIG_CONTENT',
  'CLAUDE_CONFIG_DIR',
  'CODEX_HOME',
  'GROK_HOME',
  'ANTIGRAVITY_HOME',
  'XDG_CONFIG_HOME',
  'XDG_DATA_HOME',
  'XDG_CACHE_HOME',
  'XDG_STATE_HOME',
]);

const RESERVED_PREFIXES = [
  'PM_',
  'PB_',
  'PROJECTBOT_',
  'PROJECTMANAGER_',
  'LD_',
  'DYLD_',
  'GIT_AUTHOR_',
  'GIT_COMMITTER_',
];

interface StoredVar {
  secret: boolean;
  value?: string;
  sealed?: string;
}

type StoredMap = Partial<Record<EnvProviderId, Record<string, StoredVar>>>;

const about = (providerId: EnvProviderId, name: string) => `provider_env|${providerId}|${name}`;

export function isReservedProviderEnv(name: string): boolean {
  const upper = name.toUpperCase();
  return RESERVED_EXACT.has(upper) || RESERVED_PREFIXES.some((prefix) => upper.startsWith(prefix));
}

/** Per-provider environment variables (PM-1770). Secret values are sealed with the vault key. */
export class ProviderEnvStore {
  constructor(
    private readonly db: Db,
    private readonly key: Pick<VaultKey, 'seal' | 'open'>,
  ) {}

  /** Called with the tool whose variables changed. */
  changed?: (providerId: string) => void;

  /** Extra per-provider env merged after stored variables (for OpenCode custom providers). */
  extraEnv?: (providerId: string, env: Record<string, string>) => Promise<Record<string, string>>;

  /** Extra hash part folded into `mark()` so running sessions restart on change. */
  extraMark?: (providerId: string) => string;

  /** Another one after every change, and empty without variables. */
  mark(providerId: string): string {
    const bucket = isEnvProvider(providerId) ? this.load()[providerId] : undefined;
    const extra = this.extraMark?.(providerId) ?? '';
    if ((!bucket || !Object.keys(bucket).length) && !extra) return '';
    return `env:${createHash('sha256')
      .update(JSON.stringify(bucket ?? {}) + extra)
      .digest('hex')
      .slice(0, 12)}`;
  }

  private load(): StoredMap {
    return getSetting<StoredMap>(this.db, SETTINGS_KEY) ?? {};
  }

  private saveAll(next: StoredMap): void {
    setSetting(this.db, SETTINGS_KEY, next);
  }

  private assertProvider(providerId: string): EnvProviderId {
    if (!isEnvProvider(providerId)) {
      throw new AccountError(400, 'Environment variables are not available for this AI tool.');
    }
    return providerId;
  }

  private assertName(raw: string): string {
    const name = raw.trim();
    if (!NAME_RE.test(name)) {
      throw new AccountError(
        400,
        'Variable names must start with a letter or _ and contain letters, numbers and _ only.',
      );
    }
    if (isReservedProviderEnv(name)) {
      throw new AccountError(400, `${name} is reserved by the computer or ProjectBot.`);
    }
    return name;
  }

  list(providerId: string): ProviderEnvEntry[] {
    const id = this.assertProvider(providerId);
    const bucket = this.load()[id] ?? {};
    return Object.entries(bucket)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, item]) => ({
        name,
        secret: item.secret,
        value: item.secret ? null : (item.value ?? ''),
      }));
  }

  async save(providerId: string, input: ProviderEnvInput): Promise<ProviderEnvEntry[]> {
    const id = this.assertProvider(providerId);
    const name = this.assertName(input.name);
    if (input.value !== undefined && input.value.length > MAX_VALUE) {
      throw new AccountError(400, 'That value is too long.');
    }
    const all = this.load();
    const bucket = { ...(all[id] ?? {}) };
    const existing = bucket[name];

    if (input.secret) {
      if (input.value !== undefined && input.value !== '') {
        const sealed = Buffer.from(await this.key.seal(input.value, about(id, name))).toString(
          'base64',
        );
        bucket[name] = { secret: true, sealed };
      } else if (existing?.secret && existing.sealed) {
        bucket[name] = existing;
      } else {
        throw new AccountError(400, 'Enter a value for this secret variable.');
      }
    } else {
      if (existing?.secret && (input.value === undefined || input.value === '')) {
        throw new AccountError(
          400,
          'Enter a new value before turning a secret variable into plain text.',
        );
      }
      if (input.value === undefined || input.value === '') {
        throw new AccountError(400, 'Enter a value for this variable.');
      }
      bucket[name] = { secret: false, value: input.value };
    }

    this.saveAll({ ...all, [id]: bucket });
    this.changed?.(id);
    return this.list(id);
  }

  remove(providerId: string, rawName: string): ProviderEnvEntry[] {
    const id = this.assertProvider(providerId);
    const name = rawName.trim();
    const all = this.load();
    const bucket = { ...(all[id] ?? {}) };
    delete bucket[name];
    this.saveAll({ ...all, [id]: bucket });
    this.changed?.(id);
    return this.list(id);
  }

  async envFor(providerId: string): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    if (isEnvProvider(providerId)) {
      const bucket = this.load()[providerId];
      if (bucket) {
        for (const [name, item] of Object.entries(bucket)) {
          if (isReservedProviderEnv(name) || !NAME_RE.test(name)) continue;
          if (item.secret) {
            if (!item.sealed) continue;
            try {
              out[name] = await this.key.open(
                Buffer.from(item.sealed, 'base64'),
                about(providerId, name),
              );
            } catch {
              console.error(`[provider-env] could not decrypt ${name} for ${providerId}`);
            }
          } else if (item.value !== undefined) {
            out[name] = item.value;
          }
        }
      }
    }
    return this.extraEnv ? this.extraEnv(providerId, out) : out;
  }
}
