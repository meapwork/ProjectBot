import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import type { FoundLogins, ProviderAccounts } from '../../../shared/accounts';
import type { AgentProviderStatus } from '../../../shared/types';
import { isRemoteClient } from '../remote';
import { accountsApi } from './accountsApi';
import { ChevronRightIcon, ProviderIcon } from './icons';
import { isNewer } from './ToolInstall';
import { BILLED } from './useAccounts';

/** Who is signed in to a tool, in a few words. */
export function loginWords(own: ProviderAccounts | undefined): { words: string; signIn: boolean } {
  // The computer's own login counts only while somebody uses it, or when it is the only one.
  const accounts = (own?.accounts ?? []).filter(
    (a) => a.id !== null || a.status === 'ready' || own!.accounts.length === 1,
  );
  const out = accounts.filter((a) => a.status !== 'ready').length;
  const [one] = accounts;
  if (!one) return { words: '', signIn: false };
  if (accounts.length === 1)
    return {
      words: out
        ? 'Not signed in'
        : one.apiKey
          ? BILLED
          : (one.email ?? 'Signed in on this computer'),
      signIn: !!out,
    };
  return {
    words: `${accounts.length} accounts${out ? ` · ${out} ${out === 1 ? 'needs' : 'need'} sign-in` : ''}`,
    signIn: !!out,
  };
}

/** The newer version there is, once it was looked for. */
export const updateOf = (tool: AgentProviderStatus, latest: string | null | undefined) =>
  tool.available && tool.version && latest && isNewer(latest, tool.version) ? latest : null;

/** Settings: every AI tool on a row that leads to its own page. */
export function ToolList({
  tools,
  latest,
  installing,
  onError,
}: {
  tools: AgentProviderStatus[];
  latest: Record<string, string | null>;
  /** The tools that are being installed or updated. */
  installing: string[];
  onError: (message: string) => void;
}) {
  const [logins, setLogins] = useState<ProviderAccounts[] | null>(null);
  const [found, setFound] = useState<FoundLogins | null>(null);
  const [taking, setTaking] = useState(false);
  useEffect(() => {
    let here = true;
    // A row without its login still leads to the page that says what is wrong.
    accountsApi.list().then(
      (l) => here && setLogins(l),
      () => here && setLogins([]),
    );
    // Not worth an error of its own: it only offers something, and only on this computer.
    if (!isRemoteClient())
      accountsApi.found().then(
        (f) => here && setFound(f),
        () => undefined,
      );
    return () => {
      here = false;
    };
  }, []);
  const take = async () => {
    setTaking(true);
    try {
      setLogins(await accountsApi.useFound());
      setFound(await accountsApi.found());
    } catch (e) {
      onError((e as Error).message);
    }
    setTaking(false);
  };

  const row = (tool: AgentProviderStatus) => {
    const { words, signIn } = loginWords(logins?.find((p) => p.providerId === tool.id));
    const update = updateOf(tool, latest[tool.id]);
    return (
      <li key={tool.id}>
        <Link className="tool-row" to={`/settings?tool=${tool.id}`}>
          <ProviderIcon id={tool.id} size={22} />
          <span className="tool-words">
            <b>{tool.name}</b>
            <span className="muted">
              {!tool.available
                ? 'Not installed'
                : logins
                  ? words || tool.version || 'Installed'
                  : '\u00a0'}
            </span>
          </span>
          {installing.includes(tool.id) ? (
            <span className="badge">Installing…</span>
          ) : tool.available && signIn ? (
            <span className="badge badge-attention">Sign in</span>
          ) : update ? (
            <span className="badge badge-attention">Update available</span>
          ) : null}
          <ChevronRightIcon size={16} className="tool-chevron" />
        </Link>
      </li>
    );
  };
  const has = tools.filter((t) => t.available);
  const rest = tools.filter((t) => !t.available);
  return (
    <>
      {!!found?.count && (
        <div className="accounts-found">
          <p>
            ProjectManager has {found.count} saved {new Intl.ListFormat('en').format(found.names)}{' '}
            {found.count === 1 ? 'login' : 'logins'} on this computer that{' '}
            {found.count === 1 ? 'is' : 'are'} not used here yet. ProjectManager keeps{' '}
            {found.count === 1 ? 'it' : 'them'} and is not changed.
          </p>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={taking}
            onClick={() => void take()}
          >
            {taking ? 'Checking them…' : 'Use them'}
          </button>
        </div>
      )}
      {has.length > 0 && <ul className="tool-list">{has.map(row)}</ul>}
      {rest.length > 0 && (
        <>
          <h3 className="tool-list-title">{has.length ? 'Not installed yet' : 'Choose one'}</h3>
          <ul className="tool-list">{rest.map(row)}</ul>
        </>
      )}
    </>
  );
}
