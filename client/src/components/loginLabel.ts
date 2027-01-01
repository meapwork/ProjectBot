import type { CliAccount } from '../../../shared/accounts';
import { sameName } from '../../../shared/names';

type Login = Pick<CliAccount, 'label' | 'plan' | 'team'> &
  Partial<Pick<CliAccount, 'id' | 'email' | 'apiKey'>>;

/** Older labels repeated the plan, sometimes with a sequence number. Only remove
 * a suffix we can replace with the login's actual tags. Never change the saved label. */
export function loginName({ label = '', plan, team, id, email, apiKey }: Login): string {
  // A terminal login can arrive from a cached response with its old placeholder.
  if (id === null && (!label || label === 'Default account' || label === 'Account 1'))
    return email || 'Account 1';
  if (!label) return email || (apiKey ? 'API key' : `Account ${id ?? 1}`);
  const comma = label.lastIndexOf(',');
  if (comma <= 0) return label;
  const tag = label
    .slice(comma + 1)
    .trim()
    .replace(/\s+\(\d+\)$/, '');
  if (![plan, team].some((value) => value && sameName(tag, value.trim()))) return label;
  return label.slice(0, comma).trimEnd() || label;
}

export function loginPlan({ plan, team }: Pick<Login, 'plan' | 'team'>): string | null {
  if (!plan) return team;
  return team && !sameName(plan, team) ? `${plan} (${team})` : plan;
}

/** Plain text where there is no room for separate tags, such as a backup notice. */
export const loginText = (account: Login) =>
  [loginName(account), loginPlan(account)].filter(Boolean).join(', ');
