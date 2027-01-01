/** A saved sign-in as the app shows it. The password only ever goes in. */
export interface VaultEntry {
  id: number;
  projectId: number;
  /** What bots call it. */
  name: string;
  /** When to use it, for bots. Empty without one. */
  hint: string;
  /** Where it may be filled in: "https://shop.com". */
  origin: string;
  username: string;
  /** The app can also fill in the website's one-time codes. */
  codes: boolean;
  usedBy: 'all' | number[];
  /** The owner is asked each time. */
  ask: boolean;
  lastUse: { at: string; by: string } | null;
}

/** Longest hint, in characters. */
export const HINT_MAX = 200;

export interface VaultInput {
  name: string;
  /** Left out when it stays as it was. */
  hint?: string;
  site: string;
  username: string;
  /** Left out when it stays as it was. */
  password?: string;
  /** The key of an authenticator app. Left out when it stays as it was, null to forget it. */
  authenticator?: string | null;
  usedBy: 'all' | number[];
  ask: boolean;
}

/** A saved key, such as one for an online service, that bots get as an environment variable. */
export interface VaultKeyEntry {
  id: number;
  projectId: number;
  name: string;
  hint: string;
  variable: string;
  usedBy: 'all' | number[];
}

export interface VaultKeyInput {
  name: string;
  /** Left out when it stays as it was. */
  hint?: string;
  variable: string;
  /** Left out when it stays as it was. */
  value?: string;
  usedBy: 'all' | number[];
}

/** A key a bot asks for. Its words, so they are shown and never followed. */
export interface KeyAsk {
  name: string;
  variable: string;
  why: string;
}
/** The name of an environment variable for a key. */
export const VARIABLE = /^[A-Z][A-Z0-9_]{1,63}$/;
