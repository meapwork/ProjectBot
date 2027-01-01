import { ask } from '../lib/ask';
import type { RealtimeConfigInput, RealtimeModels, RealtimeStatus } from '../../../shared/realtime';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await ask(url, {
    ...init,
    headers: init?.body ? { 'Content-Type': 'application/json', ...init.headers } : init?.headers,
  });
  const text = await res.text();
  const data = text ? (JSON.parse(text) as { error?: string }) : {};
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data as T;
}

export const realtimeApi = {
  status: () => request<RealtimeStatus>('/api/realtime'),
  models: () => request<RealtimeModels>('/api/realtime/models'),
  configure: (input: RealtimeConfigInput) =>
    request<RealtimeStatus>('/api/realtime', { method: 'PUT', body: JSON.stringify(input) }),
  remove: () => request<RealtimeStatus>('/api/realtime', { method: 'DELETE' }),
};
