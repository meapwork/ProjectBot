import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import type { TeamAgent, TeamThread } from '../../../shared/team';
import { HINT_MAX, type VaultEntry, type VaultKeyEntry } from '../../../shared/vault';
import { ConfirmDelete } from '../components/ConfirmDelete';
import { Dropdown } from '../components/Dropdown';
import { GlobeIcon, KeyIcon, PlusIcon, SearchIcon } from '../components/icons';
import { isRemoteClient } from '../remote';
import { BrowsersPanel, LentPanel } from './LentPanel';
import { teamApi } from './teamApi';
import { whenWords } from './words';

type VaultFilter = 'all' | 'sign-ins' | 'keys' | 'browsers';

/** What a project's bots may use without being told: sign-ins for websites, and keys. */
export function VaultPanel({
  projectId,
  agents,
  back,
}: {
  projectId: number;
  agents: TeamAgent[];
  /** The way back to the list on a phone, or to reopen a hidden bot list. */
  back?: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [entries, setEntries] = useState<VaultEntry[] | null>(null);
  const [keys, setKeys] = useState<VaultKeyEntry[] | null>(null);
  const [entryError, setEntryError] = useState('');
  const [keyError, setKeyError] = useState('');
  const [filter, setFilter] = useState<VaultFilter>('all');
  const [query, setQuery] = useState('');
  const toTop = () => {
    const scroller = root.current?.closest('.team-specialists');
    if (scroller && scroller.scrollTop > 0) scroller.scrollTo({ top: 0 });
  };
  const loadEntries = useCallback(
    () =>
      teamApi.vault(projectId).then(
        (list) => {
          setEntries(list);
          setEntryError('');
        },
        (e: Error) => setEntryError(e.message),
      ),
    [projectId],
  );
  const loadKeys = useCallback(
    () =>
      teamApi.vaultKeys(projectId).then(
        (list) => {
          setKeys(list);
          setKeyError('');
        },
        (e: Error) => setKeyError(e.message),
      ),
    [projectId],
  );
  useEffect(() => {
    void loadEntries();
    void loadKeys();
  }, [loadEntries, loadKeys]);

  const q = query.trim().toLowerCase();
  const filteredEntries =
    entries && q
      ? entries.filter((e) =>
          `${e.name} ${e.origin} ${e.username ?? ''} ${e.hint}`.toLowerCase().includes(q),
        )
      : entries;
  const filteredKeys =
    keys && q
      ? keys.filter((k) => `${k.name} ${k.variable} ${k.hint}`.toLowerCase().includes(q))
      : keys;
  const signInCount = entries?.length ?? 0;
  const keyCount = keys?.length ?? 0;
  const showSignIns = filter === 'all' || filter === 'sign-ins';
  const showKeys = filter === 'all' || filter === 'keys';
  const showBrowsers = filter === 'browsers' || (filter === 'all' && !q);
  const noSearchMatches =
    !!q &&
    filter !== 'browsers' &&
    (!showSignIns || (filteredEntries?.length ?? 0) === 0) &&
    (!showKeys || (filteredKeys?.length ?? 0) === 0) &&
    entries !== null &&
    keys !== null;
  const who = (usedBy: 'all' | number[]) => whoWords(usedBy, agents);
  const pills: { key: VaultFilter; label: string; count?: number }[] = [
    { key: 'all', label: 'All', count: entries && keys ? signInCount + keyCount : undefined },
    { key: 'sign-ins', label: 'Sign-ins', count: entries ? signInCount : undefined },
    { key: 'keys', label: 'Keys', count: keys ? keyCount : undefined },
    { key: 'browsers', label: 'Browsers' },
  ];
  return (
    <div className="vault" ref={root}>
      <header className="team-sticky-head">
        <div className="team-sticky-title">
          {back}
          <KeyIcon size={16} className="team-head-icon" />
          <h1>Vault</h1>
        </div>
        <div className="vault-toolbar">
          <div className="vault-filters" role="group" aria-label="Filter vault">
            {pills.map((p) => (
              <button
                key={p.key}
                type="button"
                className="team-filter-chip"
                aria-pressed={filter === p.key}
                onClick={() => {
                  setFilter(p.key);
                  toTop();
                }}
              >
                <span>{p.label}</span>
                {p.count !== undefined && (
                  <>
                    {' '}
                    <span className="team-filter-count">{p.count}</span>
                  </>
                )}
              </button>
            ))}
          </div>
          {filter !== 'browsers' && (
            <div className="vault-search">
              <SearchIcon size={14} />
              <input
                type="search"
                className="input"
                aria-label="Search vault"
                placeholder="Search sign-ins and keys"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  toTop();
                }}
              />
            </div>
          )}
        </div>
      </header>
      {noSearchMatches && (
        <div className="team-empty-card">
          <SearchIcon size={24} />
          <p>No sign-ins or keys match “{query.trim()}”.</p>
          <button type="button" className="btn btn-sm" onClick={() => setQuery('')}>
            Clear search
          </button>
        </div>
      )}
      {showSignIns && (!q || (filteredEntries?.length ?? 0) > 0 || entryError) && (
        <SignIns
          projectId={projectId}
          agents={agents}
          who={who}
          entries={filteredEntries}
          searching={!!q}
          error={entryError}
          load={loadEntries}
        />
      )}
      {showKeys && (!q || (filteredKeys?.length ?? 0) > 0 || keyError) && (
        <Keys
          projectId={projectId}
          agents={agents}
          who={who}
          keys={filteredKeys}
          searching={!!q}
          error={keyError}
          load={loadKeys}
        />
      )}
      {showBrowsers && <BrowsersPanel projectId={projectId} />}
      {showBrowsers && <LentPanel projectId={projectId} />}
    </div>
  );
}

