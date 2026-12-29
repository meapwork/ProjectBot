export const ENV_PROVIDERS = ['claude', 'codex', 'antigravity'] as const;
export type EnvProviderId = (typeof ENV_PROVIDERS)[number];

export interface ProviderEnvEntry {
  name: string;
  secret: boolean;
  /** Null whenever `secret` is true; plain variables return their value. */
  value: string | null;
}

export interface ProviderEnvInput {
  name: string;
  secret: boolean;
  value?: string;
}

export function isEnvProvider(providerId: string): providerId is EnvProviderId {
  return (ENV_PROVIDERS as readonly string[]).includes(providerId);
}
