// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CliAccount, ProviderAccounts, SignInState } from '../../../shared/accounts';
import { accountsApi } from './accountsApi';
import { AccountsPanel } from './AccountsPanel';

const remoteMock = vi.hoisted(() => ({ remote: false, site: false }));
vi.mock('../remote', () => ({
  isRemoteClient: () => remoteMock.remote,
  isSiteClient: () => remoteMock.site,
}));

vi.mock('./accountsApi', () => ({
  accountsApi: {
    list: vi.fn(),
    usage: vi.fn(),
    connect: vi.fn(),
    addKey: vi.fn(),
    newKey: vi.fn(),
    startSignIn: vi.fn(),
    signInState: vi.fn(),
    submitCode: vi.fn(async () => {}),
    cancelSignIn: vi.fn(async () => {}),
    check: vi.fn(),
    checkComputer: vi.fn(),
    disconnectComputer: vi.fn(async () => ({})),
    remove: vi.fn(async () => {}),
    cancelRemoval: vi.fn(async () => {}),
    use: vi.fn(async () => {}),
    setPool: vi.fn(async () => {}),
    setPoolMember: vi.fn(async () => {}),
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
  attempt: 'first',
  adding: true,
  submitted: false,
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
  vi.mocked(accountsApi.connect).mockResolvedValue(running);
  vi.mocked(accountsApi.startSignIn).mockResolvedValue(running);
  vi.mocked(accountsApi.signInState).mockResolvedValue(running);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
  remoteMock.remote = false;
  remoteMock.site = false;
});

async function connect() {
  render(<AccountsPanel providerId="claude" onError={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Add account' }));
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  return screen.findByRole('link', { name: 'Open the sign-in page' });
}

describe('AccountsPanel', () => {
  it('keeps sign-in distinct from usage, refreshes the pending reading and explains a Google refusal', async () => {
    vi.useFakeTimers();
    const login = { ...account(1, 'Test login'), providerId: 'antigravity' };
    const list = (values: Partial<CliAccount>) => [
      { ...provider, providerId: 'antigravity', accounts: [{ ...login, ...values }] },
    ];
    vi.mocked(accountsApi.list)
      .mockResolvedValueOnce(list({ usagePending: true }))
      .mockResolvedValueOnce(list({ usageError: 'Private CLI output' }))
      .mockResolvedValueOnce(list({ verificationRequired: true, status: 'signed-out' }))
      .mockResolvedValue(
        list({
          usage: {
            providerId: 'antigravity',
            source: 'test',
            asOf: new Date().toISOString(),
            windows: [{ label: 'Weekly', usedPercent: 0, windowMinutes: 10080, resetsAt: null }],
          },
        }),
      );
    await act(async () => {
      render(<AccountsPanel providerId="antigravity" onError={vi.fn()} />);
    });
    expect(screen.getByText('Signed in · Checking usage…')).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(2500));
    expect(screen.getByText('Signed in · Usage unavailable')).toBeTruthy();
    expect(screen.queryByText(/Private CLI/)).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(screen.getByText('Google verification required')).toBeTruthy();
    expect(screen.queryByText('Sign in required')).toBeNull();
    vi.mocked(accountsApi.check).mockResolvedValueOnce(login);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Check it now for Test login' }));
    });
    expect(accountsApi.usage).toHaveBeenCalledWith('antigravity', 1);
    expect(screen.getByText('Weekly 0% used')).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(accountsApi.list).toHaveBeenCalledTimes(4);
  });

  it('lists accounts, and switches the pool', async () => {
    render(<AccountsPanel providerId="claude" onError={() => {}} />);
    // The same address in two teams: both show plan and team badges beside the label.
    const work = (await screen.findByText('Work')).closest('li')!;
    expect(within(work).getByTitle('Plan').textContent).toBe('Max 5x');
    expect(within(work).getByTitle('Team: Northwind').textContent).toBe('Northwind');
    expect(work.textContent).toContain('pat@example.com');
    const home = screen.getByText('Home').closest('li')!;
    expect(within(home).getByTitle('Team: Personal').textContent).toBe('Personal');
    expect(home.textContent).not.toContain('Same email as');
    fireEvent.click(screen.getByRole('switch'));
    expect(accountsApi.setPool).toHaveBeenCalledWith('claude', true);
  });

  it('shows plan and team badges for Codex accounts sharing an email', async () => {
    vi.mocked(accountsApi.list).mockResolvedValue([
      {
        ...provider,
        providerId: 'codex',
        name: 'Codex',
        accounts: [
          {
            ...account(1, 'Work A'),
            providerId: 'codex',
            email: 'dev@example.com',
            plan: 'Team',
            team: 'Acme',
          },
          {
            ...account(2, 'Work B'),
            providerId: 'codex',
            email: 'dev@example.com',
            plan: 'Team',
            team: 'Northwind',
          },
        ],
      },
    ]);
    render(<AccountsPanel providerId="codex" onError={() => {}} />);
    const first = (await screen.findByText('Work A')).closest('li')!;
    const second = screen.getByText('Work B').closest('li')!;
    expect(within(first).getByTitle('Plan').textContent).toBe('Team');
    expect(within(first).getByTitle('Team: Acme').textContent).toBe('Acme');
    expect(within(second).getByTitle('Team: Northwind').textContent).toBe('Northwind');
    expect(second.textContent).not.toContain('Same email as');
  });

  it('updates late workspace names while keeping the pool controls usable', async () => {
    vi.useFakeTimers();
    const codex = {
      ...provider,
      providerId: 'codex',
      name: 'Codex',
      accounts: [1, 2].map((id) => ({
        ...account(id, 'Test ' + id),
        providerId: 'codex',
        team: null,
        plan: 'Team',
      })),
    };
    let waiting = true;
    vi.mocked(accountsApi.list).mockImplementation(async () => [
      waiting
        ? { ...codex, refreshingWorkspaces: true }
        : {
            ...codex,
            accounts: codex.accounts.map((a) => ({ ...a, team: a.id === 1 ? 'North' : 'West' })),
          },
    ]);
    await act(async () => {
      render(<AccountsPanel providerId="codex" onError={vi.fn()} />);
    });
    for (let read = 0; read < 6; read++)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
    expect(screen.getByRole('status').textContent).toContain('Checking workspace names');
    expect((screen.getByRole('switch') as HTMLInputElement).disabled).toBe(false);
    expect(accountsApi.list).toHaveBeenLastCalledWith('codex');
    waiting = false;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(screen.getByTitle('Team: North')).toBeTruthy();
    expect(screen.getByTitle('Team: West')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
    const reads = vi.mocked(accountsApi.list).mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(70000);
    });
    expect(accountsApi.list).toHaveBeenCalledTimes(reads);
  });

  it('uses the server permission in a signed-in view even without a readable parent frame', async () => {
    remoteMock.remote = true;
    const onError = vi.fn();
    vi.mocked(accountsApi.list).mockResolvedValue([{ ...provider, canManagePool: true }]);
    let refuse!: (e: Error) => void;
    vi.mocked(accountsApi.setPool).mockReturnValueOnce(
      new Promise((_, reject) => {
        refuse = reject;
      }),
    );
    render(<AccountsPanel providerId="claude" onError={onError} />);
    const sw = (await screen.findByRole('switch')) as HTMLInputElement;
    fireEvent.click(sw);
    expect(sw.checked).toBe(true);
    expect(screen.getByText('Fill first')).toBeTruthy();
    expect(screen.queryByText('Add account')).toBeNull();
    refuse(new Error('Cannot save this choice.'));
    await waitFor(() => expect(onError).toHaveBeenCalledWith('Cannot save this choice.'));
    expect(sw.checked).toBe(false);
    expect(sw.disabled).toBe(false);
  });

  it('keeps the pool read only when the server denies it even inside a frame', async () => {
    remoteMock.remote = true;
    remoteMock.site = true;
    vi.mocked(accountsApi.list).mockResolvedValue([
      { ...provider, canManagePool: false, pool: true },
    ]);
    render(<AccountsPanel providerId="claude" onError={vi.fn()} />);
    const sw = (await screen.findByRole('switch')) as HTMLInputElement;
    expect(sw.disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'More for Work' })).toBeNull();
    expect(screen.getByText(/Change pool settings/)).toBeTruthy();
  });

  it('shows the terminal login by name and confirms before disconnecting it', async () => {
    render(<AccountsPanel providerId="claude" onError={() => {}} />);
    const def = (await screen.findByText('This computer')).closest('li')!;
    expect(within(def).queryByText('Default')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'More for This computer' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Disconnect' }));
    expect(accountsApi.disconnectComputer).not.toHaveBeenCalled();
    const confirm = screen.getByText('Disconnect This computer?').closest('dialog')!;
    expect(confirm.textContent).toContain('terminal CLI');
    fireEvent.click(within(confirm).getByRole('button', { name: 'Disconnect', hidden: true }));
    await waitFor(() => expect(accountsApi.disconnectComputer).toHaveBeenCalledWith('claude'));
  });

  it('removes only after confirming', async () => {
    render(<AccountsPanel providerId="claude" onError={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'More for Work' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove' }));
    expect(accountsApi.remove).not.toHaveBeenCalled();
    const confirm = screen.getByText('Remove Work?').closest('dialog')!;
    expect(confirm.textContent).toContain('waits for active work');
    expect(confirm.textContent).toContain('automatic selection');
    fireEvent.click(within(confirm).getByRole('button', { name: 'Remove', hidden: true }));
    await waitFor(() => expect(accountsApi.remove).toHaveBeenCalledWith(1));
  });

  it('keeps confirmation open when removal fails', async () => {
    vi.mocked(accountsApi.remove).mockRejectedValueOnce(new Error('Account folder still in use.'));
    render(<AccountsPanel providerId="claude" onError={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'More for Work' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove' }));
    const confirm = screen.getByText('Remove Work?').closest('dialog')!;
    fireEvent.click(within(confirm).getByRole('button', { name: 'Remove' }));
    expect((await within(confirm).findByRole('alert')).textContent).toContain(
      'folder still in use',
    );
    expect(confirm.open).toBe(true);
  });

  it('can cancel a pending removal on this computer and excludes it from the pool count', async () => {
    vi.mocked(accountsApi.list).mockResolvedValueOnce([
      {
        ...provider,
        pool: true,
        accounts: provider.accounts.map((a) =>
          a.id === 1 ? { ...a, removal: 'waiting' as const } : a,
        ),
      },
    ]);
    render(<AccountsPanel providerId="claude" onError={vi.fn()} />);
    expect(await screen.findByText(/Waiting to remove/)).toBeTruthy();
    expect(screen.getByText(/2 of 3 accounts/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'More for Work' }));
    expect(screen.queryByRole('menuitem', { name: 'Remove' })).toBeNull();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Cancel removal' }));
    expect(accountsApi.cancelRemoval).toHaveBeenCalledWith(1);
    await waitFor(() => expect(screen.queryByText(/Waiting to remove/)).toBeNull());
  });

  it('connects an account, sends the pasted code and clears the field', async () => {
    const link = await connect();
    expect(link.getAttribute('href')).toBe('https://claude.example/oauth');
    expect(accountsApi.connect).toHaveBeenCalledWith('claude', 'browser', undefined);
    const field = screen.getByLabelText('Code from the page, if it shows one') as HTMLInputElement;
    fireEvent.change(field, { target: { value: 'abc' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send code' }));
    expect(accountsApi.submitCode).toHaveBeenCalledWith(3, 'abc', 'first');
    expect(field.value).toBe('');
    vi.mocked(accountsApi.signInState).mockResolvedValue({ ...running, ended: true });
    await waitFor(() => expect(screen.queryByRole('link')).toBeNull(), { timeout: 3000 });
    expect(accountsApi.cancelSignIn).not.toHaveBeenCalled();
  });

  it('cancels the sign-in when the dialog closes', async () => {
    await connect();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(accountsApi.cancelSignIn).toHaveBeenCalledWith(3, 'first');
  });

  it('waits for a slow new attempt to cancel it, then refreshes the list', async () => {
    let started!: (state: SignInState) => void;
    vi.mocked(accountsApi.connect).mockReturnValueOnce(
      new Promise((resolve) => {
        started = resolve;
      }),
    );
    render(<AccountsPanel providerId="claude" onError={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add account' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(accountsApi.cancelSignIn).not.toHaveBeenCalled();
    started(running);
    await waitFor(() => expect(accountsApi.cancelSignIn).toHaveBeenCalledWith(3, 'first'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(accountsApi.list).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('Account saved.')).toBeNull();
  });

  it('retries a failed add with a fresh login and keeps the chosen name and method', async () => {
    vi.mocked(accountsApi.connect)
      .mockResolvedValueOnce({
        ...running,
        method: 'code',
        ended: true,
        url: null,
        error: 'Already connected.',
      })
      .mockResolvedValueOnce({ ...running, method: 'code', accountId: 4, attempt: 'second' });
    render(<AccountsPanel providerId="claude" onError={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add account' }));
    fireEvent.change(screen.getByLabelText('Account name (optional)'), {
      target: { value: ' Spare ' },
    });
    fireEvent.click(screen.getByLabelText('With a code, on any device'));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Already connected.');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('link')).toBeTruthy();
    expect(accountsApi.connect).toHaveBeenCalledTimes(2);
    expect(accountsApi.connect).toHaveBeenLastCalledWith('claude', 'code', 'Spare');
    expect(accountsApi.startSignIn).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(accountsApi.cancelSignIn).toHaveBeenCalledWith(4, 'second');
  });

  it('leaves a running attempt open for later and resumes it after a reload without taking the code twice', async () => {
    await connect();
    const next = {
      ...provider,
      accounts: [{ ...account(3, 'Spare'), status: 'signing-in' as const }],
    };
    vi.mocked(accountsApi.list).mockResolvedValue([next]);
    fireEvent.click(screen.getByRole('button', { name: 'Finish later' }));
    await screen.findByRole('button', { name: 'Continue sign-in for Spare' });
    cleanup();
    expect(accountsApi.cancelSignIn).not.toHaveBeenCalled();
    vi.mocked(accountsApi.signInState).mockResolvedValueOnce({ ...running, submitted: true });
    render(<AccountsPanel providerId="claude" onError={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Continue sign-in for Spare' }));
    expect(await screen.findByText(/Code sent/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send code' })).toBeNull();
    expect(accountsApi.signInState).toHaveBeenCalledWith(3);
    expect(accountsApi.connect).toHaveBeenCalledTimes(1);
    expect(accountsApi.startSignIn).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(accountsApi.cancelSignIn).toHaveBeenCalledWith(3, 'first');
  });

  it('offers the terminal sign-in only after a confirmed sign-out', async () => {
    vi.mocked(accountsApi.list).mockResolvedValueOnce([
      { ...provider, accounts: [{ ...account(null, 'Account 1'), status: 'signed-out' }] },
    ]);
    vi.mocked(accountsApi.startSignIn).mockResolvedValueOnce({
      ...running,
      adding: false,
      accountId: null,
    });
    render(<AccountsPanel providerId="claude" onError={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in to Account 1' }));
    expect(screen.getByText(/CLI in your terminal/)).toBeTruthy();
    expect(screen.queryByLabelText('Account name (optional)')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('link');
    expect(accountsApi.startSignIn).toHaveBeenCalledWith('computer-claude', 'browser');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(accountsApi.cancelSignIn).toHaveBeenCalledWith('computer-claude', 'first');
    expect(accountsApi.connect).not.toHaveBeenCalled();
  });

  it('reports a stale attempt once and closes without cancelling the new one', async () => {
    vi.mocked(accountsApi.signInState).mockRejectedValueOnce(
      Object.assign(new Error('Newer sign-in.'), { status: 409 }),
    );
    await connect();
    expect((await screen.findByRole('alert')).textContent).toBe('Newer sign-in.');
    expect(screen.queryByRole('link')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(accountsApi.cancelSignIn).not.toHaveBeenCalled();
  });

  it('disables both add actions at the account limit but still offers renewal', async () => {
    vi.mocked(accountsApi.list).mockResolvedValueOnce([
      {
        ...provider,
        takesKey: true,
        accounts: Array.from({ length: 100 }, (_, i) => account(i || null, 'Test ' + i)),
      },
    ]);
    render(<AccountsPanel providerId="claude" onError={vi.fn()} />);
    await screen.findByText(/limit of 100 accounts/);
    for (const name of ['Add account', 'Add API key']) {
      expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(true);
    }
    fireEvent.click(screen.getByRole('button', { name: 'More for Test 1' }));
    expect(screen.getByRole('menuitem', { name: 'Sign in again' })).toBeTruthy();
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

  it('shows a pool restriction when present, and offers the one way to sign in', async () => {
    vi.mocked(accountsApi.list).mockResolvedValue([
      { ...provider, noPool: 'This provider cannot pool.', methods: ['code'] },
    ]);
    render(<AccountsPanel providerId="claude" onError={vi.fn()} />);
    expect(await screen.findByText(/This provider cannot pool/)).toBeTruthy();
    expect(screen.queryByRole('switch')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add account' }));
    expect(screen.queryByRole('radio')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() =>
      expect(accountsApi.connect).toHaveBeenCalledWith('claude', 'code', undefined),
    );
  });

  it('offers the same pooling controls for Antigravity as for other providers', async () => {
    const agyProvider: ProviderAccounts = {
      ...provider,
      providerId: 'antigravity',
      name: 'Antigravity',
      methods: ['code'],
      pool: true,
      noPool: null,
      accounts: [
        { ...account(null, 'Personal'), providerId: 'antigravity', inUse: true },
        { ...account(2, 'Alt'), providerId: 'antigravity' },
      ],
    };
    vi.mocked(accountsApi.list).mockResolvedValue([agyProvider]);
    render(<AccountsPanel providerId="antigravity" onError={vi.fn()} />);
    const toggle = (await screen.findByRole('switch', {
      name: 'Pool accounts',
    })) as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'More for Alt' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Use this one first' }));
    await waitFor(() => expect(accountsApi.use).toHaveBeenCalledWith('antigravity', 2));
    fireEvent.click(screen.getByRole('button', { name: 'Use accounts' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Spread' }));
    await waitFor(() =>
      expect(accountsApi.setPoolMode).toHaveBeenCalledWith('antigravity', 'spread'),
    );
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
    expect(await screen.findByText(/whose longest limit resets first/)).toBeTruthy();
    expect(screen.getByText('Next').closest('li')!.textContent).toContain('Used by Atlas, Forge');
    fireEvent.click(screen.getByRole('button', { name: 'More for Work' }));
    expect(screen.queryByRole('menuitem', { name: 'Use this one first' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'More for Home' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Use this one first' }));
    await waitFor(() => expect(accountsApi.use).toHaveBeenCalledWith('claude', 2));
    fireEvent.click(screen.getByRole('button', { name: 'Use accounts' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Spread' }));
    await waitFor(() => expect(accountsApi.setPoolMode).toHaveBeenCalledWith('claude', 'spread'));
  });

  it('can exclude and return the computer login without changing the strategy', async () => {
    const pool = { ...provider, pool: true, poolMode: 'spread' as const };
    vi.mocked(accountsApi.list)
      .mockResolvedValueOnce([pool])
      .mockResolvedValue([
        {
          ...pool,
          accounts: pool.accounts.map((a) => (a.id === null ? { ...a, leftOut: true } : a)),
        },
      ]);
    render(<AccountsPanel providerId="claude" onError={vi.fn()} />);
    expect(await screen.findByText(/25%/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'More for This computer' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Leave out of pool' }));
    expect(await screen.findByText('Not in pool')).toBeTruthy();
    expect(accountsApi.setPoolMember).toHaveBeenCalledWith('claude', null, false);
    expect(screen.getByText(/2 of 3 accounts/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'More for This computer' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Put back in pool' }));
    await waitFor(() =>
      expect(accountsApi.setPoolMember).toHaveBeenCalledWith('claude', null, true),
    );
    expect(accountsApi.setPoolMode).not.toHaveBeenCalled();
  });

  it('shows an empty pool and leaves out pay-per-use keys', async () => {
    vi.mocked(accountsApi.list).mockResolvedValue([
      {
        ...provider,
        pool: true,
        accounts: [
          { ...account(null, 'This computer'), leftOut: true },
          { ...account(1, 'Key'), apiKey: true },
        ],
      },
    ]);
    render(<AccountsPanel providerId="claude" onError={vi.fn()} />);
    expect(await screen.findByText(/0 of 1 accounts/)).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('put it back');
    fireEvent.click(screen.getByRole('button', { name: 'More for Key' }));
    expect(screen.queryByRole('menuitem', { name: /pool/i })).toBeNull();
  });

  it('counts signed-in pool accounts and explains when they all need a login', async () => {
    vi.mocked(accountsApi.list).mockResolvedValue([
      {
        ...provider,
        pool: true,
        accounts: [
          { ...account(null, 'This computer'), status: 'signed-out' },
          { ...account(1, 'Another'), status: 'new' },
        ],
      },
    ]);
    render(<AccountsPanel providerId="claude" onError={vi.fn()} />);
    expect(await screen.findByText(/0 of 2 accounts/)).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('Sign in to a pool account');
  });

  it('can restore automatic Fill first after choosing a login explicitly', async () => {
    vi.mocked(accountsApi.list).mockResolvedValue([
      {
        ...provider,
        pool: true,
        accounts: [{ ...account(1, 'Work'), preferred: true, inUse: true }, account(2, 'Home')],
      },
    ]);
    render(<AccountsPanel providerId="claude" onError={vi.fn()} />);
    expect(await screen.findByText('First choice')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'More for Work' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Choose automatically' }));
    await waitFor(() => expect(accountsApi.use).toHaveBeenCalledWith('claude', 'auto'));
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
    await waitFor(() =>
      expect(accountsApi.addKey).toHaveBeenCalledWith('claude', 'fake-key', undefined),
    );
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
    fireEvent.change(screen.getByLabelText('Account name (optional)'), {
      target: { value: ' Other ' },
    });
    fireEvent.change(key, { target: { value: 'fake-key' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect((await screen.findByRole('alert')).textContent).toContain('It was not saved');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByLabelText('Key')).toBeNull());
    expect(accountsApi.addKey).toHaveBeenLastCalledWith('opencode', 'fake-key', 'Other');
    expect(screen.getByRole('status').textContent).toBe('Account saved.');
  });

  it('allows pool controls in a signed-in projectbot.me session while hiding credential actions', async () => {
    remoteMock.remote = true;
    remoteMock.site = true;
    vi.mocked(accountsApi.list).mockResolvedValue([
      {
        ...provider,
        pool: true,
        accounts: [account(null, 'Account 1'), account(1, 'Work')],
      },
    ]);
    render(<AccountsPanel providerId="claude" onError={vi.fn()} />);
    const sw = (await screen.findByRole('switch', { name: 'Pool accounts' })) as HTMLInputElement;
    expect(sw.disabled).toBe(false);
    expect(screen.queryByRole('button', { name: 'Add account' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'More for Work' }));
    expect(screen.getByRole('menuitem', { name: 'Leave out of pool' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Remove' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Disconnect' })).toBeNull();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Leave out of pool' }));
    await waitFor(() => expect(accountsApi.setPoolMember).toHaveBeenCalledWith('claude', 1, false));
    fireEvent.click(sw);
    await waitFor(() => expect(accountsApi.setPool).toHaveBeenCalledWith('claude', false));
  });
});