export function whoWords(usedBy: 'all' | number[], agents: TeamAgent[]): string {
  if (usedBy === 'all') return 'Every bot';
  const names = usedBy.flatMap((id) => agents.find((a) => a.id === id)?.name ?? []);
  return new Intl.ListFormat('en').format(names) || 'No bot';
}

interface Part {
  projectId: number;
  agents: TeamAgent[];
  who: (usedBy: 'all' | number[]) => string;
}

function SignIns({
  projectId,
  agents,
  who,
  entries,
  searching,
  error,
  load,
}: Part & {
  entries: VaultEntry[] | null;
  searching: boolean;
  error: string;
  load: () => Promise<void>;
}) {
  const [editing, setEditing] = useState<VaultEntry | 'new' | null>(null);
  return (
    <section className="panel" aria-label="Website sign-ins">
      <div className="panel-header">
        <GlobeIcon size={16} className="team-head-icon" />
        <h2>Website sign-ins</h2>
        <button type="button" className="btn btn-sm btn-primary" onClick={() => setEditing('new')}>
          <PlusIcon size={14} /> Add a sign-in
        </button>
      </div>
      <p className="muted">
        Bots can sign in to a website with these in their browser, without being shown the password.
        A bot that may run any command works as you and could get at it, so keep such a bot away
        from sign-ins that matter.
      </p>
      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}
      {entries?.length === 0 && !searching && (
        <div className="team-empty-card">
          <GlobeIcon size={24} />
          <p>
            Nothing is saved yet. You can also sign in yourself: open a bot's browser and take over.
            It stays signed in.
          </p>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => setEditing('new')}
          >
            <PlusIcon size={14} /> Add a sign-in
          </button>
        </div>
      )}
      <ul className="routines sign-ins">
        {entries?.map((e) => (
          <li key={e.id}>
            <div className="routine-words">
              <strong>{e.name}</strong>
              {e.hint && <span>{e.hint}</span>}
              <span>
                {e.origin.replace('https://', '')}
                {e.username && ` · ${e.username}`}
                {e.codes && ' · with one-time codes'}
              </span>
              <span>
                {who(e.usedBy)}
                {e.ask ? ', and asks you each time' : ', without asking'}
                {e.lastUse && `. Last used by ${e.lastUse.by} ${whenWords(e.lastUse.at)}`}
              </span>
            </div>
            <button
              type="button"
              className="btn btn-sm"
              aria-label={`Edit ${e.name}`}
              onClick={() => setEditing(e)}
            >
              Edit
            </button>
            <ConfirmDelete
              label={`Delete ${e.name}`}
              heading={`Delete the sign-in ${e.name}?`}
              message="Bots can no longer sign in with it. Where they are signed in now, they stay signed in."
              confirmLabel="Delete"
              onConfirm={async () => {
                await teamApi.deleteVault(e.id);
                await load();
              }}
            />
          </li>
        ))}
      </ul>
      {editing && (
        <EntryDialog
          projectId={projectId}
          agents={agents}
          entry={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={load}
        />
      )}
    </section>
  );
}

