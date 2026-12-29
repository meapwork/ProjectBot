import { ask } from '../lib/ask';
import type { ProviderEnvEntry, ProviderEnvInput } from '../../../shared/providerEnv';

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await ask(`/api${url}`, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(data?.error ?? `Request failed (${res.status})`);
  }
  return (await res.json()) as T;
}

export const providerEnvApi = {
  list: (providerId: string) =>
    request<ProviderEnvEntry[]>('GET', `/accounts/${encodeURIComponent(providerId)}/env`),
  save: (providerId: string, input: ProviderEnvInput) =>
    request<ProviderEnvEntry[]>('PUT', `/accounts/${encodeURIComponent(providerId)}/env`, input),
  remove: (providerId: string, name: string) =>
    request<ProviderEnvEntry[]>(
      'DELETE',
      `/accounts/${encodeURIComponent(providerId)}/env/${encodeURIComponent(name)}`,
    ),
};
