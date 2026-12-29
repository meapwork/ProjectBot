import { ask } from '../lib/ask';
import type { SpecialistInput, SpecialistRun, SpecialistView } from '../../../shared/specialists';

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

const scope = (projectId: number | null) => (projectId === null ? '' : `?projectId=${projectId}`);

export const specialistsApi = {
  list: (projectId: number | null) =>
    request<SpecialistView[]>('GET', `/specialists${scope(projectId)}`),
  create: (input: SpecialistInput) => request<SpecialistView>('POST', '/specialists', input),
  update: (id: number, input: SpecialistInput) =>
    request<SpecialistView>('PATCH', `/specialists/${id}`, input),
  remove: (id: number) => request<void>('DELETE', `/specialists/${id}`),
  runs: (projectId: number | null) =>
    request<SpecialistRun[]>('GET', `/specialists/runs${scope(projectId)}`),
  runsOfThread: (threadId: number) =>
    request<SpecialistRun[]>('GET', `/specialists/runs?threadId=${threadId}`),
  runsOfRoom: (roomId: number) =>
    request<SpecialistRun[]>('GET', `/specialists/runs?roomId=${roomId}`),
  cancel: (runId: number) => request<SpecialistRun>('POST', `/specialists/runs/${runId}/cancel`),
};
