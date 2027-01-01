/** This computer and the owner's account at projectbot.me (docs/WEB-APP.md). Never what it proves itself with. */
export interface SiteLinkStatus {
  /** The site it talks to, as an address. */
  site: string;
  /**
   * off: not signed in. waiting: waiting for account sign-in in the browser. approved: confirmed on the site and
   * finishing connection. linked: signed in to the account.
   */
  state: 'off' | 'waiting' | 'approved' | 'linked';
  /** While waiting: one-time address that opens the account page to confirm this computer, and until when. */
  connectUrl: string | null;
  expiresAt: string | null;
  /** The account's address. */
  email: string | null;
  /** The name this computer has in the account. */
  name: string | null;
  linkedAt: string | null;
  /** When the site last heard from this computer. */
  lastSeen: string | null;
  /** Why it is not as it should be. */
  problem: string | null;
}
export const SITE_LINK_NAME_MAX = 60;

export interface SiteBrowser {
  id: string;
  label: string;
  createdAt: string;
  seenAt: string;
  /** The owner has not yet said, at this computer, that this was them. */
  isNew: boolean;
}

/** Whether this computer lets itself be opened from the owner's account on the site. */
export interface SiteOpenStatus {
  state: 'off' | 'on';
  /** Whether the connection to the site stands. */
  connected: boolean;
  /** What the owner compares with the page on the site: letters of this computer's own key. */
  fingerprint: string | null;
  /** The browsers that opened it, each with a sign-in of its own at the site. */
  devices: SiteBrowser[];
  problem: string | null;
}
export const SITE_OPEN_DEVICES_MAX = 20;
