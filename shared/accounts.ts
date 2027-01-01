import type { ProviderLimits } from './limits.js';

// Logins per CLI. Each added account lives in its own home folder and is signed in by the CLI's
// own command, so no type here ever carries a token. Some are API keys: one goes in, none comes back.

export type AccountStatus = 'new' | 'signing-in' | 'ready' | 'signed-out';
export type SignInMethod = 'browser' | 'code';
export type PoolMode = 'order' | 'spread';
export const MAX_PROVIDER_ACCOUNTS = 100;
export type SignInTarget = number | `computer-${string}`;
export const signInTarget = (provider: string, id: number | null): SignInTarget =>
  id ?? `computer-${provider}`;

/** How much to keep in reserve. A zero duration means the provider did not name a window. */
export const poolBuffer = (minutes: number) => (minutes <= 0 ? 10 : minutes <= 1440 ? 15 : 5);

/** Other providers' models in OpenCode do not use the Go plan. */
export const planCounts = (providerId: string, model: string | null | undefined): boolean =>
  providerId !== 'opencode' || !!model?.startsWith('opencode-go/');

export const isCodexFree = (providerId: string, plan: string | null | undefined) =>
  providerId === 'codex' && plan?.trim().toLowerCase() === 'free';

export const isSharedPlan = (plan?: string | null) =>
  !!plan && /team|business|enterprise|edu|workspace/i.test(plan);
export const isFallbackTeam = (team?: string | null) =>
  !!team && /^Workspace [^\s]{1,8}$/i.test(team);
export const needsCodexWorkspace = (a: CliAccount) =>
  a.providerId === 'codex' &&
  !a.apiKey &&
  !a.removal &&
  a.status === 'ready' &&
  (!a.team || isFallbackTeam(a.team)) &&
  (!a.plan || isSharedPlan(a.plan));

export interface CliAccount {
  /** null is this computer's CLI login, shared with the terminal. */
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
  /** A plan reading is in progress, possibly behind another login's check. */
  usagePending?: boolean;
  /** Google accepted the sign-in but still needs the owner to verify the account. */
  verificationRequired?: boolean;
  /** New work goes to this one now. Only in the list of a tool's logins. */
  inUse?: boolean;
  /** The owner kept this login for explicit choices only. */
  leftOut?: boolean;
  /** The owner picked Use this one first until its next limit. */
  preferred?: boolean;
  /** The bots that it is chosen for or that run on it. */
  usedBy?: string[];
  /** A local owner has confirmed removal. Waiting can still be cancelled. */
  removal?: 'waiting' | 'removing';
}

/** Logins ProjectManager keeps on this computer that are not used here yet. */
export interface FoundLogins {
  count: number;
  names: string[];
}

export interface ProviderAccounts {
  providerId: string;
  name: string;
  /** Pool choices can be changed from the signed-in site. Credentials stay local. */
  canManagePool?: boolean;
  /** A background check for a missing workspace name is still running. */
  refreshingWorkspaces?: boolean;
  /** Move to the next account when one is at its limit. */
  pool: boolean;
  /** Fill first uses the earliest long-window reset. Spread compares room per bot. */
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
  /** True when the provider has no free key-check endpoint and checks the key at runtime. */
  keyLocalOnly?: boolean;
  /** The ways to sign in to one more. */
  methods: SignInMethod[];
  /** The computer's own login first, then added accounts in saved order. */
  accounts: CliAccount[];
}

export interface SignInState {
  /** A delayed cancel or pasted code must only affect this attempt. */
  attempt: string;
  accountId: number | null;
  /** A failed first sign-in discards the new account. Retry with a fresh one. */
  adding: boolean;
  submitted: boolean;
  method: SignInMethod;
  url: string | null;
  /** The one-time code to type on the sign-in page. */
  code: string | null;
  ended: boolean;
  error: string | null;
}
