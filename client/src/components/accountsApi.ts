import { ask } from '../lib/ask';
import type {
  CliAccount,
  FoundLogins,
  PoolMode,
  ProviderAccounts,
  SignInMethod,
  SignInState,
  SignInTarget,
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
    throw Object.assign(new Error(data?.error ?? `Request failed (${res.status})`), {
      status: res.status,
    });
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const accountsApi = {
  list: (providerId?: string) =>
    request<ProviderAccounts[]>(
      'GET',
      providerId ? `/accounts?provider=${encodeURIComponent(providerId)}` : '/accounts',
    ),
  found: () => request<FoundLogins>('GET', '/accounts/found'),
  useFound: () => request<ProviderAccounts[]>('POST', '/accounts/found'),
  /** Asks the provider, which also proves that the login works. */
  usage: (providerId: string, id: number | null) =>
    request<CliAccount>('POST', '/accounts/usage', { providerId, id }),
  connect: (providerId: string, method: SignInMethod, label?: string) =>
    request<SignInState>('POST', '/accounts', { providerId, method, label }),
  addKey: (providerId: string, key: string, label?: string) =>
    request<CliAccount>('POST', '/accounts/key', { providerId, key, label }),
  newKey: (id: number, key: string) => request<CliAccount>('PUT', `/accounts/${id}/key`, { key }),
  startSignIn: (id: SignInTarget, method: SignInMethod) =>
    request<SignInState>('POST', `/accounts/${id}/sign-in`, { method }),
  signInState: (id: SignInTarget, attempt?: string) =>
    request<SignInState>(
      'GET',
      `/accounts/${id}/sign-in${attempt ? '?attempt=' + encodeURIComponent(attempt) : ''}`,
    ),
  submitCode: (id: SignInTarget, code: string, attempt: string) =>
    request<void>('POST', `/accounts/${id}/sign-in/code?attempt=${encodeURIComponent(attempt)}`, {
      code,
    }),
  cancelSignIn: (id: SignInTarget, attempt: string) =>
    request<void>('DELETE', `/accounts/${id}/sign-in?attempt=${encodeURIComponent(attempt)}`),
  check: (id: number) => request<CliAccount>('POST', `/accounts/${id}/check`),
  checkComputer: (providerId: string) =>
    request<CliAccount>('POST', `/accounts/computer/${providerId}/check`),
  disconnectComputer: (providerId: string) =>
    request<CliAccount>('POST', `/accounts/computer/${encodeURIComponent(providerId)}/disconnect`),
  remove: (id: number) => request<void | { pending: true }>('DELETE', `/accounts/${id}?whenIdle=1`),
  cancelRemoval: (id: number) => request<void>('POST', `/accounts/${id}/cancel-removal`),
  use: (providerId: string, id: number | null | 'auto') =>
    request<void>('PUT', `/accounts/use/${providerId}`, { id }),
  setPool: (providerId: string, on: boolean) =>
    request<void>('PUT', `/accounts/pool/${providerId}`, { on }),
  setPoolMember: (providerId: string, id: number | null, included: boolean) =>
    request<void>('PUT', `/accounts/pool-member/${encodeURIComponent(providerId)}`, {
      id,
      included,
    }),
  setPoolMode: (providerId: string, mode: PoolMode) =>
    request<void>('PUT', `/accounts/pool-mode/${encodeURIComponent(providerId)}`, { mode }),
};
