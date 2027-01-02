import type { CloseTabGroup } from './browserTabs.js';
import type { BotRules } from './team.js';

/** The most pages one bot browser keeps open at once. */
export const BROWSER_MAX_TABS = 5;

/** Each thread has its own tabs. Sign-ins belong to its selected browser profile. */
export interface BrowserTab {
  id: string;
  title: string;
  url: string;
  active: boolean;
  loading: boolean;
  /** The server can open this address again without replaying a sign-in. */
  canDuplicate: boolean;
  /** The owner can pin a tab at the front for the life of this thread's browser. */
  pinned: boolean;
}

/** Actions in the panel while the owner has control. */
export type BrowserMove =
  | { action: 'go'; url: string }
  | { action: 'back' | 'forward' }
  | { action: 'new'; after?: string }
  | { action: 'reload'; tab?: string }
  | { action: 'show' | 'close' | 'duplicate' | 'reopen'; tab: string }
  | { action: CloseTabGroup; tab: string; targets: string[] }
  | { action: 'clear'; tab: string; origin: string }
  | { action: 'pin'; tab: string; pinned: boolean }
  | { action: 'move'; tab: string; to: number };

/** Something the bot marked on the page for the owner to see, without pressing it. */
export interface BrowserMark {
  id: string;
  /** Position and size in the page's own CSS pixels (`0..width`, `0..height`). */
  x: number;
  y: number;
  width: number;
  height: number;
  /** A few words shown beside the mark. */
  note: string;
  /** The name of what was marked, such as “Save” or a button. */
  label: string;
}

export interface BrowserState {
  tabs: BrowserTab[];
  /** Only the id, never the address. Forgotten when control changes hands. */
  reopen: string | null;
  /** Changes when a different tab or document is shown or control changes hands. */
  inputId: string;
  url: string;
  title: string;
  loading: boolean;
  /** Who works in it now. The other one waits. */
  control: 'bot' | 'owner';
  /** The owner clicked or typed in the page, so the bot waits out a short quiet. */
  yielded: boolean;
  /** The pause turned the bot away, so it starts again by itself when the pause ends. */
  goesOn: boolean;
  /** What the bot is doing this moment, such as "Clicking “Search”". Never what it types. */
  doing: string | null;
  /** Where it last pointed, in the page's own pixels. */
  pointer: { x: number; y: number } | null;
  /** Something the bot marked on the page for the owner, without pressing it. */
  mark: BrowserMark | null;
  /** What the bot needs the owner for, such as signing in. */
  asked: string | null;
  /** It asks for a sign-in, so the owner may also save one in the vault. */
  wantsSignIn: boolean;
  /** A saved sign-in the bot wants to use here, waiting for the owner's yes. */
  signIn: { id: string; name: string; origin: string } | null;
  /** The id of a press that pays, sends, publishes or deletes, waiting for the owner's yes. */
  press: string | null;
  width: number;
  height: number;
}

/** One picture of the page, or only its new state. */
export interface BrowserFrame {
  v: number;
  state: BrowserState;
  /** Sent on connecting. A change of browser ends the old feed. */
  profile?: BrowserChoice;
  image: string | null;
  mime?: string;
}

export interface BrowserChoice {
  projectId: number;
  current: BotRules['signIns'];
  name: string;
  source: 'project' | 'override' | 'custom';
  projectDefault: BotRules['signIns'];
  enabled: boolean;
  signInPages: { name: string; url: string }[];
}
