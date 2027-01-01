import type { CliAccount } from '../../../shared/accounts';
import { formatRelative } from '../format';
import { LimitMeter } from './LimitMeter';
import { LoginTags } from './LoginTags';
import { loginName, loginText } from './loginLabel';
import { BILLED } from './useAccounts';

export function LoginLimits({
  account,
  now,
  tool,
}: {
  account: CliAccount;
  now: number;
  /** A tool row shows only the first two windows of the next login. */
  tool?: string;
}) {
  const { usage, usageError } = account;
  if (account.apiKey) return tool ? null : <span className="faint">{BILLED}</span>;
  const windows = [...(usage?.windows ?? [])].sort((a, b) => a.windowMinutes - b.windowMinutes);
  if (!windows.length) {
    return (
      <span className="muted login-unknown" title={usageError ?? undefined}>
        {tool && usageError ? 'Usage unknown' : (usageError ?? 'Not known yet')}
      </span>
    );
  }
  return (
    <span className={tool ? 'tool-meters' : 'login-windows'}>
      {windows.slice(0, tool ? 2 : undefined).map((w) => (
        <LimitMeter
          key={w.label}
          window={w}
          name={tool ?? loginName(account) + ','}
          now={now}
          context={`${loginText(account)} · Read ${formatRelative(usage!.asOf)}`}
          compact={!tool ? undefined : windows.length > 1 ? 'pair' : 'single'}
        />
      ))}
      {!tool && usageError && <span className="accounts-out">{usageError}</span>}
    </span>
  );
}

/** Keep the account identity and reset times beside their tool, even if a reading failed. */
export function AllLogins({
  accounts,
  now,
  next,
  pool,
}: {
  accounts: CliAccount[];
  now: number;
  next?: number | null;
  pool: boolean;
}) {
  return (
    <ul className="login-limits">
      {accounts.map((account) => (
        <li key={account.id ?? 'computer'}>
          <span className="login-name">
            <strong title={account.email ?? undefined}>{loginName(account)}</strong>
            <LoginTags account={account} />
            {account.id === next && (pool || accounts.length > 1) && (
              <span className="badge" title="New work without a login of its own starts here">
                Next
              </span>
            )}
            {account.removal ? (
              <span className="badge">Pending removal</span>
            ) : (
              pool && account.leftOut && <span className="badge">Not in pool</span>
            )}
          </span>
          <LoginLimits account={account} now={now} />
        </li>
      ))}
    </ul>
  );
}