function Keys({
  projectId,
  agents,
  who,
  keys,
  searching,
  error,
  load,
}: Part & {
  keys: VaultKeyEntry[] | null;
  searching: boolean;
  error: string;
  load: () => Promise<void>;
}) {
  const [editing, setEditing] = useState<VaultKeyEntry | 'new' | null>(null);
  return (
    <section className="panel" aria-label="Keys">
      <div className="panel-header">
        <KeyIcon size={16} className="team-head-icon" />
        <h2>Keys</h2>
        <button type="button" className="btn btn-sm btn-primary" onClick={() => setEditing('new')}>
          <PlusIcon size={14} /> Add a key
        </button>
      </div>
      <p className="muted">
        For online services a bot's commands use, such as an API key. The bots you choose find it in
        their environment and can read it, so give each key only to the bots that need it.
      </p>
      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}
      {keys?.length === 0 && !searching && (
        <div className="team-empty-card">
          <KeyIcon size={24} />
          <p>No key is saved yet.</p>
          <span className="muted">Add one when a bot needs an API key in its environment.</span>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => setEditing('new')}
          >
            <PlusIcon size={14} /> Add a key
          </button>
        </div>
      )}
      <ul className="routines sign-ins">
        {keys?.map((k) => (
          <li key={k.id}>
            <div className="routine-words">
              <strong>{k.name}</strong>
              {k.hint && <span>{k.hint}</span>}
              <span>
                <code>{k.variable}</code>
              </span>
              <span>{who(k.usedBy)}</span>
            </div>
            <button
              type="button"
              className="btn btn-sm"
              aria-label={`Edit ${k.name}`}
              onClick={() => setEditing(k)}
            >
              Edit
            </button>
            <ConfirmDelete
              label={`Delete ${k.name}`}
              heading={`Delete the key ${k.name}?`}
              message="Bots lose it with their next message. It still works at the service until you cancel it there."
              confirmLabel="Delete"
              onConfirm={async () => {
                await teamApi.deleteVaultKey(k.id);
                await load();
              }}
            />
          </li>
        ))}
      </ul>
      {editing && (
        <KeyDialog
          projectId={projectId}
          agents={agents}
          entry={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={load}
        />
      )}
    </section>
  );
}

function KeyDialog({
  projectId,
  agents,
  entry,
  asked,
  onClose,
  onSaved,
}: {
  projectId: number;
  agents: TeamAgent[];
  entry: VaultKeyEntry | null;
  /** What a bot asked for: the variable is what it will read. */
  asked?: { name: string; variable: string; agentId: number };
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [name, setName] = useState(entry?.name ?? asked?.name ?? '');
  const [hint, setHint] = useState(entry?.hint ?? '');
  const [variable, setVariable] = useState(entry?.variable ?? asked?.variable ?? '');
  const [value, setValue] = useState('');
  const [usedBy, setUsedBy] = useState<'all' | number[]>(() => {
    const before = entry?.usedBy ?? [];
    if (before === 'all' || !asked || before.includes(asked.agentId)) return before;
    return [...before, asked.agentId];
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const secret = useRef<HTMLInputElement>(null);
  const forBot = !!asked;
  const id = useId();
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
    if (forBot) secret.current?.focus();
  }, [forBot]);
  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await teamApi.saveVaultKey(projectId, entry?.id ?? null, {
        name,
        hint,
        variable: variable || variableFor(name),
        ...(value ? { value } : {}),
        usedBy,
      });
      await onSaved();
      dialog.current?.close();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="confirm-dialog team-dialog"
      aria-labelledby={`${id}-heading`}
      onClose={onClose}
    >
      <form onSubmit={save} autoComplete="off">
        <div className="dialog-body">
          <h2 id={`${id}-heading`}>{entry ? `Edit ${entry.name}` : 'Add a key'}</h2>
          <div className="field">
            <label htmlFor={`${id}-name`}>What it is for</label>
            <input
              id={`${id}-name`}
              className="input"
              required
              maxLength={60}
              placeholder="Stripe test"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor={`${id}-value`}>Key</label>
            <input
              id={`${id}-value`}
              ref={secret}
              className="input"
              type="password"
              autoComplete="new-password"
              required={!entry}
              placeholder={entry ? 'Stays as it is' : ''}
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
            {asked && (
              <small className="muted">The bot can read it, so take a key with few rights</small>
            )}
          </div>
          <div className="field">
            <label htmlFor={`${id}-variable`}>Environment variable</label>
            <input
              id={`${id}-variable`}
              className="input"
              autoCapitalize="characters"
              spellCheck={false}
              placeholder={variableFor(name) || 'STRIPE_API_KEY'}
              value={variable}
              readOnly={!!asked}
              onChange={(e) => setVariable(e.target.value.toUpperCase().replace(/[\s-]/g, '_'))}
            />
            <small className="muted">The name the service's own guide uses</small>
          </div>
          <Hint value={hint} onChange={setHint} />
          <WhoMayUse agents={agents} usedBy={usedBy} onChange={setUsedBy} />
          {error && (
            <div className="error-banner" role="alert">
              {error}
            </div>
          )}
        </div>
        <div className="dialog-footer">
          <button type="button" className="btn" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Save
          </button>
        </div>
      </form>
    </dialog>
  );
}

