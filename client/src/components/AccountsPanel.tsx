import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type {
  AccountStatus,
  CliAccount,
  PoolMode,
  ProviderAccounts,
  SignInMethod,
  SignInState,
} from '../../../shared/accounts';
import { isRemoteClient } from '../remote';
import { accountsApi } from './accountsApi';
import { ConfirmDelete } from './ConfirmDelete';
import { ContextMenu, type ContextMenuItem } from './ContextMenu';
import { Dropdown } from './Dropdown';
import { CheckIcon, KeyIcon, MoreIcon, PlusIcon, RefreshIcon, TrashIcon } from './icons';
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

type Command = 'use' | 'check' | 'sign-in' | 'remove';

/** What tells a login apart from the others: its address, plan and team, and who works on it. */
function factsOf(account: CliAccount, all: CliAccount[]): string[] {
  const same = account.email
    ? all.slice(0, all.indexOf(account)).find((a) => a.email === account.email)
    : undefined;
  return [
    account.apiKey && BILLED,
    account.email,
    account.plan,
    account.team,
    same && `Same email as ${same.label}`,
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
  // Signing in and removing are refused to other devices, so they are not offered there.
  const local = !isRemoteClient();

  const load = useCallback(
    () =>
      accountsApi.list().then(
        (all) => {
          const own = all.find((p) => p.providerId === providerId);
          setProvider(own ?? null);
          if (own) onUses?.(own.bots ?? 0);
        },
        (e: Error) => onError(e.message),
      ),
    [providerId, onError, onUses],
  );
  useEffect(() => {
    void load();
  }, [load]);

  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      onError((e as Error).message);
    }
    await load();
    setBusy(false);
  }

  if (!provider) return <p className="faint">Loading accounts…</p>;

  const { accounts } = provider;
  const fills = provider.pool && provider.poolMode === 'order';
  const itemsOf = (account: CliAccount): ContextMenuItem<Command>[] => {
    const borrowed = account.linked || account.copied;
    const known = account.status === 'ready' || account.status === 'signed-out';
    return [
      ...(local && fills && !account.apiKey && account.status === 'ready' && !account.inUse
        ? [
            {
              command: 'use' as const,
              label: 'Use this one first',
              icon: <CheckIcon />,
              disabled: !!nearLimit(account),
            },
          ]
        : []),
      ...(account.id === null || (local && known)
        ? [{ command: 'check' as const, label: 'Check it now', icon: <RefreshIcon /> }]
        : []),
      ...(local && account.id !== null
        ? [
            // Otherwise its button is on the row.
            ...(account.status === 'ready'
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
    if (command === 'use') void act(() => accountsApi.use(providerId, account.id));
    else if (command === 'sign-in')
      setConnecting({ account, byKey: !!(provider.byKey || account.apiKey) });
    else if (command === 'remove') setRemoving(account);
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
                  onClick={() => setConnecting({ account: null, byKey: true })}
                >
                  <KeyIcon size={14} /> Add API key
                </button>
              )}
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setConnecting({ account: null, byKey: !!provider.byKey })}
              >
                <PlusIcon size={14} /> {provider.byKey ? 'Add key' : 'Add account'}
              </button>
            </span>
          )}
        </div>
        {provider.noPool ? (
          <p className="muted accounts-note">
            {provider.noPool} You can still choose one for each bot and each backup.
          </p>
        ) : (
          <>
            <label className="tool-setting">
              <span className="tool-words">
                <b>Pool accounts</b>
                <span className="muted">
                  {!provider.pool
                    ? 'Bots use this computer’s login, or the one chosen for them.'
                    : provider.poolMode === 'order'
                      ? 'Bots use one account until it nears a limit, then the one whose limit resets first.'
                      : 'New work goes to the account with the most left.'}
                </span>
              </span>
              <input
                type="checkbox"
                role="switch"
                aria-label="Pool accounts"
                checked={provider.pool}
                disabled={busy}
                onChange={(e) => {
                  const on = e.target.checked;
                  void act(() => accountsApi.setPool(providerId, on));
                }}
              />
            </label>
            {provider.pool && local && (
              <div className="tool-setting">
                <span className="tool-words">
                  <b>Use accounts</b>
                </span>
                <Dropdown
                  label="Use accounts"
                  value={provider.poolMode}
                  options={[
                    { value: 'order' as PoolMode, label: 'Fill first' },
                    { value: 'spread' as PoolMode, label: 'Spread' },
                  ]}
                  onChange={(mode) => {
                    if (busy || mode === provider.poolMode) return;
                    void act(() => accountsApi.setPoolMode(providerId, mode));
                  }}
                />
              </div>
            )}
          </>
        )}
        <ul className="accounts-list" aria-label="Accounts">
          {accounts.map((account) => {
            const near = account.status === 'ready' ? nearLimit(account) : null;
            const items = itemsOf(account);
            return (
              <li key={account.id ?? 'computer'} className="tool-setting">
                <span className="tool-words">
                  <b>{account.label}</b>
                  {account.status !== 'ready' && (
                    <span className="accounts-out">{STATUS[account.status]}</span>
                  )}
                  <span className="muted">{factsOf(account, accounts).join(' · ')}</span>
                  {!account.apiKey && (
                    <span className="muted accounts-usage">{usageWords(account)}</span>
                  )}
                  {account.reason && <span className="muted">{account.reason}</span>}
                </span>
                {account.status !== 'ready' && local && account.id !== null ? (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={busy}
                    aria-label={`Sign in to ${account.label}`}
                    onClick={() =>
                      setConnecting({ account, byKey: !!(provider.byKey || account.apiKey) })
                    }
                  >
                    {provider.byKey || account.apiKey ? 'New key' : 'Sign in'}
                  </button>
                ) : near ? (
                  <span className="badge badge-danger">{near}</span>
                ) : provider.pool && account.inUse ? (
                  <span className="badge badge-done">In use</span>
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
          label={`Remove ${removing.label}`}
          heading={`Remove ${removing.label}?`}
          message={
            removing.linked
              ? 'ProjectBot stops using it. The login stays in ProjectManager.'
              : provider.byKey || removing.apiKey
                ? `This deletes the key here${removing.apiKey ? ', and the conversations it was used for' : ''}. It stays valid at its provider until you delete it there.`
                : 'This deletes its sign-in and its folder on this computer, including the conversations saved in it.'
          }
          confirmLabel="Remove"
          onConfirm={() => act(() => accountsApi.remove(removing.id!))}
        />
      )}
      {connecting?.byKey && (
        <KeyDialog
          provider={provider}
          account={connecting.account}
          onClose={() => {
            setConnecting(null);
            void load();
          }}
        />
      )}
      {connecting && !connecting.byKey && (
        <SignInDialog
          provider={provider}
          account={connecting.account}
          onClose={() => {
            setConnecting(null);
            void load();
          }}
        />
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
};

/** A login that is a key. It is asked about before it is saved, and cannot be read again here. */
function KeyDialog({
  provider,
  account,
  onClose,
}: {
  provider: ProviderAccounts;
  account: CliAccount | null;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  const from = KEYS_FROM[provider.providerId]!;
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (account?.id) await accountsApi.newKey(account.id, key);
      else await accountsApi.addKey(provider.providerId, key);
      dialog.current?.close();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <dialog ref={dialog} aria-labelledby={`${id}-title`} onClose={onClose}>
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
            You find it on{' '}
            <a href={from.href} target="_blank" rel="noreferrer">
              {from.name}
            </a>
            , under API keys. It is checked there now and kept encrypted on this computer.
          </p>
          {!provider.byKey && (
            <p>
              A key costs money for each use, so it is never in the pool. Only the bots and backups
              where you choose it use it. A bot that may run any command could read it.
            </p>
          )}
          <div className="field">
            <label htmlFor={`${id}-key`}>Key</label>
            <input
              id={`${id}-key`}
              className="input"
              type="password"
              autoComplete="off"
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
            <button type="button" className="btn" onClick={() => dialog.current?.close()}>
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
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const [method, setMethod] = useState<SignInMethod>(provider.methods[0] ?? 'browser');
  const [state, setState] = useState<SignInState | null>(null);
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Kept outside state so closing can cancel whatever is running at that moment.
  const accountId = useRef(account?.id ?? null);
  const running = useRef(false);
  const closed = useRef(false);

  const cancel = useCallback(() => {
    if (running.current && accountId.current !== null)
      void accountsApi.cancelSignIn(accountId.current).catch(() => undefined);
    running.current = false;
  }, []);

  useEffect(() => {
    closed.current = false;
    if (!dialog.current?.open) dialog.current?.showModal();
    return () => {
      closed.current = true;
      cancel();
    };
  }, [cancel]);

  const receive = useCallback(
    (next: SignInState) => {
      running.current = !next.ended;
      if (next.ended && !next.error) onClose();
      else setState(next);
    },
    [onClose],
  );

  useEffect(() => {
    if (!state || state.ended) return;
    // A new state object per answer, so each answer schedules the next question.
    const timer = setTimeout(() => {
      accountsApi.signInState(state.accountId).then(receive, (e: Error) => {
        setError(e.message);
        setState({ ...state });
      });
    }, POLL_MS);
    return () => clearTimeout(timer);
  }, [state, receive]);

  async function start(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setSent(false);
    try {
      // Kept, so a second try signs in the same row instead of adding another.
      const id = accountId.current ?? (await accountsApi.add(provider.providerId)).id!;
      accountId.current = id;
      if (closed.current) return;
      running.current = true;
      const next = await accountsApi.startSignIn(id, method);
      // Closed while the CLI was starting.
      if (closed.current) return void accountsApi.cancelSignIn(id).catch(() => undefined);
      receive(next);
    } catch (e) {
      running.current = false;
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!state) return;
    const pasted = code;
    setCode('');
    setError(null);
    try {
      await accountsApi.submitCode(state.accountId, pasted);
      setSent(true);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const waiting = state && !state.ended;
  const close = () => dialog.current?.close();

  return (
    <dialog
      ref={dialog}
      aria-labelledby={headingId}
      onClose={() => {
        cancel();
        onClose();
      }}
    >
      <div className="dialog-body">
        <h2 id={headingId}>
          {account ? `Sign in to ${account.label}` : `Add a ${provider.name} account`}
        </h2>
        {!waiting && (
          <form id={`${headingId}-start`} onSubmit={start}>
            {account && (account.linked || account.copied) && (
              <p>
                Until now this login came from ProjectManager. ProjectBot gets one of its own for
                the same account, and ProjectManager keeps its own.
              </p>
            )}
            {provider.methods.length > 1 && (
              <fieldset className="accounts-method">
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
            {state.url ? (
              <p>
                <a href={state.url} target="_blank" rel="noreferrer">
                  Open the sign-in page
                </a>
              </p>
            ) : (
              <p className="faint">Waiting for {provider.name}…</p>
            )}
            {state.code && (
              <p>
                Enter this code on that page: <code className="accounts-code">{state.code}</code>
              </p>
            )}
            {provider.pasteCode && (
              <form className="accounts-paste" onSubmit={submit}>
                <div className="field">
                  <label htmlFor={`${headingId}-code`}>Code from the page, if it shows one</label>
                  <input
                    id={`${headingId}-code`}
                    className="input"
                    type="password"
                    autoComplete="off"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                  />
                </div>
                <button type="submit" className="btn" disabled={!code.trim()}>
                  Send code
                </button>
              </form>
            )}
            {sent && <p className="faint">Code sent. Waiting for {provider.name}…</p>}
          </div>
        )}
        {(error ?? state?.error) && (
          <p className="error-banner" role="alert">
            {error ?? state?.error}
          </p>
        )}
      </div>
      <div className="dialog-footer">
        <span />
        <div className="actions">
          <button type="button" className="btn" onClick={close}>
            {waiting ? 'Cancel' : 'Close'}
          </button>
          {!waiting && (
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
