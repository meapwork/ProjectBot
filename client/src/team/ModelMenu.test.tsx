// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CliAccount, ProviderAccounts } from '../../../shared/accounts';
import { OWN_LOGIN, type ModelTarget } from '../../../shared/team';
import { api } from '../api';
import { accountsChanged, loginOptions, loginValue } from '../components/useAccounts';
import { forgetModels } from '../components/useModels';
import { ModelMenu } from './ModelMenu';

const future = new Date(Date.now() + 3 * 3_600_000).toISOString();
const asOf = new Date().toISOString();

const makeAccount = (over: Partial<CliAccount> & { providerId: string }): CliAccount => ({
  id: null,
  label: 'Personal',
  email: 'dev@example.com',
  plan: null,
  team: null,
  status: 'ready',
  reason: null,
  checkedAt: asOf,
  linked: false,
  copied: false,
  usage: null,
  usageError: null,
  ...over,
});

const fullUsage = (providerId: string, label = '5-hour') => ({
  providerId,
  asOf,
  source: 'test',
  windows: [{ label, windowMinutes: 300, usedPercent: 100, resetsAt: future }],
});

const openUsage = (providerId: string, label = '5-hour') => ({
  providerId,
  asOf,
  source: 'test',
  windows: [{ label, windowMinutes: 300, usedPercent: 10, resetsAt: future }],
});

const makeProvider = (
  providerId: string,
  name: string,
  accounts: CliAccount[],
  over: Partial<ProviderAccounts> = {},
): ProviderAccounts => ({
  providerId,
  name,
  pool: false,
  poolMode: 'order',
  noPool: null,
  pasteCode: false,
  methods: ['browser'],
  accounts,
  ...over,
});

let accountList: ProviderAccounts[] = [];
let accountFetches = 0;

beforeEach(() => {
  accountFetches = 0;
  accountList = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      let body: unknown = [];
      if (url.includes('/api/accounts')) {
        accountFetches += 1;
        body = accountList;
      } else if (url.includes('/api/agents/providers')) {
        body = ['claude', 'codex', 'antigravity', 'grok', 'opencode'].map((id) => ({
          id,
          available: true,
          version: '1.0.0',
        }));
      } else if (url.includes('/api/agents/models')) {
        body = {
          models: [
            { id: 'm1', label: 'Model One', description: null, efforts: ['low'], isDefault: true },
          ],
          asOf,
          error: null,
        };
      }
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }),
  );
  accountsChanged('codex');
});

