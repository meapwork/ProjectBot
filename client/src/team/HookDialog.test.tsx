// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Routine } from '../../../shared/routines';
import { HookDialog } from './HookDialog';

const routine = { id: 5, title: 'New order', schedule: { kind: 'web' } } as Routine;
let hook: {
  path: string | null;
  publicUrl?: string | null;
  internet?: boolean;
  internetReady?: boolean;
  filters?: string[];
  events: unknown[];
};
let made: number;

beforeEach(() => {
  made = 0;
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
    if (init?.method === 'PUT') {
      const body = JSON.parse(String(init.body ?? '{}')) as {
        internet?: boolean;
        filters?: string[];
      };
      hook = {
        ...hook,
        ...(body.internet !== undefined ? { internet: body.internet } : {}),
        ...(body.filters !== undefined ? { filters: body.filters } : {}),
        publicUrl:
          (body.internet ?? hook.internet) && hook.path
            ? 'https://projectbot.me/hooks/desk/abc'
            : null,
      };
      return new Response(JSON.stringify(hook));
    }
    if (init?.method !== 'POST') return new Response(JSON.stringify(hook));
    hook = { ...hook, path: '/api/hooks/abc' };
    return new Response(JSON.stringify({ ...hook, secret: `secret-${++made}` }));
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('makes a secret the first time and shows it', async () => {
  hook = { path: null, events: [] };
  render(<HookDialog routine={routine} onClose={() => undefined} />);
  await waitFor(() => expect(screen.getByLabelText('Secret')).toHaveProperty('value', 'secret-1'));
  expect((screen.getByLabelText('Address on this computer') as HTMLInputElement).value).toMatch(
    /^http.*\/api\/hooks\/abc$/,
  );
  expect(made).toBe(1);
});

it('does not show a secret again, but makes a new one when asked', async () => {
  hook = {
    path: '/api/hooks/abc',
    events: [{ id: 1, at: '2026-12-25T10:00:00Z', kind: 'order', waiting: true }],
  };
  render(<HookDialog routine={routine} onClose={() => undefined} />);
  expect(await screen.findByText(/order.*waits for the run before it/)).toBeTruthy();
  expect(screen.queryByLabelText('Secret')).toBeNull();
  expect(made).toBe(0);
  fireEvent.click(screen.getByRole('button', { name: 'Make a new one' }));
  await waitFor(() => expect(screen.getByLabelText('Secret')).toHaveProperty('value', 'secret-1'));
});

it('saves event filters and enables internet delivery when this computer is linked', async () => {
  hook = {
    path: '/api/hooks/abc',
    publicUrl: null,
    internet: false,
    internetReady: true,
    filters: [],
    events: [],
  };
  render(<HookDialog routine={routine} onClose={() => undefined} />);
  const filter = await screen.findByLabelText('Only for these events');
  fireEvent.change(filter, { target: { value: 'push, pull_request' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save filter' }));
  await waitFor(() => expect((filter as HTMLInputElement).value).toBe('push, pull_request'));

  fireEvent.click(screen.getByLabelText('Allow from the internet'));
  expect(((await screen.findByLabelText('Public address')) as HTMLInputElement).value).toBe(
    'https://projectbot.me/hooks/desk/abc',
  );
});
