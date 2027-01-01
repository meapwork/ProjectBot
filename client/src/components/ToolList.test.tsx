// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import type { CliAccount, ProviderAccounts } from '../../../shared/accounts';
import type { AgentProviderStatus } from '../../../shared/types';
import { nearLimit } from './accountUsage';
import { accountsApi } from './accountsApi';
import { loginWords, ToolList } from './ToolList';
import { refreshAccounts } from './useAccounts';

afterEach(() => {
  cleanup();
  refreshAccounts(true);
  sessionStorage.clear();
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
    words: '',
    signIn: true,
  });
  // Nobody uses the computer's own login here.
  expect(loginWords(has(login(null, 'signed-out'), login(1, 'ready'))).words).toBe(
    'pat@example.com',
  );
  expect(loginWords(has(login(null, 'ready'), login(1, 'ready'), login(2, 'signed-out')))).toEqual({
    words: '3 accounts · 1 needs sign-in',
    signIn: false,
  });
});

it('shows each tool with what it needs, those that are missing last', async () => {
  vi.spyOn(accountsApi, 'list').mockResolvedValue([has(login(null, 'signed-out'))]);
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
  expect(rows[1]!.textContent).toContain('Sign in');
  expect(rows[1]!.textContent).not.toContain('Not signed in');
  expect(rows[2]!.textContent).toContain('Not installed');
  expect(screen.queryByRole('button', { name: 'Use them' })).toBeNull();
});

it('groups connected and other tools and shows inline usage meters', async () => {
  vi.spyOn(accountsApi, 'list').mockResolvedValue([
    {
      providerId: 'claude',
      name: 'Claude Code',
      pool: true,
      accounts: [
        {
          ...login(null, 'ready'),
          providerId: 'claude',
          usage: {
            providerId: 'claude',
            asOf: new Date().toISOString(),
            source: 'test',
            windows: [
              {
                label: '5-hour',
                windowMinutes: 300,
                usedPercent: 42,
                resetsAt: '2999-01-01T00:00:00Z',
              },
            ],
          },
        },
        { ...login(2, 'ready', 'two@example.com'), providerId: 'claude' },
      ],
    } as unknown as ProviderAccounts,
    has(login(null, 'signed-out')),
  ]);
  const tool = (id: string, name: string, available: boolean) =>
    ({ id, name, available, version: '1.0.0' }) as AgentProviderStatus;
  render(
    <MemoryRouter>
      <ToolList
        tools={[
          tool('claude', 'Claude Code', true),
          tool('codex', 'Codex', true),
          tool('grok', 'Grok', false),
          tool('opencode', 'OpenCode', false),
        ]}
        latest={{}}
        installing={[]}
        next={{ claude: null }}
      />
    </MemoryRouter>,
  );
  await screen.findByRole('list', { name: 'Connected' });
  expect(screen.getByRole('list', { name: 'Other AI providers' })).toBeTruthy();
  expect(screen.queryByRole('searchbox', { name: 'Search AI providers' })).toBeNull();
  const meter = await screen.findByRole('meter', { name: 'Claude Code 5-hour limit used' });
  expect(meter.getAttribute('aria-valuenow')).toBe('42');
  expect(screen.getByText('5-hour')).toBeTruthy();
  expect(screen.getByText(/2 in pool/)).toBeTruthy();
});

it.each([
  ['30-day', '30d'],
  ['Monthly', '1mo'],
])('shortens a paired %s window and keeps the full name in details', async (label, short) => {
  const tool = { id: 'codex', name: 'Codex', available: true } as AgentProviderStatus;
  const own = {
    ...login(null, 'ready'),
    label: 'This computer',
    usage: {
      providerId: 'codex',
      source: 'test',
      asOf: new Date().toISOString(),
      windows: [
        { label, windowMinutes: 43200, usedPercent: 100, resetsAt: null },
        { label: '6-hour', windowMinutes: 360, usedPercent: 98, resetsAt: null },
      ],
    },
  };
  vi.spyOn(accountsApi, 'list').mockResolvedValue([has(own)]);
  render(
    <MemoryRouter>
      <ToolList tools={[tool]} latest={{}} installing={[]} next={{ codex: null }} />
    </MemoryRouter>,
  );
  expect(await screen.findByText('6h')).toBeTruthy();
  expect(screen.getByText(short)).toBeTruthy();
  expect(screen.getByRole('meter', { name: `Codex ${label} limit used` })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'All logins (1)' }));
  expect(screen.getByText('6-hour')).toBeTruthy();
  expect(screen.getByText(label)).toBeTruthy();
});

