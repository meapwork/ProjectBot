// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import type { CliAccount, ProviderAccounts } from '../../../shared/accounts';
import type { AgentProviderStatus } from '../../../shared/types';
import { nearLimit } from './accountUsage';
import { accountsApi } from './accountsApi';
import { loginWords, ToolList } from './ToolList';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const login = (id: number | null, status: CliAccount['status'], email = 'pat@example.com') =>
  ({ id, status, email }) as CliAccount;
const has = (...accounts: CliAccount[]) => ({ providerId: 'codex', accounts }) as ProviderAccounts;

it('says in a few words who is signed in', () => {
  expect(loginWords(undefined).words).toBe('');
  expect(loginWords(has(login(null, 'ready')))).toEqual({
    words: 'pat@example.com',
    signIn: false,
  });
  expect(loginWords(has(login(null, 'signed-out')))).toEqual({
    words: 'Not signed in',
    signIn: true,
  });
  // Nobody uses the computer's own login here.
  expect(loginWords(has(login(null, 'signed-out'), login(1, 'ready'))).words).toBe(
    'pat@example.com',
  );
  expect(loginWords(has(login(null, 'ready'), login(1, 'ready'), login(2, 'signed-out')))).toEqual({
    words: '3 accounts · 1 needs sign-in',
    signIn: true,
  });
});

it('shows each tool with what it needs, those that are missing last', async () => {
  vi.spyOn(accountsApi, 'list').mockResolvedValue([has(login(null, 'signed-out'))]);
  const found = vi
    .spyOn(accountsApi, 'found')
    .mockResolvedValueOnce({ count: 2, names: ['Claude', 'Codex'] });
  const take = vi.spyOn(accountsApi, 'useFound').mockResolvedValue([has(login(1, 'ready'))]);
  const tool = (id: string, name: string, available: boolean) =>
    ({ id, name, available, version: '1.9.0' }) as AgentProviderStatus;
  render(
    <MemoryRouter>
      <ToolList
        tools={[
          tool('claude', 'Claude Code', true),
          tool('grok', 'Grok', false),
          tool('codex', 'Codex', true),
        ]}
        latest={{ claude: '1.10.0' }}
        installing={[]}
        onError={vi.fn()}
      />
    </MemoryRouter>,
  );
  await screen.findByText('Sign in');
  const rows = screen.getAllByRole('link');
  expect(rows.map((r) => r.getAttribute('href'))).toEqual([
    '/settings?tool=claude',
    '/settings?tool=codex',
    '/settings?tool=grok',
  ]);
  expect(rows[0]!.textContent).toContain('Update available');
  expect(rows[1]!.textContent).toContain('Not signed in');
  expect(rows[2]!.textContent).toContain('Not installed');

  found.mockResolvedValue({ count: 0, names: [] });
  expect(screen.getByText(/2 saved Claude and Codex logins/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Use them' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Use them' })).toBeNull());
  expect(take).toHaveBeenCalled();
  expect(screen.getByRole('link', { name: /Codex/ }).textContent).toContain('pat@example.com');
});

it('says when little is left, of the limit that has the least', () => {
  const window = (label: string, usedPercent: number, resetsAt: string) => ({
    label,
    usedPercent,
    windowMinutes: 300,
    resetsAt,
  });
  const of = (...windows: ReturnType<typeof window>[]) =>
    ({ usage: { windows } }) as unknown as CliAccount;
  const later = '2999-01-01T00:00:00Z';
  expect(nearLimit(of(window('5-hour', 100, later), window('Weekly', 40, later)))).toBe(
    '0% left · 5-hour',
  );
  expect(nearLimit(of(window('5-hour', 90, later)))).toBeNull();
  expect(nearLimit(of(window('5-hour', 100, '2020-01-01T00:00:00Z')))).toBeNull();
});
