import { useState } from 'react';
import { Link } from 'react-router';
import type { CliAccount, ProviderAccounts } from '../../../shared/accounts';
import type { AgentProviderStatus } from '../../../shared/types';
import type { UsageReport } from '../../../shared/usage';
import { listToTop } from '../stuckTop';
import { accountsApi } from './accountsApi';
import { openWindows } from './accountUsage';
import { ChevronRightIcon, ProviderIcon, RefreshIcon } from './icons';
import { AllLogins, LoginLimits } from './LoginLimits';
import { loginText } from './loginLabel';
import { isNewer } from './ToolInstall';
import { BILLED, readyMember, refreshAccounts, selectedLogin, useAccountList } from './useAccounts';

// Section memory restores this tab's scroll position. Restore the same length of list with it.
const ALL_LOGINS = 'pb.settings.allLogins';
function showingAllLogins() {
  try {
    return sessionStorage.getItem(ALL_LOGINS) === 'yes';
  } catch {
    return false;
  }
}

/** A second login needing attention doesn't disconnect a tool that still has a working login. */
export function loginWords(own: ProviderAccounts | undefined): { words: string; signIn: boolean } {
  if (!own) return { words: '', signIn: false };
  // Include the terminal login while signed in or when it is the only one.
  const accounts = own.accounts.filter(
    (a) => a.id !== null || a.status === 'ready' || own.accounts.length === 1,
  );
  const out = accounts.filter((a) => a.status !== 'ready').length;
  const [one] = accounts;
  if (!one) return { words: '', signIn: false };
  if (accounts.length === 1 && (!own.pool || out))
    return {
      words: out ? '' : one.apiKey ? BILLED : (one.email ?? 'Signed in'),
      signIn: !!out,
    };
  const count = own.pool
    ? `${accounts.filter(readyMember).length} in pool`
    : `${accounts.length} accounts`;
  return {
    words: `${count}${out ? ` · ${out} ${out === 1 ? 'needs' : 'need'} sign-in` : ''}`,
    signIn: out === accounts.length,
  };
}

/** No next login. Prefer a current reading, then its nearest future reset.
 * The whole reading stays together and confers no priority on this login. */
function poolReading(ready: CliAccount[], now: number) {
  const members = ready.filter(readyMember);
  const current = members.flatMap((account) => {
    const windows = openWindows(account, now);
    if (!windows.length) return [];
    const reset = Math.min(...windows.map((w) => (w.resetsAt ? Date.parse(w.resetsAt) : Infinity)));
    return [{ account, reset }];
  });
  return (
    current.sort((a, b) => a.reset - b.reset)[0]?.account ??
    members.find((a) => a.usage?.windows.length) ??
    members[0]
  );
}

/** The newer version there is, once it was looked for. */
export const updateOf = (tool: AgentProviderStatus, latest: string | null | undefined) =>
  tool.available && tool.version && latest && isNewer(latest, tool.version) ? latest : null;