it('shows a single current pool reading when none can run without calling that login Next', async () => {
  const tool = { id: 'codex', name: 'Codex', available: true } as AgentProviderStatus;
  const now = Date.now();
  const member = (id: number, label: string, minutes: number, usedPercent: number) => ({
    ...login(id, 'ready'),
    label,
    usage: {
      providerId: 'codex',
      source: 'test',
      asOf: new Date(now).toISOString(),
      windows: [
        {
          label: '5-hour',
          windowMinutes: 300,
          usedPercent,
          resetsAt: new Date(now + minutes * 60000).toISOString(),
        },
        {
          label: 'Weekly',
          windowMinutes: 10080,
          usedPercent: 100,
          resetsAt: new Date(now + minutes * 60000 * 4).toISOString(),
        },
      ],
    },
  });
  vi.spyOn(accountsApi, 'list').mockResolvedValue([
    {
      ...has(
        member(1, 'Expired', -3, 20),
        { ...member(2, 'Excluded', 1, 22), leftOut: true },
        { ...member(3, 'Billed', 2, 42), apiKey: true },
        member(4, 'Later', 90, 10),
        member(5, 'Soon', 30, 81),
      ),
      pool: true,
    },
  ]);
  render(
    <MemoryRouter>
      <ToolList tools={[tool]} latest={{}} installing={[]} next={{}} />
    </MemoryRouter>,
  );
  const row = await screen.findByRole('link', { name: /Soon/ });
  expect(
    within(row)
      .getAllByRole('meter')
      .map((m) => m.getAttribute('aria-valuenow')),
  ).toEqual(['81', '100']);
  fireEvent.click(screen.getByRole('button', { name: 'All logins (5)' }));
  expect(screen.queryByText('Next')).toBeNull();
});

it('keeps the saved Go reading visible when it cannot take new work', async () => {
  const tool = { id: 'opencode', name: 'OpenCode', available: true } as AgentProviderStatus;
  const saved = {
    ...login(6, 'ready'),
    label: 'Studio',
    providerId: tool.id,
    inUse: true,
    usage: {
      providerId: tool.id,
      source: 'test',
      asOf: new Date().toISOString(),
      windows: [{ label: 'Weekly', windowMinutes: 10080, usedPercent: 100, resetsAt: null }],
    },
  };
  vi.spyOn(accountsApi, 'list').mockResolvedValue([
    { ...has(login(null, 'ready'), saved), providerId: tool.id, byKey: true, pool: false },
  ]);
  render(
    <MemoryRouter>
      <ToolList tools={[tool]} latest={{}} installing={[]} next={{}} />
    </MemoryRouter>,
  );
  const row = await screen.findByRole('link', { name: /Studio/ });
  expect(within(row).getByRole('meter').getAttribute('aria-valuenow')).toBe('100');
  fireEvent.click(screen.getByRole('button', { name: 'All logins (2)' }));
  expect(screen.queryByText('Next')).toBeNull();
});