/** A bot asks for a key. It is typed into the form of the vault, so it never stands in the chat. */
export function KeyAskCard({
  thread,
  agent,
  agents,
  act,
}: {
  thread: TeamThread;
  agent: TeamAgent;
  agents: TeamAgent[];
  act: (action: () => Promise<unknown>) => Promise<void>;
}) {
  const [open, setOpen] = useState<{ entry: VaultKeyEntry | null } | null>(null);
  const ask = thread.keyAsk;
  if (!ask) return null;
  const start = async () => {
    // One with this variable may be there already, for other bots only.
    const keys = await teamApi.vaultKeys(agent.projectId);
    setOpen({ entry: keys.find((k) => k.variable === ask.variable) ?? null });
  };
  return (
    <div className="skill-draft">
      <span>
        {agent.name} asks for a key: <strong>{ask.name}</strong>{' '}
        <span className="muted">{ask.why}</span>
      </span>
      {isRemoteClient() ? (
        <span className="muted">Add this key on the computer running ProjectBot.</span>
      ) : (
        <button type="button" className="btn btn-sm btn-primary" onClick={() => void act(start)}>
          Add key
        </button>
      )}
      <button
        type="button"
        className="btn btn-sm"
        onClick={() => void act(() => teamApi.dropKeyAsk(thread.id))}
      >
        Not now
      </button>
      {open && (
        <KeyDialog
          projectId={agent.projectId}
          agents={agents}
          entry={open.entry}
          asked={{ name: ask.name, variable: ask.variable, agentId: agent.id }}
          onClose={() => setOpen(null)}
          onSaved={() => teamApi.keyAskSaved(thread.id).then(() => undefined)}
        />
      )}
    </div>
  );
}

/** "Stripe test" is STRIPE_TEST_API_KEY until the owner says otherwise. */
function variableFor(name: string): string {
  const words = name
    .normalize('NFKD')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^[_0-9]+|_+$/g, '');
  if (!words) return '';
  return (/(KEY|TOKEN|SECRET)$/.test(words) ? words : `${words}_API_KEY`).slice(0, 64);
}

/** The bot that asked for a sign-in gets one, and goes on with it. */
export function SaveSignIn({
  projectId,
  agents,
  agentId,
  threadId,
  url,
  onClose,
}: {
  projectId: number;
  agents: TeamAgent[];
  agentId: number;
  threadId: number;
  url: string;
  onClose: () => void;
}) {
  return (
    <EntryDialog
      projectId={projectId}
      agents={agents}
      entry={null}
      site={new URL(url).origin.replace('https://', '')}
      usedBy={[agentId]}
      onClose={onClose}
      onSaved={async (saved) => void (await teamApi.browserSaved(threadId, saved.name))}
    />
  );
}

