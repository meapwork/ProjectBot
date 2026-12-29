import { ask } from '../lib/ask';
import type {
  CliAccount,
  FoundLogins,
  PoolMode,
  ProviderAccounts,
  SignInMethod,
  SignInState,
} from '../../../shared/accounts';

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await ask(`/api${url}`, {
    method,
    // Always JSON: the server rejects non-JSON writes as a CSRF guard.
    headers: method === 'GET' ? undefined : { 'Content-Type': 'application/json' },
    body: method === 'GET' || method === 'DELETE' ? undefined : JSON.stringify(body ?? {}),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(data?.error ?? `Request failed (${res.status})`);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const accountsApi = {
  list: () => request<ProviderAccounts[]>('GET', '/accounts'),
  found: () => request<FoundLogins>('GET', '/accounts/found'),
  useFound: () => request<ProviderAccounts[]>('POST', '/accounts/found'),
  /** Asks the provider, which also proves that the login works. */
  usage: (providerId: string, id: number | null) =>
    request<CliAccount>('POST', '/accounts/usage', { providerId, id }),
  add: (providerId: string) => request<CliAccount>('POST', '/accounts', { providerId }),
  addKey: (providerId: string, key: string) =>
    request<CliAccount>('POST', '/accounts/key', { providerId, key }),
  newKey: (id: number, key: string) => request<CliAccount>('PUT', `/accounts/${id}/key`, { key }),
  startSignIn: (id: number, method: SignInMethod) =>
    request<SignInState>('POST', `/accounts/${id}/sign-in`, { method }),
  signInState: (id: number) => request<SignInState>('GET', `/accounts/${id}/sign-in`),
  submitCode: (id: number, code: string) =>
    request<void>('POST', `/accounts/${id}/sign-in/code`, { code }),
  cancelSignIn: (id: number) => request<void>('DELETE', `/accounts/${id}/sign-in`),
  check: (id: number) => request<CliAccount>('POST', `/accounts/${id}/check`),
  checkComputer: (providerId: string) =>
    request<CliAccount>('POST', `/accounts/computer/${providerId}/check`),
  remove: (id: number) => request<void>('DELETE', `/accounts/${id}`),
  use: (providerId: string, id: number | null) =>
    request<void>('PUT', `/accounts/use/${providerId}`, { id }),
  setPool: (providerId: string, on: boolean) =>
    request<void>('PUT', `/accounts/pool/${providerId}`, { on }),
  setPoolMode: (providerId: string, mode: PoolMode) =>
    request<void>('PUT', `/accounts/pool-mode/${encodeURIComponent(providerId)}`, { mode }),
};