it('keeps a partly signed-in tool connected and does not borrow a different login’s limits', async () => {
  const tool = { id: 'codex', name: 'Codex', available: true } as AgentProviderStatus;
  const own = {
    ...login(null, 'ready'),
    label: 'This computer',
    usage: {
      providerId: 'codex',
      source: 'test',
      asOf: new Date().toISOString(),
      windows: [{ label: 'Weekly', windowMinutes: 10080, usedPercent: 72, resetsAt: null }],
    },
  };
  const second = { ...login(4, 'ready'), label: 'Second', usage: null };
  const excluded = { ...own, id: 5, label: 'Excluded', leftOut: true };
  vi.spyOn(accountsApi, 'list').mockResolvedValue([
    { ...has(own, second, excluded, login(8, 'signed-out')), pool: true },
  ]);
  const view = (next: Record<string, number | null>) => (
    <MemoryRouter>
      <ToolList tools={[tool]} latest={{}} installing={[]} next={next} />
    </MemoryRouter>
  );
  const { rerender } = render(view({ codex: 4 }));
  const connected = await screen.findByRole('list', { name: 'Connected' });
  expect(within(connected).getByText(/2 in pool · 1 needs sign-in/)).toBeTruthy();
  expect(screen.getByText('Not known yet')).toBeTruthy();
  expect(screen.queryByRole('meter')).toBeNull();
  rerender(view({ codex: null }));
  expect(screen.getByRole('meter').getAttribute('aria-valuenow')).toBe('72');
  rerender(view({}));
  // No eligible next login: the soonest-resetting ready member's own windows show.
  expect(screen.getByRole('meter').getAttribute('aria-valuenow')).toBe('72');
  rerender(view({ codex: 5 }));
  expect(screen.queryByRole('meter')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'All logins (3)' }));
  expect(screen.getByText('Not in pool')).toBeTruthy();
  expect(screen.queryByText('Next')).toBeNull();
  expect(screen.getAllByRole('meter')).toHaveLength(2);
  expect(accountsApi.list).toHaveBeenCalledTimes(1);
});

it('shows a pending removal without selecting or refreshing it and waits for a new reading after reset', async () => {
  const tool = { id: 'codex', name: 'Codex', available: true } as AgentProviderStatus;
  const own = {
    ...login(null, 'ready'),
    label: 'This computer',
    usage: {
      providerId: 'codex',
      source: 'test',
      asOf: new Date().toISOString(),
      windows: [
        {
          label: 'Weekly',
          windowMinutes: 10080,
          usedPercent: 85,
          resetsAt: null,
          resetSinceReport: true,
        },
      ],
    },
  };
  const waiting = { ...login(4, 'ready'), label: 'Second', removal: 'waiting' as const };
  vi.spyOn(accountsApi, 'list').mockResolvedValue([{ ...has(own, waiting), pool: true }]);
  const refresh = vi.spyOn(accountsApi, 'usage').mockResolvedValue(own);
  render(
    <MemoryRouter>
      <ToolList tools={[tool]} latest={{}} installing={[]} next={{ codex: 4 }} />
    </MemoryRouter>,
  );
  expect(await screen.findByText('1 in pool')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'All logins (2)' }));
  expect(screen.getByText('Pending removal')).toBeTruthy();
  expect(screen.queryByText('Next')).toBeNull();
  expect(screen.getByText('Reset')).toBeTruthy();
  expect(screen.queryByRole('meter')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh limits' }));
  await waitFor(() => expect(accountsApi.list).toHaveBeenCalledTimes(2));
  expect(refresh.mock.calls).toEqual([['codex', null]]);
});

it('retires only the expired window when refreshing the login list fails', async () => {
  const tool = { id: 'codex', name: 'Codex', available: true } as AgentProviderStatus;
  const now = Date.now();
  const own = {
    ...login(null, 'ready'),
    label: 'This computer',
    usage: {
      providerId: 'codex',
      source: 'test',
      asOf: new Date(now).toISOString(),
      windows: [
        {
          label: '5-hour',
          windowMinutes: 300,
          usedPercent: 89,
          resetsAt: new Date(now + 60_000).toISOString(),
        },
        { label: 'Weekly', windowMinutes: 10080, usedPercent: 40, resetsAt: null },
      ],
    },
  };
  vi.spyOn(accountsApi, 'list')
    .mockResolvedValueOnce([has(own)])
    .mockRejectedValueOnce(new Error('Unable to read logins'));
  vi.spyOn(accountsApi, 'usage').mockResolvedValue(own);
  render(
    <MemoryRouter>
      <ToolList tools={[tool]} latest={{}} installing={[]} next={{ codex: null }} />
    </MemoryRouter>,
  );
  expect(await screen.findByText('89% used')).toBeTruthy();
  vi.spyOn(Date, 'now').mockReturnValue(now + 120_000);
  fireEvent.click(screen.getByRole('button', { name: 'Refresh limits' }));
  expect((await screen.findByRole('alert')).textContent).toBe('Unable to read logins');
  expect(screen.queryByText('89% used')).toBeNull();
  expect(screen.getByText('Reset')).toBeTruthy();
  expect(screen.getByText('40% used')).toBeTruthy();
});

