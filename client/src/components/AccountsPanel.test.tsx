// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CliAccount, ProviderAccounts, SignInState } from '../../../shared/accounts';
import { accountsApi } from './accountsApi';
import { AccountsPanel } from './AccountsPanel';

vi.mock('./accountsApi', () => ({
  accountsApi: {
    list: vi.fn(),
    usage: vi.fn(),
    add: vi.fn(),
    addKey: vi.fn(),
    newKey: vi.fn(),
    startSignIn: vi.fn(),
    signInState: vi.fn(),
    submitCode: vi.fn(async () => {}),
    cancelSignIn: vi.fn(async () => {}),
    check: vi.fn(),
    checkComputer: vi.fn(),
    remove: vi.fn(async () => {}),
    use: vi.fn(async () => {}),
    setPool: vi.fn(async () => {}),
    setPoolMode: vi.fn(async () => {}),
  },
}));

const account = (id: number | null, label: string): CliAccount => ({
  id,
  providerId: 'claude',
  label,
  email: id === null ? null : 'pat@example.com',
  plan: 'Max 5x',
  team: id === 1 ? 'Northwind' : 'Personal',
  status: 'ready',
  reason: null,
  checkedAt: null,
  linked: false,
  copied: false,
  usage: null,
  usageError: null,
});
const provider: ProviderAccounts = {
  providerId: 'claude',
  name: 'Claude',
  pool: false,
  poolMode: 'order',
  noPool: null,
  pasteCode: true,
  methods: ['browser', 'code'],
  accounts: [account(null, 'This computer'), account(1, 'Work'), account(2, 'Home')],
};
const running: SignInState = {
  accountId: 3,
  method: 'browser',
  url: 'https://claude.example/oauth',
  code: null,
  ended: false,
  error: null,
};

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
  vi.mocked(accountsApi.list).mockResolvedValue([provider]);
  vi.mocked(accountsApi.add).mockResolvedValue(account(3, 'Third'));
  vi.mocked(accountsApi.startSignIn).mockResolvedValue(running);
  vi.mocked(accountsApi.signInState).mockResolvedValue(running);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

