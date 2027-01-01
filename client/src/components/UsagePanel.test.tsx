// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Link, MemoryRouter, useLocation } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import type { CliAccount, ProviderAccounts } from '../../../shared/accounts';
import type { AgentProviderStatus } from '../../../shared/types';
import type { UsageReport, UsedEntry } from '../../../shared/usage';
import { api } from '../api';
import { daysOf, groups } from '../lib/usageFigures';
import { accountsApi } from './accountsApi';
import { UsagePanel } from './UsagePanel';
import { refreshAccounts, useAccounts } from './useAccounts';
import { useSectionMemory } from '../sectionMemory';

afterEach(() => {
  cleanup();
  refreshAccounts(true);
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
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
  next: { codex: 8, antigravity: null, grok: null },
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

const tools = [
  { id: 'codex', name: 'Codex', available: true },
  { id: 'antigravity', name: 'Antigravity', available: true },
  { id: 'grok', name: 'Grok', available: true },
] as AgentProviderStatus[];

function Settings() {
  useSectionMemory();
  useAccounts(); // Default model pickers share the read.
  const location = useLocation();
  return (
    <div className="app-main">
      <output>{location.search + location.hash}</output>
      <Link to="/settings#usage">Open usage from drawer</Link>
      <div className="tab-panel">
        {new URLSearchParams(location.search).has('tool') ? (
          <Link to="/settings">Back to tools</Link>
        ) : (
          <UsagePanel tools={tools} latest={{}} installing={[]} />
        )}
      </div>
    </div>
  );
}

function open(entries: UsedEntry[], address = '/settings?tab=usage') {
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
    <MemoryRouter initialEntries={[address]}>
      <Settings />
    </MemoryRouter>,
  );
}

it('shows each login with what it used, and where new work starts', async () => {
  open([]);
  const next = await screen.findByRole('meter', { name: 'Codex Weekly limit used' });
  expect(next.getAttribute('aria-valuenow')).toBe('12');
  expect(screen.queryByText('This computer')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'All logins (5)' }));
  expect(screen.queryByRole('meter', { name: 'Codex Weekly limit used' })).toBeNull();
  const used = await screen.findByRole('meter', { name: 'Second, Weekly limit used' });
  expect(used.getAttribute('aria-valuenow')).toBe('12');
  expect((await screen.findByText('Next')).closest('li')!.textContent).toContain('Second');
  expect(screen.getByText('Not known yet')).toBeTruthy();
  const grok = screen.getByRole('meter', { name: "Grok's own, Weekly limit used" });
  expect(grok.getAttribute('aria-valuenow')).toBe('40');
  expect(screen.getByText('Google wants to verify this account first')).toBeTruthy();
  expect(await screen.findByText(/Nothing has been counted yet/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Next login' }));
  expect(screen.queryByRole('meter', { name: 'Second, Weekly limit used' })).toBeNull();
  expect(
    screen.getByRole('meter', { name: 'Codex Weekly limit used' }).closest('a')!.textContent,
  ).toContain('Second');
  expect(accountsApi.list).toHaveBeenCalledTimes(1);
});

it('restores the chosen login view with its scroll position after opening a tool', async () => {
  const { container } = open([], '/settings');
  const main = container.querySelector('.app-main')!;
  const all = () => screen.findByRole('button', { name: 'All logins (5)' });
  const returnFromTool = () => {
    fireEvent.click(screen.getByRole('link', { name: /Grok/ }));
    fireEvent.click(screen.getByRole('link', { name: 'Back to tools' }));
  };
  fireEvent.click(await all());
  main.scrollTop = 2300;
  fireEvent.scroll(main);
  returnFromTool();
  expect((await all()).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByText('Second')).toBeTruthy();
  expect(main.scrollTop).toBe(2300);
  fireEvent.click(screen.getByRole('button', { name: 'Next login' }));
  returnFromTool();
  expect((await all()).getAttribute('aria-pressed')).toBe('false');
  expect(screen.getByRole('meter', { name: 'Codex Weekly limit used' })).toBeTruthy();
});

it('asks about every login shown, those of Antigravity and Grok too', async () => {
  const usage = vi.spyOn(accountsApi, 'usage').mockResolvedValue({} as CliAccount);
  open([]);
  await screen.findByRole('button', { name: 'All logins (5)' });
  fireEvent.click(screen.getByRole('button', { name: 'Refresh limits' }));
  await waitFor(() =>
    expect(usage.mock.calls).toEqual([
      ['codex', null],
      ['codex', 8],
      ['codex', 9],
      ['antigravity', null],
      ['grok', null],
    ]),
  );
  await waitFor(() => expect(accountsApi.list).toHaveBeenCalledTimes(2));
  expect(api.usage).toHaveBeenCalledTimes(2);
});

it('keeps the last reading visible on failure and picks up a changed next login on retry', async () => {
  const refresh = vi.spyOn(accountsApi, 'usage').mockResolvedValue({} as CliAccount);
  open([]);
  const current = () =>
    screen.getByRole('meter', { name: 'Codex Weekly limit used' }).getAttribute('aria-valuenow');
  await screen.findByRole('meter', { name: 'Codex Weekly limit used' });
  vi.mocked(accountsApi.list).mockRejectedValueOnce(new Error('Unable to read logins'));
  fireEvent.click(screen.getByRole('button', { name: 'Refresh limits' }));
  expect((await screen.findByRole('alert')).textContent).toBe('Unable to read logins');
  expect(current()).toBe('12');
  vi.mocked(api.usage).mockResolvedValueOnce({ ...report([]), next: { codex: null } });
  fireEvent.click(screen.getByRole('button', { name: 'Refresh limits' }));
  await waitFor(() => expect(current()).toBe('100'));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(refresh).toHaveBeenCalledTimes(10);
});

it('keeps the overview compact and changes period and grouping without losing the reader’s place', async () => {
  const { container } = open([entry({})], '/settings');
  const main = container.querySelector('.app-main')!;
  await screen.findByRole('button', { name: 'View breakdown' });
  expect(screen.queryByRole('table')).toBeNull();
  main.scrollTop = 420;
  fireEvent.scroll(main);
  fireEvent.click(screen.getByRole('button', { name: 'Period' }));
  fireEvent.click(screen.getByRole('option', { name: 'Last 30 days' }));
  await waitFor(() => expect(api.usage).toHaveBeenLastCalledWith(30));
  expect(main.scrollTop).toBe(420);
  fireEvent.click(await screen.findByRole('button', { name: 'View breakdown' }));
  fireEvent.click(screen.getByRole('button', { name: 'Show' }));
  fireEvent.click(screen.getByRole('option', { name: 'By model' }));
  expect(screen.getByRole('rowheader', { name: /haiku/ })).toBeTruthy();
  expect(main.scrollTop).toBe(420);
  expect(screen.getByText('?days=30&by=model')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Hide breakdown' }));
  expect(screen.getByText('?days=30')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'View breakdown' }));
  expect(screen.getByRole('rowheader', { name: /haiku/ })).toBeTruthy();
  expect(accountsApi.list).toHaveBeenCalledTimes(1);
  expect(api.usage).toHaveBeenCalledTimes(2);
});

