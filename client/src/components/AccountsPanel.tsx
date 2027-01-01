import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type {
  AccountStatus,
  CliAccount,
  PoolMode,
  ProviderAccounts,
  SignInMethod,
  SignInState,
} from '../../../shared/accounts';
import {
  isCodexFree,
  MAX_PROVIDER_ACCOUNTS,
  needsCodexWorkspace,
  signInTarget,
} from '../../../shared/accounts';
import { isRemoteClient, isSiteClient } from '../remote';
import { serialPoll } from '../lib/serialPoll';
import { accountsChanged, readyMember } from './useAccounts';
import { forgetModels } from './useModels';
import { accountsApi } from './accountsApi';
import { ConfirmDelete } from './ConfirmDelete';
import { ContextMenu, type ContextMenuItem } from './ContextMenu';
import { Dropdown } from './Dropdown';
import { CheckIcon, KeyIcon, MoreIcon, PauseIcon, PlusIcon, RefreshIcon, TrashIcon } from './icons';
import { LoginTags } from './LoginTags';
import { loginName, loginText } from './loginLabel';
import { nearLimit, usageWords } from './accountUsage';
import { BILLED } from './useAccounts';
import './accounts.css';

const STATUS: Record<AccountStatus, string> = {
  new: 'Sign in required',
  'signing-in': 'Signing in',
  ready: 'Ready',
  'signed-out': 'Sign in required',
};
const POLL_MS = 1000;

type Command =
  'use' | 'auto' | 'membership' | 'check' | 'sign-in' | 'remove' | 'disconnect' | 'cancel-removal';

function removalWords(account: CliAccount, provider: ProviderAccounts) {
  if (account.id === null)
    return `This signs out of ${provider.name} on this computer. A terminal CLI that shares its home folder will also be signed out.`;
  const effect = account.linked
    ? 'ProjectBot stops using it. The login stays in ProjectManager.'
    : provider.byKey || account.apiKey
      ? `This deletes the key here${account.apiKey ? ', and the conversations it was used for' : ''}. It stays valid at its provider until you delete it there.`
      : 'This deletes its sign-in and its folder on this computer, including the conversations saved in it.';
  return (
    effect +
    ' ProjectBot waits for active work to finish and for you to close any terminals using this account. Saved choices that use it return to automatic selection.'
  );
}

/** What tells a login apart from the others: its address (when not the label) and who works on it. */
function factsOf(account: CliAccount): string[] {
  return [
    account.apiKey && BILLED,
    account.email && account.email !== loginName(account) ? account.email : null,
    account.usedBy?.length ? `Used by ${account.usedBy.join(', ')}` : null,
  ].filter((fact) => !!fact) as string[];
}

