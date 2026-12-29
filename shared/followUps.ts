/** What the server knows now; `more` while GitHub has not answered yet. */
export interface FollowUpList {
  items: FollowUp[];
  more: boolean;
}

/** Something in the project that seems to wait, from facts only: no model has judged it. */
export interface FollowUp {
  /** The fact and its state: hidden once, it returns when that changed. */
  key: string;
  /** "PB-12" or "#12", as the message names it. */
  about: string;
  /** "waits in Review for 3 days" */
  what: string;
  /** For the screen only. Others may have written it, so it is never part of the message. */
  title: string;
  /** What goes into the message box. */
  text: string;
}