afterEach(() => {
  cleanup();
  forgetModels();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('keeps the model, effort and login in one header label that shortens from the end', async () => {
  const login = makeAccount({ providerId: 'codex', id: 2, plan: 'Team', team: 'Workspace' });
  const accounts = [makeProvider('codex', 'Codex', [login])];
  const target = { providerId: 'codex', model: 'm1', reasoningEffort: 'persistent', accountId: 2 };
  const { rerender } = render(
    <ModelMenu name="Scout" target={target} accounts={accounts} onChoose={vi.fn()} />,
  );
  const name = 'Model: Codex, Model One, Persistent, Personal, Team (Workspace)';
  const button = await screen.findByRole('button', { name });
  const label = within(button).getByText('Model One · Persistent · Personal, Team (Workspace)');
  expect(label.classList.contains('truncate')).toBe(true);
  expect(button.title).toContain(name);

  rerender(
    <ModelMenu
      name="Scout"
      target={{ ...target, reasoningEffort: null }}
      accounts={accounts}
      onChoose={vi.fn()}
    />,
  );
  expect(button.textContent).toBe('Model One · Personal, Team (Workspace)');
});

it('opens on the running backup and follows the first choice when it returns', async () => {
  const target = {
    providerId: 'antigravity',
    model: 'helium-high',
    reasoningEffort: null,
    accountId: null,
  };
  const saved = {
    providerId: 'codex',
    model: 'astra',
    reasoningEffort: 'persistent',
    accountId: null,
  };
  const backup = {
    target: { ...saved, accountId: 7 },
    saved,
    reason: 'Limit reached',
    until: future,
  };
  const accounts = [
    makeProvider('antigravity', 'Antigravity', [
      makeAccount({ providerId: 'antigravity', usage: fullUsage('antigravity') }),
    ]),
    makeProvider(
      'codex',
      'Codex',
      [
        makeAccount({ providerId: 'codex' }),
        makeAccount({ providerId: 'codex', id: 7, label: 'Studio' }),
      ],
      { pool: true },
    ),
  ];
  vi.spyOn(api, 'models').mockImplementation(async (provider, _refresh, login) => ({
    asOf,
    error: null,
    models: [
      { id: 'first', label: 'First', description: null, isDefault: true, efforts: [] },
      provider === 'antigravity'
        ? {
            id: 'helium-high',
            label: 'Helium (High)',
            description: null,
            isDefault: false,
            efforts: [],
          }
        : {
            id: 'astra',
            label: login === 7 ? 'Astra' : 'Astra in the pool',
            description: null,
            isDefault: false,
            efforts: ['low', 'persistent'],
          },
    ],
  }));
  const onChoose = vi.fn();
  const props = { name: 'Scout', target, accounts, onChoose, onMore: vi.fn() };
  const { rerender } = render(<ModelMenu {...props} backup={backup} />);
  const trigger = await screen.findByRole('button', {
    name: 'Model: Codex, Astra, Persistent, Studio',
  });
  fireEvent.click(trigger);
  const panel = () => within(screen.getByRole('dialog', { name: 'Model for Scout' }));
  const selected = (name: string) => panel().getByRole('button', { name, pressed: true });
  const setting = (name: string) => panel().getByRole('button', { name }).title;
  expect(selected('Codex')).toBeTruthy();
  expect(selected('Astra')).toBe(document.activeElement);
  expect(setting('Effort')).toBe('Persistent');
  expect(setting('Login')).toBe('Studio');
  expect(panel().getByText(/Pool of 2 accounts/)).toBeTruthy();
  expect(panel().queryByText(/Pinned to/)).toBeNull();
  expect(screen.queryByText(/Limit reached|Back to normal/)).toBeNull();
  expect(screen.queryByText(/0% left/)).toBeNull();
  fireEvent.click(selected('Astra'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  fireEvent.click(trigger);
  fireEvent.click(panel().getByRole('button', { name: 'Antigravity' }));
  expect(panel().getByText('0% left · 5-hour')).toBeTruthy();
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
  fireEvent.click(trigger);
  expect(selected('Codex')).toBeTruthy();
  expect(selected('Astra')).toBeTruthy();

  fireEvent.click(panel().getByRole('button', { name: 'Login' }));
  fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });
  expect(screen.queryByRole('listbox')).toBeNull();
  expect(panel().getByRole('button', { name: 'Login' })).toBe(document.activeElement);
  fireEvent.keyDown(document.body, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(trigger);
  fireEvent.click(trigger);

  rerender(<ModelMenu {...props} />);
  await screen.findByRole('button', { name: 'Model: Antigravity, Helium, High, Personal' });
  expect(selected('Antigravity')).toBeTruthy();
  expect(selected('Helium')).toBeTruthy();
  expect(setting('Effort')).toBe('High');
  expect(onChoose).not.toHaveBeenCalled();
});

it('resets a provider preview when a different backup takes over on the same tool', async () => {
  const target = { providerId: 'grok', model: 'm1', reasoningEffort: null, accountId: null };
  const saved = { ...target, providerId: 'codex' };
  const backup = { target: saved, saved, reason: 'Limit reached', until: null };
  const onChoose = vi.fn();
  const props = { name: 'Scout', target, accounts: [], onChoose };
  const { rerender } = render(<ModelMenu {...props} backup={backup} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Model: Codex, Model One' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Grok' }));
  const second = { ...saved, model: 'next' };
  rerender(<ModelMenu {...props} backup={{ ...backup, target: second, saved: second }} />);
  expect(screen.getByRole('button', { name: 'Model: Codex, next' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Codex', pressed: true })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'next', pressed: true })).toBeTruthy();
  expect(onChoose).not.toHaveBeenCalled();
});

it('fits a folded list and keeps an upward picker still only while searching', async () => {
  const models = Array.from({ length: 12 }, (_, index) => ({
    id: `standard-${index}`,
    label: `Standard ${index}`,
    isDefault: index === 0,
    description: null,
    efforts: [],
  }));
  vi.spyOn(api, 'models').mockResolvedValue({ models, asOf, error: null });
  const target = { providerId: 'codex', model: null, reasoningEffort: null, accountId: null };
  render(<ModelMenu name="Scout" target={target} accounts={[]} onChoose={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: /Model: Codex/ }));
  const panel = await screen.findByRole('dialog');
  const search = await within(panel).findByRole('searchbox', { name: 'Search models' });
  const list = within(panel).getByRole('group', { name: 'Models of Codex' });
  expect(within(list).getAllByRole('button')).toHaveLength(2);
  expect(panel.style.height).toBe('');

  // floatPicker anchors the bottom edge when the button is near the foot of a dialog.
  panel.style.top = 'auto';
  Object.defineProperty(panel, 'offsetHeight', { value: 252 });
  const filter = (value: string) => fireEvent.change(search, { target: { value } });
  filter('Standard');
  expect(within(list).getAllByRole('button')).toHaveLength(12);
  expect(panel.style.height).toBe('252px');
  filter('Standard 11');
  expect(within(list).getAllByRole('button')).toHaveLength(1);
  expect(panel.style.height).toBe('252px');
  filter('');
  expect(panel.style.height).toBe('');
  expect(within(list).getAllByRole('button')).toHaveLength(2);
  panel.style.top = '120px';
  filter('Standard');
  expect(panel.style.height).toBe('');
});

it('keeps both healthy windows visible on the correct login and saves the actual model id', async () => {
  const onChoose = vi.fn();
  const target = { providerId: 'codex', model: null, reasoningEffort: 'low', accountId: 4 };
  const usage = openUsage('codex');
  usage.windows.unshift({
    label: 'Weekly',
    windowMinutes: 10080,
    usedPercent: 40,
    resetsAt: future,
  });
  const provider = makeProvider(
    'codex',
    'Codex',
    [
      makeAccount({ providerId: 'codex', usage: fullUsage('codex') }),
      makeAccount({ providerId: 'codex', id: 4, label: 'Studio', usage }),
    ],
    { pool: true },
  );
  render(
    <ModelMenu
      variant="field"
      name="Scout"
      target={target}
      accounts={[provider]}
      showAccounts
      onChoose={onChoose}
    />,
  );
  const trigger = screen.getByRole('button', { name: /Model: Codex/ });
  await waitFor(() => expect(trigger.textContent).toContain('Model One'));
  expect(trigger.textContent).not.toMatch(/default/i);
  fireEvent.click(trigger);
  const dialog = await screen.findByRole('dialog');
  expect(dialog.textContent).not.toMatch(/default/i);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Login' }));
  expect(screen.getByRole('option', { name: /Studio/ }).textContent).toContain(
    '90% left · 5-hour\n60% left · Weekly',
  );
  expect(screen.getByRole('option', { name: /Personal/ }).textContent).toContain(
    '0% left · 5-hour',
  );
  fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Model One' }));
  expect(onChoose).toHaveBeenCalledWith({ ...target, model: 'm1' });
});

it('keeps expired windows, sign-ins, credits and keys distinct from a measured quota', () => {
  const stale = openUsage('codex');
  stale.windows[0]!.resetsAt = '2000-01-01T00:00:00Z';
  const provider = makeProvider(
    'codex',
    'Codex',
    [
      makeAccount({ providerId: 'codex', usage: stale }),
      makeAccount({ providerId: 'codex', id: 1, usage: null, usageError: 'Offline' }),
      makeAccount({ providerId: 'codex', id: 2, apiKey: true, usage: fullUsage('codex') }),
      makeAccount({ providerId: 'codex', id: 3, status: 'signed-out', usage: openUsage('codex') }),
      makeAccount({
        providerId: 'codex',
        id: 4,
        leftOut: true,
        usage: { ...fullUsage('codex'), creditsAvailable: true },
      }),
    ],
    { pool: true },
  );
  const options = loginOptions([provider], 'codex', null)!;
  expect(options.map((o) => o.hint)).toEqual([
    undefined,
    'Awaiting update',
    'Usage unknown',
    undefined,
    'Sign in required',
    '0% left · 5-hour\nCredits available',
  ]);
  expect(options.at(-1)?.sub).toContain('Not in pool');
});

it('shows pool availability and hides the limit badge unless every pool member is near limit', async () => {
  const codex = makeProvider(
    'codex',
    'Codex',
    [
      makeAccount({ providerId: 'codex', usage: fullUsage('codex') }),
      makeAccount({
        providerId: 'codex',
        id: 2,
        label: 'Account 2',
        email: 'alt@example.com',
        usage: openUsage('codex'),
        inUse: true,
      }),
      makeAccount({
        providerId: 'codex',
        id: 3,
        label: 'Account 3',
        email: 'third@example.com',
        usage: openUsage('codex'),
      }),
    ],
    { pool: true },
  );
  const target: ModelTarget = {
    providerId: 'codex',
    model: 'm1',
    reasoningEffort: null,
    accountId: null,
  };
  const { rerender } = render(
    <ModelMenu
      name="Forge"
      target={target}
      accounts={[codex]}
      onChoose={vi.fn()}
      onMore={vi.fn()}
    />,
  );

  const trigger = screen.getByRole('button', { name: /Model: Codex/ });
  expect(trigger.textContent).toContain('Pool');
  fireEvent.click(trigger);

  const dialog = await screen.findByRole('dialog', { name: 'Model for Forge' });
  expect(dialog.textContent).toContain('Pool of 3 accounts · 2 available');
  expect(within(dialog).queryByText(/0% left/)).toBeNull();

  const allLimited = makeProvider(
    'codex',
    'Codex',
    codex.accounts.map((a) => ({ ...a, usage: fullUsage('codex', 'Weekly') })),
    { pool: true },
  );
  rerender(
    <ModelMenu
      name="Forge"
      target={target}
      accounts={[allLimited]}
      onChoose={vi.fn()}
      onMore={vi.fn()}
    />,
  );
  expect(dialog.textContent).toContain('Pool of 3 accounts');
  expect(dialog.textContent).toContain('0 available');
  expect(within(dialog).getByText('0% left · Weekly')).toBeTruthy();
});

it('counts only fresh plan allowance and keeps excluded logins selectable', async () => {
  const pair = (short: number, week: number) => ({
    ...openUsage('codex'),
    windows: [
      { label: '5-hour', windowMinutes: 300, resetsAt: future, usedPercent: short },
      { label: 'Weekly', windowMinutes: 10080, resetsAt: future, usedPercent: week },
    ],
  });
  const reset = pair(20, 10);
  reset.windows[0]!.resetsAt = '2000-01-01T00:00:00Z';
  const accounts = [
    makeAccount({ providerId: 'codex', usage: pair(100, 40) }),
    makeAccount({ providerId: 'codex', id: 1, label: 'Weekly', usage: pair(20, 100) }),
    makeAccount({ providerId: 'codex', id: 2, label: 'Low', usage: pair(99.8, 95) }),
    makeAccount({ providerId: 'codex', id: 3, label: 'Unknown' }),
    makeAccount({ providerId: 'codex', id: 4, label: 'Reset', usage: reset }),
    makeAccount({
      providerId: 'codex',
      id: 5,
      label: 'Manual',
      leftOut: true,
      usage: pair(10, 10),
    }),
    makeAccount({ providerId: 'codex', id: 6, label: 'Billed', apiKey: true }),
    makeAccount({
      providerId: 'codex',
      id: 7,
      label: 'Expired',
      status: 'signed-out',
      usage: pair(0, 0),
    }),
    makeAccount({
      providerId: 'codex',
      id: 8,
      label: 'Verify',
      verificationRequired: true,
      usage: pair(0, 0),
    }),
    makeAccount({
      providerId: 'codex',
      id: 9,
      label: 'Offline',
      usageError: 'Offline',
      usage: pair(0, 0),
    }),
    makeAccount({
      providerId: 'codex',
      id: 10,
      label: 'Extra',
      usage: { ...pair(100, 0), creditsAvailable: true },
    }),
  ];
  const target = { providerId: 'codex', model: 'm1', reasoningEffort: null, accountId: null };
  const onChoose = vi.fn();
  render(
    <ModelMenu
      name="Fern"
      target={target}
      accounts={[makeProvider('codex', 'Codex', accounts, { pool: true })]}
      onChoose={onChoose}
      showAccounts
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: /Model: Codex/ }));
  expect(await screen.findByText('Pool of 7 accounts · 1 available')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Login' }));
  const list = within(screen.getByRole('listbox'));
  const row = (label: string) => list.getByText(label).closest('li')!;
  const dot = (label: string) => row(label).querySelector('.status-dot');
  for (const label of [
    'Personal',
    'Weekly',
    'Unknown',
    'Reset',
    'Expired',
    'Verify',
    'Offline',
    'Extra',
  ])
    expect(dot(label)?.getAttribute('aria-label')).toBe('No confirmed plan allowance');
  expect(dot('Billed')).toBeNull();
  expect(dot('Pool (7 accounts)')).toBeNull();
  expect(row('Reset').textContent).toContain('Awaiting update');
  expect(row('Low').textContent).toContain('<1% left');
  expect(dot('Low')?.getAttribute('aria-label')).toBe('Plan allowance available');
  expect(dot('Manual')?.getAttribute('aria-label')).toBe('Plan allowance available');
  fireEvent.click(row('Manual'));
  expect(onChoose).toHaveBeenCalledWith({ ...target, accountId: 5 });
});

it('shows pinned pool context for Personal and lets the user return to the pool', async () => {
  const onChoose = vi.fn();
  const grok = makeProvider(
    'grok',
    'Grok',
    [
      makeAccount({ providerId: 'grok', usage: openUsage('grok') }),
      makeAccount({
        providerId: 'grok',
        id: 5,
        label: 'Work',
        email: 'work@example.com',
        usage: openUsage('grok'),
      }),
    ],
    { pool: true },
  );
  const target: ModelTarget = {
    providerId: 'grok',
    model: 'm1',
    reasoningEffort: null,
    accountId: OWN_LOGIN,
  };
  render(
    <ModelMenu
      name="Forge"
      target={target}
      accounts={[grok]}
      onChoose={onChoose}
      onMore={vi.fn()}
    />,
  );

  fireEvent.click(screen.getByRole('button', { name: /Model: Grok/ }));
  const dialog = await screen.findByRole('dialog', { name: 'Model for Forge' });
  expect(dialog.textContent).toContain('Pinned to Personal · pool has 2 accounts');

  fireEvent.click(within(dialog).getByRole('button', { name: 'Login' }));
  fireEvent.click(await screen.findByRole('option', { name: /Pool \(2 accounts\)/ }));
  expect(onChoose).toHaveBeenCalledWith({ ...target, accountId: null });
});

it('omits an unused computer entry without hiding explicit choices or inventing a missing login', () => {
  const providerId = 'opencode';
  const local = makeAccount({ providerId, label: 'Default account', email: null, leftOut: true });
  const saved = makeAccount({ providerId, id: 12, label: 'Studio' });
  const provider = makeProvider(providerId, 'OpenCode', [local, saved], {
    pool: true,
    byKey: true,
  });
  const choices = (id: number | null) => loginOptions([provider], providerId, id)!;
  expect(choices(12).map((o) => o.label)).toEqual(['Pool', 'Studio']);
  expect(choices(OWN_LOGIN).find((o) => o.value === OWN_LOGIN)).toMatchObject({
    label: 'Account 1',
    sub: 'Not in pool',
  });
  local.leftOut = false;
  local.status = 'signed-out';
  expect(choices(null).map((o) => o.label)).toEqual(['Pool', 'Studio']);
  provider.accounts = [saved];
  provider.pool = false;
  expect(choices(null).map((o) => o.label)).toEqual(['Studio']);
  expect(loginValue(null, provider)).toBe(12);
  expect(loginValue(13, provider)).toBe(13);
  expect(choices(13).find((o) => o.value === 13)).toMatchObject({
    disabled: true,
    hint: 'Unavailable',
  });
  expect(choices(12).some((o) => o.value === OWN_LOGIN)).toBe(false);
});

it('shows the automatic Go login without pinning it or offering a billed key as automatic', async () => {
  const providerId = 'opencode';
  const terminal = makeAccount({ providerId, status: 'signed-out' });
  const key = makeAccount({ providerId, id: 7, label: 'Metered', apiKey: true });
  const saved = makeAccount({ providerId, id: 8, label: 'Travel', inUse: true });
  const provider = makeProvider(providerId, 'OpenCode', [terminal, key, saved], { byKey: true });
  const target = { providerId, model: 'opencode-go/sun', accountId: null, reasoningEffort: null };
  const onChoose = vi.fn();
  vi.spyOn(api, 'models').mockResolvedValue({
    asOf,
    error: null,
    models: ['sun', 'moon'].map((id) => ({
      id: 'opencode-go/' + id,
      label: id,
      efforts: [],
      isDefault: id === 'sun',
      description: null,
    })),
  });
  render(
    <ModelMenu
      name="Scout"
      target={target}
      accounts={[provider]}
      showAccounts
      onChoose={onChoose}
    />,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Model: OpenCode, sun, Travel' }));
  expect(screen.getByRole('button', { name: 'Login' }).title).toBe('Travel');
  fireEvent.click(await screen.findByRole('button', { name: 'moon' }));
  expect(onChoose).toHaveBeenCalledWith({ ...target, model: 'opencode-go/moon', accountId: null });
  expect(loginValue(null, provider, 'other/model')).toBe(-1);
  expect(loginValue(null, { ...provider, accounts: [terminal, key] }, target.model)).toBe(-1);
});

it('keeps the chosen Go login through a refresh and waits for the save before changing the model', async () => {
  const providerId = 'opencode';
  const local = makeAccount({
    providerId,
    label: 'Default account',
    email: null,
    status: 'signed-out',
  });
  const saved = makeAccount({ providerId, id: 12, label: 'Studio' });
  const provider = makeProvider(providerId, 'OpenCode', [local, saved], { byKey: true });
  const next = { providerId, model: 'previous', reasoningEffort: null, accountId: 12 };
  let finish!: () => void;
  const saving = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const onChoose = vi.fn().mockReturnValueOnce(saving);
  const menu = (target: ModelTarget, accounts: ProviderAccounts[]) => (
    <ModelMenu name="Scout" target={target} accounts={accounts} showAccounts onChoose={onChoose} />
  );
  const { rerender } = render(menu({ ...next, accountId: OWN_LOGIN }, [provider]));
  fireEvent.click(screen.getByRole('button', { name: /Model: OpenCode/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Login' }));
  fireEvent.click(screen.getByRole('option', { name: /Studio/ }));
  expect(onChoose).toHaveBeenCalledWith(next);
  const model = await screen.findByRole<HTMLButtonElement>('button', { name: 'Model One' });
  expect(model.disabled).toBe(true);
  fireEvent.click(model);
  expect(onChoose).toHaveBeenCalledTimes(1);
  rerender(menu(next, []));
  await act(async () => finish());
  expect(screen.getByRole('button', { name: 'Login' }).title).toBe('Selected login');
  rerender(menu(next, [provider]));
  expect(screen.getByRole('button', { name: 'Login' }).title).toBe('Studio');
  fireEvent.click(await screen.findByRole('button', { name: 'Model One' }));
  expect(onChoose).toHaveBeenLastCalledWith({ ...next, model: 'm1' });
});

it('remembers the preview login per provider when browsing before a model pick', async () => {
  const providerId = 'opencode';
  const provider = makeProvider(providerId, 'OpenCode', [
    makeAccount({ providerId, label: 'Home' }),
    makeAccount({ providerId, id: 4, label: 'Travel' }),
  ]);
  const onChoose = vi.fn();
  const target = { providerId: 'codex', model: 'm1', reasoningEffort: null, accountId: null };
  render(
    <ModelMenu
      name="Scout"
      target={target}
      accounts={[provider]}
      showAccounts
      onChoose={onChoose}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: /Model: Codex/ }));
  fireEvent.click(await screen.findByRole('button', { name: 'OpenCode' }));
  fireEvent.click(screen.getByRole('button', { name: 'Login' }));
  fireEvent.click(screen.getByRole('option', { name: /Travel/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Codex' }));
  fireEvent.click(screen.getByRole('button', { name: 'OpenCode' }));
  expect(screen.getByRole('button', { name: 'Login' }).title).toBe('Travel');
  expect(onChoose).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole('button', { name: 'Model One' }));
  expect(onChoose).toHaveBeenCalledWith({ ...target, providerId, accountId: 4 });
});

it('checks only the terminal login when pooling is off', async () => {
  const agy = makeProvider(
    'antigravity',
    'Antigravity',
    [
      makeAccount({ providerId: 'antigravity', usage: fullUsage('antigravity') }),
      makeAccount({
        providerId: 'antigravity',
        id: 9,
        label: 'Unused',
        email: 'alt@example.com',
        usage: openUsage('antigravity'),
      }),
    ],
    { pool: false },
  );
  const target: ModelTarget = {
    providerId: 'antigravity',
    model: 'm1',
    reasoningEffort: null,
    accountId: null,
  };
  render(
    <ModelMenu name="Iris" target={target} accounts={[agy]} onChoose={vi.fn()} onMore={vi.fn()} />,
  );

  fireEvent.click(screen.getByRole('button', { name: /Model: Antigravity/ }));
  const dialog = await screen.findByRole('dialog', { name: 'Model for Iris' });
  expect(dialog.querySelector('.model-head .badge-attention')?.textContent).toBe(
    '0% left · 5-hour',
  );
  expect(dialog.textContent).not.toContain('Pool of');
});

it('shows Antigravity pool status and open logins when pooling is on', async () => {
  const agy = makeProvider(
    'antigravity',
    'Antigravity',
    [
      makeAccount({ providerId: 'antigravity', usage: fullUsage('antigravity') }),
      makeAccount({
        providerId: 'antigravity',
        id: 9,
        label: 'Alt',
        email: 'alt@example.com',
        usage: openUsage('antigravity'),
      }),
    ],
    { pool: true },
  );
  const target: ModelTarget = {
    providerId: 'antigravity',
    model: 'm1',
    reasoningEffort: null,
    accountId: null,
  };
  render(
    <ModelMenu name="Iris" target={target} accounts={[agy]} onChoose={vi.fn()} onMore={vi.fn()} />,
  );

  fireEvent.click(screen.getByRole('button', { name: /Model: Antigravity/ }));
  const dialog = await screen.findByRole('dialog', { name: 'Model for Iris' });
  expect(dialog.textContent).toContain('Pool of 2 accounts · 1 available');
  expect(dialog.querySelector('.model-head .badge-attention')).toBeNull();
});

it('refreshes account pool state when opening the picker', async () => {
  accountList = [
    makeProvider(
      'claude',
      'Claude Code',
      [
        makeAccount({ providerId: 'claude', usage: openUsage('claude') }),
        makeAccount({
          providerId: 'claude',
          id: 2,
          label: 'Second',
          email: 'alt@example.com',
          usage: openUsage('claude'),
        }),
      ],
      { pool: false },
    ),
  ];
  const target: ModelTarget = {
    providerId: 'claude',
    model: 'm1',
    reasoningEffort: null,
    accountId: null,
  };
  render(<ModelMenu name="Forge" target={target} onChoose={vi.fn()} onMore={vi.fn()} />);

  await waitFor(() => expect(accountFetches).toBeGreaterThanOrEqual(1));
  const before = accountFetches;

  accountList = [{ ...accountList[0]!, pool: true }];
  fireEvent.click(screen.getByRole('button', { name: /Model: Claude Code/ }));

  const dialog = await screen.findByRole('dialog', { name: 'Model for Forge' });
  await waitFor(() => expect(accountFetches).toBeGreaterThan(before));
  await waitFor(() => expect(dialog.textContent).toContain('Pool of 2 accounts'));
});

it('prefetches sibling tools on open so switching along the rail shows models without flashing empty', async () => {
  const target: ModelTarget = {
    providerId: 'codex',
    model: 'm1',
    reasoningEffort: null,
    accountId: null,
  };
  render(<ModelMenu name="Forge" target={target} accounts={[]} onChoose={vi.fn()} />);

  const trigger = screen.getByRole('button', { name: /Model: Codex/ });
  fireEvent.pointerEnter(trigger);
  fireEvent.click(trigger);

  const dialog = await screen.findByRole('dialog', { name: 'Model for Forge' });
  await waitFor(() => expect(within(dialog).getByText('Model One')).toBeTruthy());

  // Switch to another provider in the rail: its prefetched models are already ready immediately.
  fireEvent.click(within(dialog).getByRole('button', { name: 'Claude Code' }));
  expect(within(dialog).queryByText(/Asking Claude Code/)).toBeNull();
  expect(within(dialog).getByText('Model One')).toBeTruthy();
});

it('shows only installed providers in the rail and adds a plus button to open AI providers', async () => {
  const target: ModelTarget = {
    providerId: 'codex',
    model: 'm1',
    reasoningEffort: null,
    accountId: null,
  };
  render(<ModelMenu name="Forge" target={target} accounts={[]} onChoose={vi.fn()} />);

  fireEvent.click(screen.getByRole('button', { name: /Model: Codex/ }));
  const dialog = await screen.findByRole('dialog', { name: 'Model for Forge' });
  const rail = within(dialog).getByRole('group', { name: 'AI providers' });

  await waitFor(() =>
    expect(within(rail).getByRole('button', { name: 'Claude Code' })).toBeTruthy(),
  );
  expect(within(rail).queryByRole('button', { name: 'Muse' })).toBeNull();
  expect(within(rail).queryByRole('button', { name: 'Devin' })).toBeNull();
  expect(within(rail).queryByRole('button', { name: 'Mistral Vibe' })).toBeNull();

  const pushState = vi.spyOn(window.history, 'pushState');
  fireEvent.click(within(rail).getByRole('button', { name: 'Add provider' }));
  expect(pushState).toHaveBeenCalledWith(null, '', '/settings?tab=agents');
  expect(screen.queryByRole('dialog', { name: 'Model for Forge' })).toBeNull();
  pushState.mockRestore();
});

it('keeps the Add provider button available when no providers are installed', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const body = url.includes('/api/agents/providers')
        ? [{ id: 'claude', available: false, version: null }]
        : url.includes('/api/agents/models')
          ? { models: [], asOf, error: null }
          : [];
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }),
  );
  const onChoose = vi.fn();
  const target: ModelTarget = {
    providerId: 'claude',
    model: 'm1',
    reasoningEffort: null,
    accountId: 3,
  };
  render(<ModelMenu name="Forge" target={target} accounts={[]} onChoose={onChoose} />);
  fireEvent.click(screen.getByRole('button', { name: /Model: Claude Code/ }));
  const dialog = await screen.findByRole('dialog', { name: 'Model for Forge' });
  await waitFor(() =>
    expect(dialog.textContent).toContain('No AI providers are installed yet. Add one in Settings.'),
  );
  const rail = within(dialog).getByRole('group', { name: 'AI providers' });
  expect(within(rail).getByRole('button', { name: 'Add provider' })).toBeTruthy();
  expect(within(rail).queryByRole('button', { name: 'Claude Code' })).toBeNull();
  expect(onChoose).not.toHaveBeenCalled();
});
