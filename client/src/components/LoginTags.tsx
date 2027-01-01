import type { CliAccount } from '../../../shared/accounts';
import { sameName } from '../../../shared/names';

/** The plan and the team of a login: the same address can be in more than one. */
export function LoginTags({ account }: { account: Pick<CliAccount, 'plan' | 'team'> }) {
  return (
    <>
      {account.plan && (
        <span className="badge" title="Plan">
          {account.plan}
        </span>
      )}
      {account.team && (!account.plan || !sameName(account.plan, account.team)) && (
        <span className="badge truncate" title={`Team: ${account.team}`}>
          {account.team}
        </span>
      )}
    </>
  );
}