function EntryDialog({
  projectId,
  agents,
  entry,
  site: startSite = '',
  usedBy: startUsedBy = 'all',
  onClose,
  onSaved,
}: {
  projectId: number;
  agents: TeamAgent[];
  entry: VaultEntry | null;
  /** What a new one starts with. */
  site?: string;
  usedBy?: 'all' | number[];
  onClose: () => void;
  onSaved: (saved: VaultEntry) => Promise<void>;
}) {
  const [site, setSite] = useState(entry?.origin.replace('https://', '') ?? startSite);
  const [name, setName] = useState(entry?.name ?? '');
  const [hint, setHint] = useState(entry?.hint ?? '');
  const [username, setUsername] = useState(entry?.username ?? '');
  const [password, setPassword] = useState('');
  const [authenticator, setAuthenticator] = useState('');
  const [forget, setForget] = useState(false);
  const [usedBy, setUsedBy] = useState(entry?.usedBy ?? startUsedBy);
  const [ask, setAsk] = useState(entry?.ask ?? true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const saved = await teamApi.saveVault(projectId, entry?.id ?? null, {
        name: name.trim() || nameFor(site),
        hint,
        site,
        username,
        ...(password ? { password } : {}),
        ...(forget ? { authenticator: null } : authenticator ? { authenticator } : {}),
        usedBy,
        ask,
      });
      await onSaved(saved);
      dialog.current?.close();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="confirm-dialog team-dialog"
      aria-labelledby={`${id}-heading`}
      onClose={onClose}
    >
      <form onSubmit={save} autoComplete="off">
        <div className="dialog-body">
          <h2 id={`${id}-heading`}>{entry ? `Edit ${entry.name}` : 'Add a sign-in'}</h2>
          <div className="field">
            <label htmlFor={`${id}-site`}>Website</label>
            <input
              id={`${id}-site`}
              className="input"
              required
              inputMode="url"
              autoCapitalize="none"
              placeholder="shop.com"
              value={site}
              onChange={(e) => setSite(e.target.value)}
            />
            <small className="muted">The address where you type the password</small>
          </div>
          <div className="field">
            <label htmlFor={`${id}-user`}>User name or email</label>
            <input
              id={`${id}-user`}
              className="input"
              autoComplete="off"
              autoCapitalize="none"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor={`${id}-password`}>Password</label>
            <input
              id={`${id}-password`}
              className="input"
              type="password"
              autoComplete="new-password"
              required={!entry}
              minLength={4}
              placeholder={entry ? 'Stays as it is' : ''}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          <details className="vault-codes" open={entry?.codes}>
            <summary>It asks for a code from an authenticator app</summary>
            <div className="field">
              <label htmlFor={`${id}-codes`}>Authenticator key</label>
              <input
                id={`${id}-codes`}
                className="input"
                type="password"
                autoComplete="off"
                disabled={forget}
                placeholder={entry?.codes ? 'Stays as it is' : ''}
                value={authenticator}
                onChange={(e) => setAuthenticator(e.target.value)}
              />
              <small className="muted">
                Not the 6-digit code. It is the text the website shows under its QR code when you
                add an authenticator app, often behind “Can’t scan it?”
              </small>
              {entry?.codes && (
                <label className="bot-rules-check">
                  <input
                    type="checkbox"
                    checked={forget}
                    onChange={(e) => setForget(e.target.checked)}
                  />
                  <span>Remove it</span>
                </label>
              )}
            </div>
          </details>
          <div className="field">
            <label htmlFor={`${id}-name`}>What bots call it</label>
            <input
              id={`${id}-name`}
              className="input"
              maxLength={60}
              placeholder={nameFor(site)}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <Hint value={hint} onChange={setHint} />
          <WhoMayUse agents={agents} usedBy={usedBy} onChange={setUsedBy} />
          <label className="bot-rules-check">
            <input type="checkbox" checked={ask} onChange={(e) => setAsk(e.target.checked)} />
            <span>
              Ask me each time
              <small>Turn it off for bots that work while you are away</small>
            </span>
          </label>
          {error && (
            <div className="error-banner" role="alert">
              {error}
            </div>
          )}
        </div>
        <div className="dialog-footer">
          <button type="button" className="btn" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Save
          </button>
        </div>
      </form>
    </dialog>
  );
}

function Hint({ value, onChange }: { value: string; onChange: (hint: string) => void }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>When to use it (optional)</label>
      <input
        id={id}
        className="input"
        autoComplete="off"
        maxLength={HINT_MAX}
        placeholder="For the test shop only"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <small className="muted">Bots read this, so leave out anything secret</small>
    </div>
  );
}

export function WhoMayUse({
  agents,
  usedBy,
  onChange: setUsedBy,
}: {
  agents: TeamAgent[];
  usedBy: 'all' | number[];
  onChange: (usedBy: 'all' | number[]) => void;
}) {
  return (
    <div className="field">
      <label>Who may use it</label>
      <Dropdown
        label="Who may use it"
        value={usedBy === 'all' ? 'all' : 'some'}
        options={[
          { value: 'all', label: 'Every bot in the project' },
          { value: 'some', label: 'Only the bots ticked here' },
        ]}
        onChange={(value) => setUsedBy(value === 'all' ? 'all' : [])}
      />
      {usedBy !== 'all' && (
        <div className="bot-rules-who" role="group" aria-label="Bots that may use it">
          {agents.map((a) => (
            <label key={a.id}>
              <input
                type="checkbox"
                checked={usedBy.includes(a.id)}
                onChange={(e) =>
                  setUsedBy(e.target.checked ? [...usedBy, a.id] : usedBy.filter((x) => x !== a.id))
                }
              />
              {a.name}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

/** "https://www.shop.com/login" is "Shop" until the owner says otherwise. */
function nameFor(site: string): string {
  const host = site
    .trim()
    .replace(/^[a-z]+:\/\//i, '')
    .replace(/^www\./i, '')
    .split(/[/:?#]/)[0]!;
  const parts = host.split('.').filter(Boolean);
  const word = parts.length > 1 ? parts.at(-2)! : (parts[0] ?? '');
  return word ? word[0]!.toUpperCase() + word.slice(1) : '';
}
