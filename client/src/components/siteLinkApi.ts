import { ask } from '../lib/ask';
import type { SiteLinkStatus, SiteOpenStatus } from '../../../shared/siteLink';

async function request<T = SiteLinkStatus>(
  method: string,
  url: string,
  body?: unknown,
): Promise<T> {
  const res = await ask(`/api${url}`, {
    method,
    headers: method === 'GET' ? undefined : { 'Content-Type': 'application/json' },
    body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(data?.error ?? `Request failed (${res.status})`);
  }
  return (await res.json()) as T;
}

/** This computer and the owner's account at projectbot.me (docs/WEB-APP.md). */
export const siteLinkApi = {
  status: () => request('GET', '/site-link'),
  begin: (name: string) => request('POST', '/site-link', name ? { name } : {}),
  confirm: () => request('POST', '/site-link/confirm'),
  cancel: () => request('POST', '/site-link/cancel'),
  unlink: () => request('DELETE', '/site-link'),
};

/** Whether this computer can be opened from that account, and by which browsers. */
export const siteOpenApi = {
  status: () => request<SiteOpenStatus>('GET', '/site-open'),
  turnOn: () => request<SiteOpenStatus>('POST', '/site-open'),
  off: () => request<SiteOpenStatus>('DELETE', '/site-open'),
  known: (id: string) =>
    request<SiteOpenStatus>('POST', `/site-open/devices/${encodeURIComponent(id)}`),
  signOut: (id: string) =>
    request<SiteOpenStatus>('DELETE', `/site-open/devices/${encodeURIComponent(id)}`),
};
