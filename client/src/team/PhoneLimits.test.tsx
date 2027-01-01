// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { accountsApi } from '../components/accountsApi';
import { PhoneLimits } from './PhoneLimits';
import type { CliAccount, ProviderAccounts } from '../../../shared/accounts';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function account(
  id: number,
  used: number,
  weekly: number,
  extra: Partial<CliAccount> = {},
): CliAccount {
  return {
    id,
    label: 'Account ' + id,
    providerId: 'codex',
    status: 'ready',
    team: 'Workspace ' + id,
    plan: 'Team',
    email: null,
    reason: null,
    checkedAt: null,
    linked: false,
    copied: false,
    usageError: null,
    usage: {
      providerId: 'codex',
      asOf: new Date().toISOString(),
      source: 'fixture',
      windows: [
        {
          label: 'Weekly',
          windowMinutes: 10080,
          usedPercent: weekly,
          resetsAt: new Date(Date.now() + 86400000).toISOString(),
        },
        {
          label: '5-hour',
          windowMinutes: 300,
          usedPercent: used,
          resetsAt: new Date(Date.now() + 3600000).toISOString(),
        },
      ],
    },
    ...extra,
  };
}

function show(accounts: CliAccount[]) {
  HTMLDialogElement.prototype.showModal ??= function () {
    this.open = true;
  };
  const tool: ProviderAccounts = {
    providerId: 'codex',
    name: 'Codex',
    pool: true,
    poolMode: 'spread',
    noPool: null,
    pasteCode: false,
    methods: [],
    accounts,
  };
  const list = vi.spyOn(accountsApi, 'list').mockResolvedValue([tool]);
  render(
    <MemoryRouter>
      <PhoneLimits />
    </MemoryRouter>,
  );
  return list;
}

it('keeps both rings on one eligible login and displays all signed-in plan windows by workspace', async () => {
  show([
    account(1, 100, 0),
    account(2, 25, 40),
    account(3, 2, 3, { leftOut: true }),
    account(4, 0, 0, { apiKey: true }),
    account(5, 0, 0, { status: 'signed-out' }),
    account(6, 0, 0, { removal: 'waiting' }),
  ]);
  const button = await screen.findByTitle('Codex · Account 2, 60% left');
  expect(
    [...button.querySelectorAll('[stroke-dasharray]')].map((el) =>
      el.getAttribute('stroke-dasharray'),
    ),
  ).toEqual(['75 100', '60 100']);
  fireEvent.click(button);
  const sheet = await screen.findByRole('dialog', { name: 'Plan limits' });
  expect(within(sheet).getAllByRole('meter')).toHaveLength(8);
  expect(within(sheet).getByText('Workspace 2')).toBeTruthy();
  expect(within(sheet).getByText('Not in pool')).toBeTruthy();
  expect(within(sheet).getByText('Removal pending')).toBeTruthy();
  expect(
    within(sheet)
      .getByRole('meter', { name: 'Codex · Account 1, 5-hour left' })
      .getAttribute('aria-valuenow'),
  ).toBe('0');
});

it('distinguishes expired reports from available quota and recovers after an offline refresh', async () => {
  const expired = account(1, 0, 0);
  expired.usage!.windows[0]!.resetSinceReport = true;
  expired.usage!.windows[1]!.resetsAt = null;
  expired.usage!.asOf = new Date(Date.now() - 660000).toISOString();
  const list = show([expired]);
  const button = await screen.findByTitle('Codex, usage unknown');
  list.mockRejectedValueOnce(new Error('Offline'));
  fireEvent.click(button);
  expect((await screen.findByRole('alert')).textContent).toContain('Offline');
  expect(screen.queryByRole('meter')).toBeNull();
  expect(screen.getByText('This window has reset.')).toBeTruthy();
  expect(screen.getByText('The last reading has expired.')).toBeTruthy();
  list.mockResolvedValue([]);
  fireEvent.click(screen.getByText('Retry'));
  expect(await screen.findByText(/No plan accounts/)).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});
