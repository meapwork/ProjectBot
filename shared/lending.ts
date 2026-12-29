/** Taking a sign-in of the bots' browser to a ProjectBot on another computer (docs/BROWSER.md). */
export interface LentSignIn {
  id: number;
  direction: 'sent' | 'received';
  site: string;
  /** The other computer and its project. */
  other: string;
  at: string;
  /** When it is taken out of the receiving browser. */
  until: string;
  /** The browser profile it is in or came from. Null: the browser of the project. */
  profile: string | null;
}
/** A website open in a bot's browser here. */
export interface LendableSite {
  site: string;
  /** The browser profile it is open in. Null: the browser of the project. */
  profile: number | null;
  /** Domains its cookies are for as a whole: what goes along beyond this one address. */
  covers: string[];
}
export interface LendRequest {
  code: string;
  /** Shown on both computers, so that the owner sees it is the same request. */
  check: string;
  until: string;
}
export interface LentText {
  text: string;
  check: string;
  other: string;
  /** Parts that did not fit or cannot move. */
  leftOut: boolean;
}
export const LEND_DAYS = [1, 7, 30] as const;
