// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LentPanel } from './LentPanel';

let answers: Record<string, unknown[]>;
let sent: { url: string; body: unknown }[];
beforeEach(() => {
  sent = [];
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const what = url.split('/').at(-1)!;
    if (init?.method === 'POST') sent.push({ url: what, body: JSON.parse(init.body as string) });
    const list = answers[what] ?? [[]];
    return new Response(JSON.stringify(list.length > 1 ? list.shift() : list[0]));
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('brings one here with one code, and asks before it replaces', async () => {
  const received = {
    id: 1,
    direction: 'received',
    site: 'shop.com',
    other: 'garden on HOME',
    at: '2026-12-25T10:00:00Z',
    until: '2027-01-01T10:00:00Z',
    profile: null,
  };
  answers = {
    ask: [{ code: 'pbask1.x', check: '123 456', until: '' }],
    receive: [{ replaces: 'shop.com' }, { received, leftOut: false }],
  };
  render(<LentPanel projectId={3} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Bring one here' }));
  expect(await screen.findByText('123 456')).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/Paste what it gives you/), {
    target: { value: 'pblend1.y' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Bring it here' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Replace it' }));
  expect(await screen.findByRole('heading', { name: 'shop.com is here' })).toBeTruthy();
  expect(sent).toEqual([
    { url: 'ask', body: {} },
    { url: 'receive', body: { text: 'pblend1.y', replace: false, profile: null } },
    { url: 'receive', body: { text: 'pblend1.y', replace: true, profile: null } },
  ]);
});

it('says what goes along before it sends', async () => {
  answers = {
    sites: [[{ site: 'www.shop.com', profile: 4, covers: ['shop.com'] }]],
    send: [{ text: 'pblend1.y', check: '123 456', other: 'shop on SERVER', leftOut: false }],
  };
  render(<LentPanel projectId={3} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Send one' }));
  expect(await screen.findByText(/other addresses of shop\.com/)).toBeTruthy();
  const seal = screen.getByRole('button', { name: 'Seal it' });
  expect(seal).toHaveProperty('disabled', true);
  fireEvent.change(screen.getByLabelText('Code from the other computer'), {
    target: { value: 'pbask1.x' },
  });
  fireEvent.click(seal);
  expect(await screen.findByLabelText('Paste this there')).toHaveProperty('value', 'pblend1.y');
  expect(sent.at(-1)!.body).toEqual({
    code: 'pbask1.x',
    site: 'www.shop.com',
    days: 7,
    profile: 4,
  });
});

it('says how to get a sign-in when no website is open', async () => {
  answers = { sites: [[]] };
  render(<LentPanel projectId={3} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Send one' }));
  expect(await screen.findByText(/No website is open/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Seal it' })).toBeNull();
});