it('opens the drawer link while already in Settings and closes a legacy report in place', async () => {
  const { container } = open([entry({})]);
  const main = container.querySelector('.app-main')!;
  await screen.findByRole('table');
  main.scrollTop = 350;
  fireEvent.scroll(main);
  fireEvent.click(screen.getByRole('button', { name: 'Hide breakdown' }));
  expect(screen.queryByRole('table')).toBeNull();
  expect(main.scrollTop).toBe(350);
  fireEvent.click(screen.getByRole('link', { name: 'Open usage from drawer' }));
  expect(screen.getByRole('table')).toBeTruthy();
  expect(screen.getByText('#usage')).toBeTruthy();
  expect(api.usage).toHaveBeenCalledTimes(1);
});

it('returns to the report on each drawer visit but leaves the period control focused', async () => {
  open([entry({})], '/settings#usage');
  await screen.findByRole('table');
  const panel = screen.getByRole('region', { name: 'Usage' });
  const align = vi.fn();
  panel.scrollIntoView = align;
  const drawer = screen.getByRole('link', { name: 'Open usage from drawer' });
  drawer.focus();
  fireEvent.click(drawer);
  expect(align).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(panel);
  const period = screen.getByRole('button', { name: 'Period' });
  fireEvent.click(period);
  fireEvent.click(screen.getByRole('option', { name: 'Last 30 days' }));
  await waitFor(() => expect(api.usage).toHaveBeenLastCalledWith(30));
  expect(document.activeElement).toBe(period);
  expect(align).toHaveBeenCalledOnce();
  fireEvent.click(drawer);
  expect(align).toHaveBeenCalledTimes(2);
  expect(document.activeElement).toBe(panel);
});

