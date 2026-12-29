// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import type { CliAccount, ProviderAccounts } from '../../../shared/accounts';
import type { UsageReport, UsedEntry } from '../../../shared/usage';
import { api } from '../api';
import { daysOf, groups } from '../lib/usageFigures';
import { accountsApi } from './accountsApi';
import { UsagePanel } from './UsagePanel';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const entry = (more: Partial<UsedEntry>): UsedEntry => ({
  day: '2026-06-10',
  projectId: 1,
  project: 'Garden',
  kind: 'bot',
  who: 'Atlas',
  agentId: 1,
  providerId: 'claude',
  model: 'haiku',
  turns: 1,
  unknown: 0,
  input: 1000,
  cached: 5000,
  output: 200,
  ...more,
});
const report = (entries: UsedEntry[]): UsageReport => ({
  from: '2026-06-04',
  to: '2026-06-10',
  since: entries.length ? '2026-06-04T10:00:00.000Z' : null,
  entries,
  next: { codex: 8 },
});
const login = (id: number | null, label: string, used: number | null) => ({
  id,
  providerId: 'codex',
  label,
  email: null,
  status: 'ready' as const,
  reason: null,
  checkedAt: null,
  linked: false,
  usage:
    used === null
      ? null
      : {
          providerId: 'codex',
          asOf: new Date().toISOString(),
          source: 'x',
          windows: [
            {
              label: 'Weekly',
              windowMinutes: 10080,
              usedPercent: used,
              resetsAt: '2999-01-01T00:00:00Z',
            },
          ],
        },
  usageError: null,
});

function open(entries: UsedEntry[]) {
  vi.spyOn(api, 'usage').mockResolvedValue(report(entries));
  vi.spyOn(accountsApi, 'list').mockResolvedValue([
    {
      providerId: 'codex',
      name: 'Codex',
      pool: true,
      pasteCode: false,
      accounts: [
        login(null, 'This computer', 100),
        login(8, 'Second', 12),
        login(9, 'Third', null),
      ],
    },
    {
      providerId: 'antigravity',
      accounts: [
        {
          ...login(null, "Antigravity's own", null),
          providerId: 'antigravity',
          usageError: 'Google wants to verify this account first',
        },
      ],
    },
    {
      providerId: 'grok',
      accounts: [{ ...login(null, "Grok's own", 40), providerId: 'grok' }],
    },
  ] as unknown as ProviderAccounts[]);
  return render(
    <MemoryRouter initialEntries={['/settings?tab=usage']}>
      <UsagePanel />
    </MemoryRouter>,
  );
}

it('shows each login with what it used, and where new work starts', async () => {
  open([]);
  const used = await screen.findByRole('meter', { name: 'Second, Weekly limit used' });
  expect(used.getAttribute('aria-valuenow')).toBe('12');
  expect((await screen.findByText('Next')).closest('li')!.textContent).toContain('Second');
  expect(screen.getByText('Not known yet')).toBeTruthy();
  const grok = screen.getByRole('meter', { name: "Grok's own, Weekly limit used" });
  expect(grok.getAttribute('aria-valuenow')).toBe('40');
  expect(screen.getByText('Google wants to verify this account first')).toBeTruthy();
  expect(await screen.findByText(/Nothing has been counted yet/)).toBeTruthy();
});

it('asks about every login shown, those of Antigravity and Grok too', async () => {
  const usage = vi.spyOn(accountsApi, 'usage').mockResolvedValue({} as CliAccount);
  open([]);
  fireEvent.click(await screen.findByRole('button', { name: 'Refresh' }));
  await waitFor(() =>
    expect(usage.mock.calls).toEqual([
      ['codex', null],
      ['codex', 8],
      ['codex', 9],
      ['antigravity', null],
      ['grok', null],
    ]),
  );
});

it('says what is unknown and never shows it as nothing', async () => {
  open([
    entry({}),
    entry({
      who: 'Iris',
      agentId: 2,
      providerId: 'antigravity',
      unknown: 1,
      input: 0,
      cached: 0,
      output: 0,
    }),
  ]);
  const row = (await screen.findByText('Iris')).closest('tr')!;
  expect(row.textContent).toContain('Unknown');
  expect(screen.getByText(/1 turn came without a count and is missing/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /Show/ }));
  fireEvent.click(await screen.findByRole('option', { name: 'By project' }));
  expect(
    (await screen.findByRole('rowheader', { name: /Garden/ })).closest('tr')!.textContent,
  ).toContain('2');
});

it('groups a bot over its days and models, the biggest first', () => {
  const found = groups(
    [
      entry({ who: 'Small', agentId: 3, input: 1 }),
      entry({}),
      entry({ day: '2026-06-09', model: 'sonnet', providerId: 'codex' }),
      entry({ kind: 'subagent', agentId: null }),
    ],
    'who',
  );
  expect(found.map((g) => [g.name, g.about, g.turns])).toEqual([
    ['Atlas', 'Garden', 2],
    ['Atlas', 'Subagent, Garden', 1],
    ['Small', 'Garden', 1],
  ]);
  expect(found[0]!.providers).toEqual(['claude', 'codex']);
  expect(daysOf({ from: '2026-02-27', to: '2026-03-01' })).toEqual([
    '2026-02-27',
    '2026-02-28',
    '2026-03-01',
  ]);
});