/** One list of tools. Show the next login's limits or replace them with each login's readings. */
export function ToolList({
  tools,
  latest,
  installing,
  next,
  onRefreshed,
}: {
  tools: AgentProviderStatus[];
  latest: Record<string, string | null>;
  installing: string[];
  next?: UsageReport['next'] | null;
  onRefreshed?: () => void;
}) {
  const { accounts: logins, now, error } = useAccountList(true);
  const [query, setQuery] = useState('');
  const [all, showAll] = useState(showingAllLogins);
  const [asking, setAsking] = useState(false);
  const [failure, setFailure] = useState('');
  const wanted = query.trim().toLowerCase();
  const filtered = tools.filter((t) => `${t.name} ${t.id}`.toLowerCase().includes(wanted));
  const rows = filtered.map((tool) => {
    const own = logins?.find((p) => p.providerId === tool.id);
    const ready = own?.accounts.filter((a) => a.status === 'ready') ?? [];
    return { tool, own, ready, ...loginWords(own) };
  });
  const connected = rows.filter((r) => r.tool.available && r.ready.length > 0);
  const other = [
    ...rows.filter((r) => r.tool.available && !r.ready.length),
    ...rows.filter((r) => !r.tool.available),
  ];
  const count = rows.reduce((sum, r) => sum + r.ready.length, 0);

  function setAll(value: boolean) {
    showAll(value);
    try {
      if (value) sessionStorage.setItem(ALL_LOGINS, 'yes');
      else sessionStorage.removeItem(ALL_LOGINS);
    } catch {
      // The switch still works when this browser blocks storage.
    }
  }

  async function refresh() {
    setAsking(true);
    setFailure('');
    // A refresh also notices a new sign-in on this computer. Ask each login only once.
    for (const provider of logins ?? []) {
      for (const a of provider.accounts) {
        if (a.apiKey || a.removal || (a.status !== 'ready' && a.id !== null)) continue;
        try {
          await accountsApi.usage(provider.providerId, a.id);
        } catch (e) {
          setFailure((e as Error).message);
        }
      }
    }
    refreshAccounts(true);
    onRefreshed?.();
    setAsking(false);
  }

  const row = ({ tool, own, ready, words, signIn }: (typeof rows)[number]) => {
    const update = updateOf(tool, latest[tool.id]);
    // Null selects this computer. An absent key means no eligible login. Never show a different
    // login's quota just because the chosen one hasn't reported its limits yet.
    const nextId = next ? next[tool.id] : ready.find((a) => a.inUse)?.id;
    const picked = ready.find(
      (a) => a.id === nextId && !a.removal && (!own?.pool || readyMember(a)),
    );
    const active =
      picked ??
      (nextId === undefined && own
        ? own.pool
          ? poolReading(ready, now)
          : selectedLogin(own, null)
        : undefined);
    const summary = !tool.available ? 'Not installed' : words || tool.version || 'Installed';
    const login =
      !all && tool.available && (own?.pool || ready.length > 1) && active && loginText(active);
    const badge = installing.includes(tool.id)
      ? 'Installing…'
      : tool.available && signIn
        ? 'Sign in'
        : update
          ? 'Update available'
          : null;
    return (
      <li key={tool.id}>
        <Link className="tool-row" to={`/settings?tool=${tool.id}`}>
          <ProviderIcon id={tool.id} size={20} />
          <span className="tool-words">
            <b>{tool.name}</b>
            <span className="muted truncate" title={login ? `${summary} · ${login}` : summary}>
              {login ? (
                <>
                  <span className="tool-count">{summary} · </span>
                  {login}
                </>
              ) : (
                summary
              )}
            </span>
          </span>
          {badge && (
            <span className={`badge${installing.includes(tool.id) ? '' : ' badge-attention'}`}>
              {badge}
            </span>
          )}
          {!all && tool.available && active && (
            <LoginLimits account={active} tool={tool.name} now={now} />
          )}
          <ChevronRightIcon size={16} className="tool-chevron" />
        </Link>
        {all && own && ready.length > 0 && (
          <AllLogins accounts={ready} now={now} next={picked?.id} pool={own.pool} />
        )}
      </li>
    );
  };
  return (
    <>
      {tools.length >= 8 && (
        <input
          className="input tool-search"
          type="search"
          aria-label="Search AI providers"
          placeholder="Search AI providers"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      )}
      <div className="limit-controls">
        {count > 0 ? (
          <div className="segmented" role="group" aria-label="Plan limits used">
            <button
              type="button"
              aria-pressed={!all}
              onClick={(e) => {
                listToTop(e.currentTarget, '.settings-overview');
                setAll(false);
              }}
            >
              Next login
            </button>
            <button type="button" aria-pressed={all} onClick={() => setAll(true)}>
              All logins ({count})
            </button>
          </div>
        ) : (
          <span className="muted">{!logins ? 'Plan limits' : 'No logins connected'}</span>
        )}
        <button
          type="button"
          className="btn btn-sm"
          title="Refresh login limits"
          aria-label={asking ? 'Refreshing limits' : 'Refresh limits'}
          disabled={asking || (!logins && !error)}
          onClick={() => void refresh()}
        >
          <RefreshIcon size={14} /> <span>{asking ? 'Refreshing…' : 'Refresh limits'}</span>
        </button>
      </div>
      {(error || failure) && (
        <div className="error-banner" role="alert">
          {error || failure}
        </div>
      )}
      {connected.length > 0 && (
        <ul className="tool-list" aria-label="Connected">
          {connected.map(row)}
        </ul>
      )}
      {other.length > 0 && (
        <ul className="tool-list" aria-label="Other AI providers">
          {other.map(row)}
        </ul>
      )}
      {tools.some((t) => t.id === 'opencode') && !wanted && (
        <ul className="tool-list" aria-label="Custom providers">
          <li>
            <Link
              to="/settings?tab=agents&tool=opencode#custom-providers"
              className="tool-row"
              title="Configure OpenAI-compatible custom providers"
            >
              <ProviderIcon id="opencode" size={20} />
              <span className="tool-words">
                <b>Custom providers</b>
                <span className="muted">OpenAI-compatible endpoints via OpenCode</span>
              </span>
              <ChevronRightIcon size={16} className="tool-chevron" />
            </Link>
          </li>
        </ul>
      )}
      {wanted && !rows.length && <p className="muted">No AI tool matches “{query}”.</p>}
    </>
  );
}
