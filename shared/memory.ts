/** Something a bot keeps in mind in every conversation. */
export interface Memory {
  id: number;
  text: string;
  /** Written or changed by the owner. */
  byOwner: boolean;
  at: string;
}
/** What came of an answer. `shared`: the owner gave it to every bot in the project. */
export interface Noted {
  id: number;
  text: string;
  shared?: true;
}
export const MEMORY_MAX = 300;
export const MAX_MEMORIES = 50;

/** After how many messages of the owner a bot may look for what it missed. */
export const LOOK_BACK_EVERY = [10, 20, 40] as const;
export interface LookBack {
  /** Null: it does not. */
  every: number | null;
}
