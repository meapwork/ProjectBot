// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import type { RemoteServer } from '../../../shared/servers';
import { ServersPanel } from './ServersPanel';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
  };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const box: RemoteServer = {
  id: 1,
  name: 'Box',
  host: 'box',
  port: 5480,
  state: 'off',
  url: null,
  problem: null,
  sent: null,
};
function world(servers: RemoteServer[], connect: () => Response) {
  const calls: { method: string; url: string; body: unknown }[] = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    if (method === 'GET') return Response.json({ servers, known: ['attic', 'office'] });
    calls.push({ method, url, body: init?.body ? JSON.parse(init.body as string) : null });
    return url.endsWith('/connect') ? connect() : new Response(null, { status: 204 });
  });
  const page = { location: { href: '' }, close: vi.fn(), opener: window };
  vi.stubGlobal('open', () => page);
  render(<ServersPanel />);
  return { calls, page };
}

it('adds a server from the names SSH knows', async () => {
  const { calls } = world([], () => Response.json({}));
  fireEvent.click(await screen.findByRole('button', { name: 'Add a server' }));
  fireEvent.click(screen.getByRole('button', { name: /^Server/ }));
  fireEvent.click(screen.getByRole('option', { name: 'office' }));
  fireEvent.click(screen.getByRole('button', { name: 'Add' }));
  await waitFor(() =>
    expect(calls[0]).toEqual({
      method: 'POST',
      url: '/api/servers',
      body: { host: 'office', name: 'office', port: 5480 },
    }),
  );
});

it('opens a server in a tab of its own, or says why it cannot', async () => {
  const url = 'http://localhost:5600/?server=Box';
  const good = world([box], () => Response.json({ ...box, state: 'on', url }));
  fireEvent.click(await screen.findByRole('button', { name: 'Connect to Box' }));
  await waitFor(() => expect(good.page.location.href).toBe(url));
  expect(good.page.opener).toBeNull();
  cleanup();
  const bad = world([box], () => Response.json({ error: 'No key' }, { status: 502 }));
  fireEvent.click(await screen.findByRole('button', { name: 'Connect to Box' }));
  expect((await screen.findByRole('alert')).textContent).toBe('No key');
  expect(bad.page.close).toHaveBeenCalled();
});

it('is not shown on the page of a server, whose own list would open nothing here', async () => {
  localStorage.setItem('pb-server', 'Box');
  vi.resetModules();
  const { ServersPanel: There } = await import('./ServersPanel');
  const { container } = render(<There />);
  expect(container.innerHTML).toBe('');
  localStorage.clear();
});

it('copies the bots there after a question, and leads to putting them back', async () => {
  const url = 'http://localhost:5600/?server=Box';
  const { calls } = world([{ ...box, state: 'on', url }], () => Response.json({}));
  fireEvent.click(await screen.findByRole('button', { name: 'Copy my bots to Box' }));
  expect(calls).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: 'Copy', hidden: true }));
  const link = await screen.findByRole('link', { name: 'Put it back there' });
  expect(calls.map((c) => c.url)).toEqual(['/api/servers/1/send']);
  expect(link.getAttribute('href')).toBe('http://localhost:5600/settings?server=Box&tab=backups');
});
