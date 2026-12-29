import { ask } from '../lib/ask';
import type { TelegramConfigInput, TelegramStatus } from '../../../shared/telegram';

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await ask(`/api${url}`, {
    method,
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

export const telegramApi = {
  status: () => request<TelegramStatus>('GET', '/telegram'),
  configure: (input: TelegramConfigInput) => request<TelegramStatus>('PUT', '/telegram', input),
  pair: () => request<TelegramStatus>('POST', '/telegram/pair', {}),
  unpair: () => request<TelegramStatus>('POST', '/telegram/unpair', {}),
  disconnect: () => request<TelegramStatus>('DELETE', '/telegram'),
};
