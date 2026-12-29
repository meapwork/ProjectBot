// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TeamAgent } from '../../../shared/team';
import { AppsPanel } from './AppsPanel';

const agents = [
  { id: 1, name: 'Atlas' },
  { id: 2, name: 'Forge' },
] as TeamAgent[];
let apps: unknown[];
let sent: { url: string; body: unknown }[];

beforeEach(() => {
  apps = [];
  sent = [];
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (!init?.method || init.method === 'GET') return new Response(JSON.stringify(apps));
    sent.push({ url, body: init.body ? JSON.parse(init.body as string) : null });
    const app = { id: 5, name: 'Cursor', bots: [2], createdAt: '', usedAt: null };
    apps = [app];
    return new Response(
      JSON.stringify({ app, connection: { key: 'pb_1', config: '{"key":"pb_1"}', address: 'x' } }),
    );
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('adds an app for the bots the owner ticks, and shows its settings once', async () => {
  render(<AppsPanel projectId={3} agents={agents} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Add an app' }));
  fireEvent.change(screen.getByLabelText('Its name'), { target: { value: 'Cursor' } });
  // Nobody is chosen for the owner.
  expect(screen.getByRole('button', { name: 'Add' })).toHaveProperty('disabled', true);
  fireEvent.click(screen.getByLabelText('Forge'));
  fireEvent.click(screen.getByRole('button', { name: 'Add' }));
  expect(await screen.findByLabelText('Settings')).toHaveProperty('value', '{"key":"pb_1"}');
  expect(sent[0]).toMatchObject({ body: { name: 'Cursor', bots: [2] } });
  expect(sent[0]!.url).toContain('/projects/3/apps');
  expect(await screen.findByText(/Writes to.*Forge.*not used yet/)).toBeTruthy();
});

it('makes a new key only when asked', async () => {
  apps = [{ id: 5, name: 'Cursor', bots: [2], createdAt: '', usedAt: null }];
  render(<AppsPanel projectId={3} agents={agents} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Edit Cursor' }));
  expect(sent).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: 'Make a new one' }));
  await waitFor(() => expect(sent[0]!.url).toContain('/apps/5/key'));
});
