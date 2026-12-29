import type { ProviderLimits } from './limits.js';

// Logins per CLI. Each added account lives in its own home folder and is signed in by the CLI's
// own command, so no type here ever carries a token. Some are API keys: one goes in, none comes back.

export type AccountStatus = 'new' | 'signing-in' | 'ready' | 'signed-out';
export type SignInMethod = 'browser' | 'code';
export type PoolMode = 'order' | 'spread';

export interface CliAccount {
  /** null is the computer's own login, which ProjectBot only reads. */
  id: number | null;
  providerId: string;
  label: string;
  /** Who signed in, in full: the owner tells logins apart by it. */
  email: string | null;
  /** Such as "Max 5x". Null when the tool does not say. */
  plan: string | null;
  /** The team or organisation it belongs to, or "Personal". Null when the tool does not say. */
  team: string | null;
  status: AccountStatus;
  reason: string | null;
  checkedAt: string | null;
  /** It stays in ProjectManager's folder: used there, never signed out or deleted from here. */
  linked: boolean;
  /** It is an API key, which bills for each use: never in the pool, only where it is named. */
  apiKey?: boolean;
  /** It runs on a copy that only ProjectManager renews, until it is signed in to here. */
  copied: boolean;
  /** How much of its plan is used, when known. */
  usage: ProviderLimits | null;
  /** Why the provider could not be asked last time. */
  usageError: string | null;
  /** New work goes to this one now. Only in the list of a tool's logins. */
  inUse?: boolean;
  /** The bots that it is chosen for or that run on it. */
  usedBy?: string[];
}

/** Logins ProjectManager keeps on this computer that are not used here yet. */
export interface FoundLogins {
  count: number;
  names: string[];
}

export interface ProviderAccounts {
  providerId: string;
  name: string;
  /** Move to the next account when one is at its limit. */
  pool: boolean;
  /** `order`: fill one login, then the one whose limit starts anew first. `spread`: the one with the most room left. */
  poolMode: PoolMode;
  /** How many bots have this tool as a model or a backup. */
  bots?: number;
  /** Why they may not, for a tool where that is so. */
  noPool: string | null;
  /** The sign-in page may show a code to paste back. */
  pasteCode: boolean;
  /** One more is added by its key instead of a sign-in. */
  byKey?: boolean;
  /** One can also be an API key. */
  takesKey?: boolean;
  /** The ways to sign in to one more. */
  methods: SignInMethod[];
  /** The computer's own login first, then added accounts in saved order. */
  accounts: CliAccount[];
}

export interface SignInState {
  accountId: number;
  method: SignInMethod;
  url: string | null;
  /** The one-time code to type on the sign-in page. */
  code: string | null;
  ended: boolean;
  error: string | null;
}