async function connect() {
  render(<AccountsPanel providerId="claude" onError={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Add account' }));
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  return screen.findByRole('link', { name: 'Open the sign-in page' });
}

describe('AccountsPanel', () => {
  it('lists accounts, and switches the pool', async () => {
    render(<AccountsPanel providerId="claude" onError={() => {}} />);
    // The same address in two teams: both say whose they are.
    expect((await screen.findByText('Work')).closest('li')!.textContent).toContain(
      'pat@example.com · Max 5x · Northwind',
    );
    expect(screen.getByText('Home').closest('li')!.textContent).toContain('Same email as Work');
    fireEvent.click(screen.getByRole('switch'));
    expect(accountsApi.setPool).toHaveBeenCalledWith('claude', true);
  });

  it('removes only after confirming', async () => {
    render(<AccountsPanel providerId="claude" onError={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'More for Work' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove' }));
    expect(accountsApi.remove).not.toHaveBeenCalled();
    const confirm = screen.getByText('Remove Work?').closest('dialog')!;
    fireEvent.click(within(confirm).getByRole('button', { name: 'Remove', hidden: true }));
    await waitFor(() => expect(accountsApi.remove).toHaveBeenCalledWith(1));
  });

  it('connects an account, sends the pasted code and clears the field', async () => {
    const link = await connect();
    expect(link.getAttribute('href')).toBe('https://claude.example/oauth');
    expect(accountsApi.add).toHaveBeenCalledWith('claude');
    const field = screen.getByLabelText('Code from the page, if it shows one') as HTMLInputElement;
    fireEvent.change(field, { target: { value: 'abc' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send code' }));
    expect(accountsApi.submitCode).toHaveBeenCalledWith(3, 'abc');
    expect(field.value).toBe('');
    vi.mocked(accountsApi.signInState).mockResolvedValue({ ...running, ended: true });
    await waitFor(() => expect(screen.queryByRole('link')).toBeNull(), { timeout: 3000 });
    expect(accountsApi.cancelSignIn).not.toHaveBeenCalled();
  });

  it('cancels the sign-in when the dialog closes', async () => {
    await connect();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(accountsApi.cancelSignIn).toHaveBeenCalledWith(3);
  });

  it('says what is left of each, and gives a login of ProjectManager one of its own', async () => {
    const window = { windowMinutes: 300, resetsAt: '2999-01-01T00:00:00Z' };
    const usage = (usedPercent: number) => ({
      providerId: 'claude',
      asOf: '',
      source: '',
      windows: [{ label: '5-hour', usedPercent, ...window }],
    });
    vi.mocked(accountsApi.list).mockResolvedValue([
      {
        ...provider,
        accounts: [
          { ...account(1, 'Work'), usage: usage(43.3) },
          { ...account(2, 'Home'), usage: usage(100), linked: true, status: 'signed-out' },
        ],
      },
    ]);
    render(<AccountsPanel providerId="claude" onError={vi.fn()} />);
    expect(await screen.findByText('5-hour 43% used')).toBeTruthy();
    expect(screen.getByText(/^Limit reached, back/)).toBeTruthy();
    // A sign-in of its own is another one than ProjectManager's.
    fireEvent.click(screen.getByRole('button', { name: 'Sign in to Home' }));
    expect(screen.getByText(/ProjectManager keeps its own/)).toBeTruthy();
  });

  it('says why Antigravity logins do not take turns, and offers the one way to sign in', async () => {
    vi.mocked(accountsApi.list).mockResolvedValue([
      { ...provider, noPool: 'Google can suspend it.', methods: ['code'] },
    ]);
    render(<AccountsPanel providerId="claude" onError={vi.fn()} />);
    expect(await screen.findByText(/Google can suspend it/)).toBeTruthy();
    expect(screen.queryByRole('switch')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add account' }));
    expect(screen.queryByRole('radio')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(accountsApi.startSignIn).toHaveBeenCalledWith(3, 'code'));
  });

  it('lets the owner switch between fill first and spread, and choose the one to fill', async () => {
    vi.mocked(accountsApi.list).mockResolvedValue([
      {
        ...provider,
        pool: true,
        accounts: [
          { ...account(1, 'Work'), inUse: true, usedBy: ['Atlas', 'Forge'] },
          account(2, 'Home'),
        ],
      },
    ]);
    render(<AccountsPanel providerId="claude" onError={vi.fn()} />);
    expect(await screen.findByText(/whose limit resets first/)).toBeTruthy();
    expect(screen.getByText('In use').closest('li')!.textContent).toContain('Used by Atlas, Forge');
    fireEvent.click(screen.getByRole('button', { name: 'More for Work' }));
    expect(screen.queryByRole('menuitem', { name: 'Use this one first' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'More for Home' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Use this one first' }));
    await waitFor(() => expect(accountsApi.use).toHaveBeenCalledWith('claude', 2));
    fireEvent.click(screen.getByRole('button', { name: 'Use accounts' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Spread' }));
    await waitFor(() => expect(accountsApi.setPoolMode).toHaveBeenCalledWith('claude', 'spread'));
  });

  it('adds an API key, says that it costs per use, and shows no plan for it', async () => {
    const key = { ...account(3, 'Account 3'), email: null, plan: null, team: null, apiKey: true };
    vi.mocked(accountsApi.list).mockResolvedValue([
      { ...provider, takesKey: true, pool: true, accounts: [...provider.accounts, key] },
    ]);
    vi.mocked(accountsApi.addKey).mockResolvedValueOnce(key);
    render(<AccountsPanel providerId="claude" onError={vi.fn()} />);
    const row = (await screen.findByText('Account 3')).closest('li')!;
    expect(row.textContent).toBe('Account 3API key, billed per use');
    fireEvent.click(screen.getByRole('button', { name: 'More for Account 3' }));
    expect(screen.queryByRole('menuitem', { name: 'Use this one first' })).toBeNull();
    fireEvent.click(screen.getByRole('menuitem', { name: 'New key' }));
    expect(screen.getByRole('heading', { name: 'New key for Account 3' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add API key' }));
    expect(screen.getByText(/costs money for each use/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Key'), { target: { value: 'fake-key' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(accountsApi.addKey).toHaveBeenCalledWith('claude', 'fake-key'));
  });

  it('adds an OpenCode login by its key, and says why one was refused', async () => {
    const openCode = { ...provider, providerId: 'opencode', name: 'OpenCode', byKey: true };
    vi.mocked(accountsApi.list).mockResolvedValue([{ ...openCode, methods: [] }]);
    vi.mocked(accountsApi.addKey)
      .mockRejectedValueOnce(new Error('OpenCode does not accept this key. It was not saved.'))
      .mockResolvedValueOnce(account(3, 'Third'));
    render(<AccountsPanel providerId="opencode" onError={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add key' }));
    const key = screen.getByLabelText('Key');
    expect(key.getAttribute('type')).toBe('password');
    fireEvent.change(key, { target: { value: 'fake-key' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect((await screen.findByRole('alert')).textContent).toContain('It was not saved');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByLabelText('Key')).toBeNull());
    expect(accountsApi.addKey).toHaveBeenLastCalledWith('opencode', 'fake-key');
  });
});