it('keeps billed keys out of plan meters and the refresh queue', async () => {
  const tool = { id: 'codex', name: 'Codex', available: true } as AgentProviderStatus;
  const plan = {
    ...login(null, 'ready'),
    label: 'This computer',
    usage: {
      providerId: 'codex',
      source: 'test',
      asOf: new Date().toISOString(),
      windows: [{ label: 'Weekly', windowMinutes: 10080, usedPercent: 37, resetsAt: null }],
    },
  };
  const key = { ...plan, label: 'Key', id: 3, apiKey: true };
  vi.spyOn(accountsApi, 'list').mockResolvedValue([has(plan, key)]);
  const refresh = vi.spyOn(accountsApi, 'usage').mockResolvedValue(plan);
  render(
    <MemoryRouter>
      <ToolList tools={[tool]} latest={{}} installing={[]} next={{ codex: null }} />
    </MemoryRouter>,
  );
  expect((await screen.findByRole('meter')).closest('a')!.textContent).toContain(
    '2 accounts · This computer',
  );
  expect(screen.getByText('37% used')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'All logins (2)' }));
  expect(screen.getAllByRole('meter')).toHaveLength(1);
  expect(screen.getByText('API key, billed per use')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh limits' }));
  await waitFor(() => expect(accountsApi.list).toHaveBeenCalledTimes(2));
  expect(refresh.mock.calls).toEqual([['codex', null]]);
});

it('shows search when eight or more AI providers are listed', async () => {
  vi.spyOn(accountsApi, 'list').mockResolvedValue([]);
  const tool = (id: string, name: string) =>
    ({ id, name, available: true, version: '1.0.0' }) as AgentProviderStatus;
  render(
    <MemoryRouter>
      <ToolList
        tools={[
          tool('claude', 'Claude Code'),
          tool('codex', 'Codex'),
          tool('antigravity', 'Antigravity'),
          tool('grok', 'Grok'),
          tool('opencode', 'OpenCode'),
          tool('custom-1', 'Custom 1'),
          tool('custom-2', 'Custom 2'),
          tool('custom-3', 'Custom 3'),
        ]}
        latest={{}}
        installing={[]}
      />
    </MemoryRouter>,
  );
  const search = await screen.findByRole('searchbox', { name: 'Search AI providers' });
  fireEvent.change(search, { target: { value: 'grok' } });
  const rows = screen.getAllByRole('link');
  expect(rows.map((r) => r.getAttribute('href'))).toEqual(['/settings?tool=grok']);
});

it('uses OpenBot per-window buffers for nearLimit', () => {
  const window = (label: string, usedPercent: number, resetsAt: string, windowMinutes = 300) => ({
    label,
    usedPercent,
    windowMinutes,
    resetsAt,
  });
  const of = (windows: ReturnType<typeof window>[], creditsAvailable?: boolean) =>
    ({ usage: { windows, creditsAvailable } }) as unknown as CliAccount;
  const later = '2999-01-01T00:00:00Z';
  expect(nearLimit(of([window('5-hour', 100, later), window('Weekly', 40, later)]))).toBe(
    '0% left · 5-hour',
  );
  // 5-hour buffer is 15% (triggers at 85%), weekly buffer is 5% (triggers at 95%).
  expect(nearLimit(of([window('5-hour', 90, later)]))).toBe('10% left · 5-hour');
  expect(nearLimit(of([window('5-hour', 84, later)]))).toBeNull();
  expect(nearLimit(of([window('Weekly', 90, later, 10_080)]))).toBeNull();
  expect(nearLimit(of([window('Weekly', 95, later, 10_080)]))).toBe('5% left · Weekly');
  expect(nearLimit(of([window('5-hour', 100, later)], true))).toBeNull();
  expect(nearLimit(of([window('5-hour', 100, '2020-01-01T00:00:00Z')]))).toBeNull();
});