/** Settings: the accounts of one AI tool. */
export function AccountsPanel({
  providerId,
  onError,
  onUses,
}: {
  providerId: string;
  onError: (message: string) => void;
  /** Hears how many bots use the tool. */
  onUses?: (bots: number) => void;
}) {
  const [provider, setProvider] = useState<ProviderAccounts | null>(null);
  const [connecting, setConnecting] = useState<{
    account: CliAccount | null;
    /** An API key, and not a sign-in. */
    byKey: boolean;
  } | null>(null);
  const [menu, setMenu] = useState<{
    account: CliAccount;
    x: number;
    y: number;
    anchor: HTMLElement;
  } | null>(null);
  const [removing, setRemoving] = useState<CliAccount | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const revision = useRef(0);
  const retriedTeam = useRef(false);
  const waitingForRemoval = useRef(false);
  // Only the local owner can manage credentials. The site can change pool preferences.
  const local = !isRemoteClient();
  const canManagePool = provider?.canManagePool ?? (local || isSiteClient());

  const load = useCallback(() => {
    const request = ++revision.current;
    return accountsApi.list(providerId).then(
      (all) => {
        if (request !== revision.current) return;
        const own = all.find((p) => p.providerId === providerId);
        const pending = !!own?.accounts.some((a) => a.removal);
        if (waitingForRemoval.current && !pending) {
          forgetModels(providerId);
          accountsChanged(providerId);
        }
        waitingForRemoval.current = pending;
        setProvider(own ?? null);
        if (own) onUses?.(own.bots ?? 0);
      },
      (e: Error) => {
        if (request === revision.current) onError(e.message);
      },
    );
  }, [providerId, onError, onUses]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    retriedTeam.current = false;
  }, [providerId]);
  useEffect(() => {
    if (!provider || busy || connecting || provider.providerId !== 'codex') return;
    const pending = provider.refreshingWorkspaces;
    // Long lists can take several rounds of lookups. A failed request gets one later retry.
    if (!pending && (retriedTeam.current || !provider.accounts.some(needsCodexWorkspace))) return;
    const timer = window.setTimeout(
      () => {
        if (!pending) retriedTeam.current = true;
        void load();
      },
      pending ? 2000 : 61_000,
    );
    return () => window.clearTimeout(timer);
  }, [provider, load, busy, connecting]);

  const changed = useCallback(() => {
    forgetModels(providerId);
    accountsChanged(providerId);
    return load();
  }, [providerId, load]);
  const closeLogin = useCallback(
    (success: boolean) => {
      setConnecting(null);
      setSaved(success);
      void changed();
    },
    [changed],
  );
  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => setSaved(false), 5000);
    return () => window.clearTimeout(timer);
  }, [saved]);
  const readingUsage = provider?.accounts.some((a) => a.usagePending && !a.removal);
  const missingUsage = provider?.accounts.some(
    (a) =>
      a.status === 'ready' && !a.apiKey && !a.removal && a.usageError && !a.usage?.windows.length,
  );
  // Listing reads the server's cached plan. Only the server decides when to retry the provider.
  useEffect(() => {
    if (busy || connecting || (!readingUsage && !missingUsage)) return;
    let first = true;
    return serialPoll(
      async () => {
        if (!first) await load();
        first = false;
      },
      readingUsage ? 2500 : 30_000,
      { pauseWhenHidden: true },
    );
  }, [busy, connecting, readingUsage, missingUsage, load]);
  useEffect(() => {
    if (
      busy ||
      connecting ||
      !provider?.accounts.some((a) => a.status === 'signing-in' || a.removal)
    )
      return;
    const timer = window.setTimeout(() => void load(), 2500);
    return () => window.clearTimeout(timer);
  }, [provider, connecting, busy, load]);
  async function act(fn: () => Promise<unknown>, preview?: ProviderAccounts) {
    if (busy) return;
    ++revision.current;
    setSaved(false);
    setBusy(true);
    if (preview) setProvider(preview);
    try {
      await fn();
    } catch (e) {
      if (preview) setProvider(provider);
      onError((e as Error).message);
    }
    // A slow account refresh must not hold the controls after the choice is saved.
    void changed();
    setBusy(false);
  }

  if (!provider || provider.providerId !== providerId)
    return <p className="faint">Loading accounts…</p>;

  const { accounts } = provider;
  const full = accounts.length >= MAX_PROVIDER_ACCOUNTS;
  const fills = provider.pool && provider.poolMode === 'order';
  const eligible = accounts.filter((a) => !a.apiKey);
  const members = accounts.filter(readyMember);
  const canRestore = eligible.some((a) => !a.removal && a.leftOut && a.status === 'ready');
  const preferred = members.find((a) => a.preferred);
  const hasFree = members.some((a) => isCodexFree(providerId, a.plan));
  const itemsOf = (account: CliAccount): ContextMenuItem<Command>[] => {
    if (account.removal)
      return local && account.removal === 'waiting'
        ? [{ command: 'cancel-removal', label: 'Cancel removal', icon: <RefreshIcon /> }]
        : [];
    if (account.status === 'signing-in') return [];
    const borrowed = account.linked || account.copied;
    const known = account.status === 'ready' || account.status === 'signed-out';
    const canPool = canManagePool && provider.pool && !account.apiKey;
    return [
      ...(canPool && fills && account.preferred
        ? [{ command: 'auto' as const, label: 'Choose automatically', icon: <RefreshIcon /> }]
        : []),
      ...(canPool && fills && !account.leftOut && account.status === 'ready' && !account.inUse
        ? [
            {
              command: 'use' as const,
              label: 'Use this one first',
              icon: <CheckIcon />,
              disabled: !!nearLimit(account),
            },
          ]
        : []),
      ...(canPool
        ? [
            {
              command: 'membership' as const,
              label: account.leftOut ? 'Put back in pool' : 'Leave out of pool',
              icon: account.leftOut ? <PlusIcon /> : <PauseIcon />,
            },
          ]
        : []),
      ...(account.id === null || (local && known)
        ? [{ command: 'check' as const, label: 'Check it now', icon: <RefreshIcon /> }]
        : []),
      ...(local &&
      account.id === null &&
      account.status === 'ready' &&
      provider.providerId !== 'opencode'
        ? [
            {
              command: 'disconnect' as const,
              label: 'Disconnect',
              icon: <TrashIcon />,
              danger: true,
              divider: true,
            },
          ]
        : []),
      ...(local && account.id !== null
        ? [
            // Otherwise its button is on the row.
            ...(account.status === 'ready' || account.verificationRequired
              ? [
                  {
                    command: 'sign-in' as const,
                    label:
                      provider.byKey || account.apiKey
                        ? 'New key'
                        : borrowed
                          ? 'Sign in here'
                          : 'Sign in again',
                    ...(borrowed ? { sub: 'A sign-in of its own for ProjectBot' } : {}),
                    icon: <KeyIcon />,
                  },
                ]
              : []),
            {
              command: 'remove' as const,
              label: 'Remove',
              icon: <TrashIcon />,
              danger: true,
              divider: account.status === 'ready',
            },
          ]
        : []),
    ];
  };
  const pick = (account: CliAccount, command: Command) => {
    setMenu(null);
    if (command === 'use' || command === 'auto') {
      const choice = command === 'auto' ? 'auto' : account.id;
      void act(() => accountsApi.use(providerId, choice), {
        ...provider,
        accounts: accounts.map((a) => ({
          ...a,
          preferred: a.id === choice,
          inUse: a.id === choice,
        })),
      });
    } else if (command === 'membership')
      void act(() => accountsApi.setPoolMember(providerId, account.id, !!account.leftOut), {
        ...provider,
        accounts: accounts.map((a) =>
          a.id === account.id ? { ...a, leftOut: !a.leftOut, preferred: false, inUse: false } : a,
        ),
      });
    else if (command === 'sign-in')
      setConnecting({ account, byKey: !!(provider.byKey || account.apiKey) });
    else if (command === 'cancel-removal') void act(() => accountsApi.cancelRemoval(account.id!));
    else if (command === 'remove' || command === 'disconnect') setRemoving(account);
    else
      void act(async () => {
        const { status } =
          account.id === null
            ? await accountsApi.checkComputer(providerId)
            : await accountsApi.check(account.id);
        if (status === 'ready') await accountsApi.usage(providerId, account.id);
      });
  };

  return (
    <>
      <section className="panel" aria-label="Accounts">
        <div className="panel-header">
          <h2>Accounts</h2>
          {local && (
            <span className="tool-actions">
              {provider.takesKey && (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy || full}
                  onClick={() => setConnecting({ account: null, byKey: true })}
                >
                  <KeyIcon size={14} /> Add API key
                </button>
              )}
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy || full}
                onClick={() => setConnecting({ account: null, byKey: !!provider.byKey })}
              >
                <PlusIcon size={14} /> {provider.byKey ? 'Add key' : 'Add account'}
              </button>
            </span>
          )}
        </div>
        {saved && !connecting && (
          <p className="accounts-note" role="status">
            Account saved.
          </p>
        )}
        {provider.refreshingWorkspaces && (
          <p className="muted accounts-note" role="status">
            Checking workspace names…
          </p>
        )}
        {full && local && (
          <p className="muted accounts-note">
            This tool has reached its limit of {MAX_PROVIDER_ACCOUNTS} accounts.
          </p>
        )}
        {provider.noPool ? (
          <p className="muted accounts-note">
            {provider.noPool} You can still choose one for each bot and each backup.
          </p>
        ) : provider.pool || eligible.length > 1 ? (
          <>
            <label className="tool-setting">
              <span className="tool-words">
                <b>Pool accounts</b>
                <span className="muted">
                  {provider.pool
                    ? `${members.length} of ${eligible.length} accounts in the pool. Bots with a chosen account keep it.`
                    : 'Let bots share available accounts. Bots with a chosen account keep it.'}
                </span>
                {provider.pool && members.length === 0 && (
                  <span role="status">
                    {canRestore
                      ? 'Use an account’s menu to put it back in the pool.'
                      : 'Sign in to a pool account on the computer running ProjectBot.'}
                  </span>
                )}
                {provider.pool && hasFree && (
                  <span className="muted">Free accounts take a turn when other plans run low.</span>
                )}
                {!canManagePool && (
                  <span className="muted">
                    Change pool settings on this computer or through projectbot.me.
                  </span>
                )}
              </span>
              <input
                type="checkbox"
                role="switch"
                aria-label="Pool accounts"
                checked={provider.pool}
                disabled={busy || !canManagePool}
                onChange={(e) => {
                  const on = e.target.checked;
                  void act(() => accountsApi.setPool(providerId, on), {
                    ...provider,
                    pool: on,
                    poolMode: 'order',
                    accounts: accounts.map((a) => ({
                      ...a,
                      preferred: false,
                      inUse: false,
                      leftOut: false,
                    })),
                  });
                }}
              />
            </label>
            {provider.pool && (
              <div className="tool-setting">
                <span className="tool-words">
                  <b>Use accounts</b>
                  <span className="muted">
                    {fills
                      ? preferred
                        ? `Use ${loginText(preferred)} first until it nears a limit.`
                        : 'Start with the account whose longest limit resets first. Switch when it runs low.'
                      : 'Share the remaining allowance across bots. A chat moves only for over 25% more per bot or when its account runs low.'}
                  </span>
                </span>
                <Dropdown
                  label="Use accounts"
                  disabled={busy || !canManagePool}
                  value={provider.poolMode}
                  options={[
                    { value: 'order' as PoolMode, label: 'Fill first' },
                    { value: 'spread' as PoolMode, label: 'Spread' },
                  ]}
                  onChange={(mode) => {
                    if (busy || mode === provider.poolMode) return;
                    void act(() => accountsApi.setPoolMode(providerId, mode), {
                      ...provider,
                      poolMode: mode,
                      accounts: accounts.map((a) => ({ ...a, preferred: false, inUse: false })),
                    });
                  }}
                />
              </div>
            )}
          </>
        ) : null}
        <ul className="accounts-list" aria-label="Accounts">
          {accounts.map((account) => {
            const near = account.status === 'ready' ? nearLimit(account) : null;
            const resuming = account.status === 'signing-in';
            const canConnect =
              account.id !== null ||
              (provider.methods.length > 0 &&
                (resuming || (account.status === 'signed-out' && !account.reason)));
            const items = itemsOf(account);
            return (
              <li key={account.id ?? 'computer'} className="tool-setting">
                <span className="tool-words">
                  <span className="account-title">
                    <b>{loginName(account)}</b>
                    <LoginTags account={account} />
                    {provider.pool && account.leftOut && <span className="badge">Not in pool</span>}
                  </span>
                  {account.removal ? (
                    <span role="status" className="muted">
                      {account.removal === 'waiting'
                        ? 'Waiting to remove. Active work can finish. Close any terminals using this account.'
                        : 'Removing account…'}
                    </span>
                  ) : (
                    account.status !== 'ready' && (
                      <span className="accounts-out">
                        {account.verificationRequired
                          ? 'Google verification required'
                          : STATUS[account.status]}
                      </span>
                    )
                  )}
                  <span className="muted">{factsOf(account).join(' · ')}</span>
                  {!account.apiKey && !account.removal && (
                    <span className="muted accounts-usage">{usageWords(account)}</span>
                  )}
                  {account.reason && <span className="muted">{account.reason}</span>}
                </span>
                {!account.removal && account.verificationRequired && local ? (
                  <button
                    type="button"
                    className="btn btn-sm account-verify"
                    disabled={busy}
                    aria-label={`Check it now for ${account.label}`}
                    onClick={() => pick(account, 'check')}
                  >
                    <RefreshIcon size={14} /> Check it now
                  </button>
                ) : !account.removal && account.status !== 'ready' && local && canConnect ? (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={busy}
                    aria-label={`${resuming ? 'Continue sign-in for' : 'Sign in to'} ${account.label}`}
                    onClick={() =>
                      setConnecting({ account, byKey: !!(provider.byKey || account.apiKey) })
                    }
                  >
                    {provider.byKey || account.apiKey
                      ? 'New key'
                      : resuming
                        ? 'Continue sign-in'
                        : 'Sign in'}
                  </button>
                ) : near ? (
                  <span className="badge badge-danger">{near}</span>
                ) : provider.pool && account.inUse ? (
                  <span className="badge badge-done">
                    {account.preferred ? 'First choice' : 'Next'}
                  </span>
                ) : null}
                {items.length > 0 && (
                  <button
                    type="button"
                    className="icon-btn accounts-more"
                    aria-label={`More for ${account.label}`}
                    aria-haspopup="menu"
                    aria-expanded={menu?.account.id === account.id}
                    disabled={busy}
                    onClick={(e) => {
                      const at = e.currentTarget.getBoundingClientRect();
                      const anchor = e.currentTarget;
                      setMenu((open) =>
                        open?.account.id === account.id
                          ? null
                          : { account, x: at.right, y: at.bottom + 4, anchor },
                      );
                    }}
                  >
                    <MoreIcon size={18} />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
        {menu && (
          <ContextMenu
            x={menu.x}
            y={menu.y}
            anchor={menu.anchor}
            label={`More for ${menu.account.label}`}
            items={itemsOf(menu.account)}
            onPick={(command) => pick(menu.account, command)}
            onClose={() => {
              setMenu(null);
              menu.anchor.focus();
            }}
          />
        )}
      </section>
      {removing && (
        <ConfirmDelete
          hideTrigger
          open
          onDismiss={() => setRemoving(null)}
          label={removing.id === null ? `Disconnect ${removing.label}` : `Remove ${removing.label}`}
          heading={
            removing.id === null ? `Disconnect ${removing.label}?` : `Remove ${removing.label}?`
          }
          message={removalWords(removing, provider)}
          confirmLabel={removing.id === null ? 'Disconnect' : 'Remove'}
          onConfirm={async () => {
            ++revision.current;
            setBusy(true);
            setSaved(false);
            try {
              if (removing.id === null) await accountsApi.disconnectComputer(providerId);
              else await accountsApi.remove(removing.id);
            } finally {
              // ConfirmDelete keeps the prompt open when the server refuses removal.
              void changed();
              setBusy(false);
            }
          }}
        />
      )}
      {connecting?.byKey && (
        <KeyDialog provider={provider} account={connecting.account} onClose={closeLogin} />
      )}
      {connecting && !connecting.byKey && (
        <SignInDialog provider={provider} account={connecting.account} onClose={closeLogin} />
      )}
    </>
  );
}

const KEYS_FROM: Record<string, { name: string; href: string }> = {
  claude: { name: 'platform.claude.com', href: 'https://platform.claude.com/settings/keys' },
  codex: { name: 'platform.openai.com', href: 'https://platform.openai.com/api-keys' },
  antigravity: { name: 'aistudio.google.com', href: 'https://aistudio.google.com/apikey' },
  grok: { name: 'console.x.ai', href: 'https://console.x.ai' },
  opencode: { name: 'opencode.ai', href: 'https://opencode.ai/auth' },
  copilot: { name: 'github.com', href: 'https://github.com/settings/tokens' },
  mistral: { name: 'console.mistral.ai', href: 'https://console.mistral.ai/api-keys' },
};

function AccountName({ value, onChange }: { value: string; onChange: (name: string) => void }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>Account name (optional)</label>
      <input
        id={id}
        className="input"
        autoComplete="off"
        maxLength={60}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

/** A login that is a key. It is asked about before it is saved, and cannot be read again here. */
function KeyDialog({
  provider,
  account,
  onClose,
}: {
  provider: ProviderAccounts;
  account: CliAccount | null;
  onClose: (saved: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  const from = KEYS_FROM[provider.providerId];
  const [key, setKey] = useState('');
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      if (account?.id) await accountsApi.newKey(account.id, key);
      else await accountsApi.addKey(provider.providerId, key, label.trim() || undefined);
      onClose(true);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      aria-labelledby={`${id}-title`}
      onCancel={(e) => {
        if (busy) e.preventDefault();
      }}
      onClose={() => onClose(false)}
    >
      <form onSubmit={save}>
        <div className="dialog-body">
          <h2 id={`${id}-title`}>
            {account
              ? `New key for ${account.label}`
              : provider.byKey
                ? `Add an ${provider.name} Go key`
                : `Add an API key for ${provider.name}`}
          </h2>
          <p>
            {from ? (
              <>
                You find it on{' '}
                <a href={from.href} target="_blank" rel="noreferrer">
                  {from.name}
                </a>
                , under API keys.{' '}
              </>
            ) : null}
            {provider.keyLocalOnly
              ? `${provider.name} checks this key when a chat starts. It is kept encrypted on this computer.`
              : 'It is checked there now and kept encrypted on this computer.'}
          </p>
          {!provider.byKey && (
            <p>
              A key costs money for each use, so it is never in the pool. Only the bots and backups
              where you choose it use it. A bot that may run any command could read it.
            </p>
          )}
          {!account && <AccountName value={label} onChange={setLabel} />}
          <div className="field">
            <label htmlFor={`${id}-key`}>Key</label>
            <input
              id={`${id}-key`}
              className="input"
              type="password"
              autoComplete="off"
              maxLength={500}
              disabled={busy}
              value={key}
              required
              onChange={(e) => setKey(e.target.value)}
            />
          </div>
          {error && (
            <p className="error-banner" role="alert">
              {error}
            </p>
          )}
        </div>
        <div className="dialog-footer">
          <span />
          <div className="actions">
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => dialog.current?.close()}
            >
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'Checking it…' : 'Save'}
            </button>
          </div>
        </div>
      </form>
    </dialog>
  );
}

function SignInDialog({
  provider,
  account,
  onClose,
}: {
  provider: ProviderAccounts;
  account: CliAccount | null;
  onClose: (saved: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const { providerId } = provider;
  const resume = account?.status === 'signing-in';
  const [label, setLabel] = useState(account?.label ?? '');
  const [method, setMethod] = useState<SignInMethod>(provider.methods[0] ?? 'browser');
  const [state, setState] = useState<SignInState | null>(null);
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [copied, setCopied] = useState(false);
  const [sending, setSending] = useState(false);
  const [busy, setBusy] = useState(resume);
  const [error, setError] = useState<string | null>(null);
  const [pollError, setPollError] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [closing, setClosing] = useState(false);
  const cancelled = useRef(false);
  const mounted = useRef(false);
  const adding = !account || state?.adding;
  const waiting = state && !state.ended && !unavailable;
  const loading = resume && !state && busy;
  const receive = useCallback(
    (next: SignInState) => {
      if (!mounted.current || cancelled.current) return;
      setPollError(null);
      if (next.ended && !next.error) return onClose(true);
      if (next.ended) {
        setCode('');
        setError(null);
      }
      setMethod(next.method);
      setState(next);
    },
    [onClose],
  );

  // Navigation leaves the CLI running. Only an explicit cancellation stops it.
  useEffect(() => {
    mounted.current = true;
    if (!dialog.current?.open) dialog.current?.showModal();
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!resume || !account) return;
    let live = true;
    void accountsApi.signInState(signInTarget(providerId, account.id)).then(
      (next) => {
        if (!live) return;
        setBusy(false);
        receive(next);
      },
      (e: Error) => {
        if (!live) return;
        setBusy(false);
        setUnavailable(true);
        setError(e.message);
      },
    );
    return () => {
      live = false;
    };
  }, [resume, account, providerId, receive]);

  useEffect(() => {
    if (!state || !waiting || closing) return;
    let live = true;
    const timer = window.setTimeout(() => {
      void accountsApi.signInState(signInTarget(providerId, state.accountId), state.attempt).then(
        (next) => {
          if (live) receive(next);
        },
        (e: Error & { status?: number }) => {
          if (!live) return;
          setPollError(e.message);
          if (e.status && e.status >= 400 && e.status < 500) {
            setCode('');
            setUnavailable(true);
          } else setState({ ...state });
        },
      );
    }, POLL_MS);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [state, waiting, closing, providerId, receive]);

  async function cancel(current: SignInState) {
    try {
      if (!current.ended)
        await accountsApi.cancelSignIn(
          signInTarget(providerId, current.accountId),
          current.attempt,
        );
      if (mounted.current) onClose(current.ended && !current.error);
    } catch (e) {
      cancelled.current = false;
      setClosing(false);
      setState(current);
      setError((e as Error).message);
    }
  }

  function close() {
    if (cancelled.current) return;
    if (loading || unavailable || (!waiting && !busy)) return onClose(false);
    cancelled.current = true;
    setClosing(true);
    setCode('');
    // A slow start supplies its attempt below. Never cancel a newer attempt in another tab.
    if (waiting) void cancel(state);
  }

  async function start(event: FormEvent) {
    event.preventDefault();
    if (busy || waiting || unavailable || closing) return;
    setBusy(true);
    setError(null);
    setState(null);
    setSent(false);
    setCopied(false);
    setCode('');
    try {
      const next = adding
        ? await accountsApi.connect(providerId, method, label.trim() || undefined)
        : await accountsApi.startSignIn(signInTarget(providerId, account.id), method);
      if (cancelled.current) await cancel(next);
      else receive(next);
    } catch (e) {
      if (!mounted.current) return;
      if (cancelled.current) return onClose(false);
      setError((e as Error).message);
      // A lost response may already have launched the CLI. Refresh the list before trying again.
      if (!(e instanceof Error && 'status' in e)) setUnavailable(true);
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!waiting || !code.trim() || sending || sent || state.submitted || closing) return;
    const pasted = code;
    setCode('');
    setError(null);
    setSending(true);
    try {
      await accountsApi.submitCode(
        signInTarget(providerId, state.accountId),
        pasted,
        state.attempt,
      );
      setSent(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby={headingId}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <div className="dialog-body">
        <h2 id={headingId}>
          {account && !adding ? `Sign in to ${account.label}` : `Add a ${provider.name} account`}
        </h2>
        {loading && <p role="status">Checking sign-in…</p>}
        {!waiting && !unavailable && !loading && (
          <form id={`${headingId}-start`} onSubmit={start}>
            {adding && <AccountName value={label} onChange={setLabel} />}
            {account?.id === null && (
              <p>This also signs in the {provider.name} CLI in your terminal.</p>
            )}
            {account && (account.linked || account.copied) && (
              <p>
                Until now this login came from ProjectManager. ProjectBot gets one of its own for
                the same account, and ProjectManager keeps its own.
              </p>
            )}
            {provider.methods.length > 1 && (
              <fieldset className="accounts-method" disabled={busy}>
                <legend>How to sign in</legend>
                <label>
                  <input
                    type="radio"
                    checked={method === 'browser'}
                    onChange={() => setMethod('browser')}
                  />
                  In a browser on this computer
                </label>
                <label>
                  <input
                    type="radio"
                    checked={method === 'code'}
                    onChange={() => setMethod('code')}
                  />
                  With a code, on any device
                </label>
              </fieldset>
            )}
          </form>
        )}
        {waiting && (
          <div aria-live="polite">
            {sent || state.submitted ? (
              <p className="accounts-wait faint">
                <span className="accounts-spinner" aria-hidden="true" />
                Code sent. Finishing the {provider.name} sign-in…
              </p>
            ) : (
              <>
                {state.url ? (
                  <p className="accounts-step">
                    <a href={state.url} target="_blank" rel="noreferrer">
                      Open the sign-in page
                    </a>
                    {(() => {
                      try {
                        const u = new URL(state.url);
                        return (
                          <span className="faint">
                            {' '}
                            ({u.host}
                            {u.pathname !== '/' ? u.pathname : ''})
                          </span>
                        );
                      } catch {
                        return null;
                      }
                    })()}
                  </p>
                ) : (
                  <p className="accounts-wait faint">
                    <span className="accounts-spinner" aria-hidden="true" />
                    Waiting for {provider.name}…
                  </p>
                )}
                {state.code && (
                  <p>
                    Enter <code className="accounts-code">{state.code}</code> on that page.{' '}
                    {navigator.clipboard?.writeText && (
                      <button
                        className="btn btn-sm"
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(state.code!).then(
                            () => setCopied(true),
                            () => setError('Select the code and copy it manually.'),
                          );
                        }}
                      >
                        {copied ? 'Copied' : 'Copy code'}
                      </button>
                    )}
                  </p>
                )}
                {provider.pasteCode && (
                  <form className="accounts-paste" onSubmit={submit}>
                    <div className="field">
                      <label htmlFor={`${headingId}-code`}>
                        Code from the page, if it shows one
                      </label>
                      {providerId === 'antigravity' && (
                        <span className="faint">
                          Paste the authorization code or the full URL of the callback page.
                        </span>
                      )}
                      <input
                        id={`${headingId}-code`}
                        className="input"
                        type="password"
                        autoComplete="off"
                        maxLength={2000}
                        disabled={sending || closing}
                        value={code}
                        onChange={(e) => setCode(e.target.value)}
                      />
                    </div>
                    <button
                      type="submit"
                      className="btn"
                      disabled={!code.trim() || sending || closing}
                    >
                      Send code
                    </button>
                  </form>
                )}
              </>
            )}
          </div>
        )}
        {(pollError ?? error ?? state?.error) && (
          <p className="error-banner" role="alert">
            {pollError ?? error ?? state?.error}
          </p>
        )}
      </div>
      <div className="dialog-footer">
        <span />
        <div className="actions">
          <button type="button" className="btn" disabled={closing} onClick={close}>
            {closing ? 'Cancelling…' : waiting || (busy && !loading) ? 'Cancel' : 'Close'}
          </button>
          {waiting && (
            <button type="button" className="btn" disabled={closing} onClick={() => onClose(false)}>
              Finish later
            </button>
          )}
          {!waiting && !unavailable && !loading && (
            <button
              type="submit"
              form={`${headingId}-start`}
              className="btn btn-primary"
              disabled={busy}
            >
              {busy ? 'Starting…' : 'Continue'}
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
}