it.each(['/settings#usage', '/settings?tab=usage'])(
  'lets %s take precedence over the previous scroll position of a long list',
  async (address) => {
    sessionStorage.setItem('pm-section-scroll', JSON.stringify({ '/settings': 4000 }));
    const { container } = open([entry({})], address);
    await screen.findByRole('table');
    expect(document.activeElement).toBe(screen.getByRole('region', { name: 'Usage' }));
    expect(container.querySelector('.app-main')!.scrollTop).toBe(0);
  },
);

it('holds a link on the report while defaults load, then respects a manual scroll', async () => {
  let resize!: () => void;
  const disconnect = vi.fn();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(read: () => void) {
        resize = read;
      }
      observe() {}
      disconnect = disconnect;
    },
  );
  const { container } = open([entry({})], '/settings');
  const main = container.querySelector('.app-main')!;
  const panel = screen.getByRole('region', { name: 'Usage' });
  const align = vi.fn();
  panel.scrollIntoView = align;
  await screen.findByRole('button', { name: 'View breakdown' });
  expect(align).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('link', { name: 'Open usage from drawer' }));
  expect(document.activeElement).toBe(panel);
  expect(align).toHaveBeenCalledOnce();
  resize();
  expect(align).toHaveBeenCalledTimes(2);
  main.scrollTop += 70;
  resize();
  expect(disconnect).toHaveBeenCalledOnce();
  expect(align).toHaveBeenCalledTimes(2);
});

it('never labels old totals with a new period when the report fails, and keeps live limits', async () => {
  open([entry({})]);
  await screen.findByRole('rowheader', { name: /Atlas/ });
  vi.mocked(api.usage).mockRejectedValueOnce(new Error('Could not read this period'));
  fireEvent.click(screen.getByRole('button', { name: 'Period' }));
  fireEvent.click(screen.getByRole('option', { name: 'Today' }));
  expect((await screen.findByRole('alert')).textContent).toContain('Could not read this period');
  expect(screen.queryByText('Atlas')).toBeNull();
  expect(screen.queryByText('New input')).toBeNull();
  expect(
    screen.getByRole('meter', { name: 'Codex Weekly limit used' }).getAttribute('aria-valuenow'),
  ).toBe('12');
  fireEvent.click(screen.getByRole('button', { name: 'Period' }));
  fireEvent.click(screen.getByRole('option', { name: 'Last 7 days' }));
  expect(await screen.findByRole('rowheader', { name: /Atlas/ })).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('opens a saved report with its grouping and no invented zero counts', async () => {
  open(
    [entry({ unknown: 1, input: 0, output: 0, cached: 0 })],
    '/settings?by=project&days=30#usage',
  );
  expect(await screen.findByRole('rowheader', { name: /Garden/ })).toBeTruthy();
  expect(screen.getAllByText('Unknown')).toHaveLength(6);
  expect(api.usage).toHaveBeenCalledWith(30);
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
