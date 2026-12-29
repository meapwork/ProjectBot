import type { SiteBrowser } from './siteLink.js';
import type { DesktopState } from './desktop.js';
import type { Noted } from './memory.js';
import type { MessageFile } from './messageFiles.js';
import type { Room } from './rooms.js';
import { TOOL_ORDER } from './tools.js';

// A project's team: Project > Agent > Thread. An agent has one main thread and any number of side
// threads; each thread runs in one CLI session. Everything said to a thread is a stored delivery with
// a status, whoever sent it. See docs/TEAM.md.

/**
 * queued: waiting for its turn. starting: typed into the CLI, not seen there yet. running: the CLI's
 * own transcript shows it. waiting: the turn is over, but teammates it asked still owe an answer, so
 * the work is not. completed / failed / interrupted / cancelled: over. unconfirmed: typed, but
 * the transcript never showed it; it is not sent again by itself, because it may have arrived.
 */
export const DELIVERY_STATUSES = [
  'queued',
  'starting',
  'running',
  'waiting',
  'completed',
  'failed',
  'interrupted',
  'cancelled',
  'unconfirmed',
] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

/**
 * request: the sender waits for an answer. update: it does not. result: the answer to a request.
 * routine: the clock started it, and nobody may be watching.
 */
export type DeliveryKind = 'request' | 'update' | 'result' | 'routine';

export interface TeamDelivery {
  id: number;
  kind: DeliveryKind;
  /** Who wrote it. An agent's name is kept as it was, so history survives a deleted agent. */
  from:
    | { kind: 'owner' }
    | { kind: 'agent'; agentId: number | null; threadId: number | null; name: string };
  to: { agentId: number; threadId: number; name: string };
  body: string;
  files?: MessageFile[];
  status: DeliveryStatus;
  /** Why it waits, failed or stopped, in words for the owner. */
  reason: string | null;
  /** What the agent wrote at the end of the turn this message started. */
  answer: string | null;
  /** When it changed files. */
  work?: TurnWork;
  /** When it used tools. */
  did?: TurnSteps;
  /** What the bot noted for all its conversations. */
  noted?: Noted[];
  /** A run of a routine that had nothing new to tell. */
  quiet: boolean;
  /** It waits for the owner's OK. */
  held: boolean;
  /** The owner's own, waiting behind work that could be stopped for it. */
  behind?: boolean;
  /** The owner sent it again: a later message took its place. */
  again?: boolean;
  /** The last part of the sender's conversation, which went along. */
  context: string | null;
  replyTo: number | null;
  createdAt: string;
  startedAt: string | null;
  endedAt: string | null;
}

/** What a thread is doing, for its row and the roster agents read. */
export type ThreadState =
  | 'new' // never started
  | 'idle'
  | 'working'
  | 'waiting' // idle, and another agent owes it an answer
  | 'needs-you' // the CLI asks the owner something
  | 'stopped';

/** Chosen by name: this computer's own login, also when its tool uses several in turn. */
export const OWN_LOGIN = 0;

/** One model an agent can run on. `accountId` null: a login with room, when its CLI uses several. */
/** How full a chat's memory gets before it is freed up, in percent, for the owner to choose from. */
export const COMPACT_CHOICES = [40, 50, 60, 70, 80, 90];
/** `at` null: as usual, which is `usual`, or whenever the tool itself decides. */
export interface CompactAt {
  at: number | null;
  usual: number | null;
}

export interface ModelTarget {
  providerId: string;
  model: string | null;
  reasoningEffort: string | null;
  accountId: number | null;
}

/** Tokens in the conversation and the size of the model's window, as the CLI reported them. */
export interface ContextFill {
  used: number;
  window: number;
}

/** Something a bot waits for the owner to allow or answer. */
export interface BotAsk {
  id: string;
  kind: 'approval' | 'question';
  title: string;
  /** The command, file or address it is about. With `files`, only what those do not say. */
  detail: string;
  /** What it wants to change. */
  files?: AskFile[];
  questions: AskQuestion[];
}
export interface AskFile {
  path: string;
  kind: 'add' | 'change' | 'delete';
  /** Hunks of a unified diff. Null: not known, or left out for its length. */
  patch: string | null;
  /** Something of the change is left out here. */
  cut?: boolean;
  /** Outside the project, or a file that git and the AI tools obey. */
  place?: 'outside' | 'guarded';
}
export interface AskQuestion {
  id: string;
  question: string;
  options: { label: string; description: string }[];
  several: boolean;
}

export interface TeamThread {
  id: number;
  agentId: number;
  title: string;
  main: boolean;
  archived: boolean;
  sessionId: number | null;
  /** What its session runs on, and why when that is not the agent's own model. */
  target: ModelTarget | null;
  onBackup: { reason: string; until: string | null } | null;
  /** Chosen for this thread alone. Null: the bot's own. */
  ownModel?: ModelTarget | null;
  /** Null: the CLI has not said. */
  context: ContextFill | null;
  compacting: boolean;
  state: ThreadState;
  /** Open requests to the owner, and what it is writing right now. */
  asks: BotAsk[];
  live: string;
  /** Its CLI runs in a terminal: opened by the owner, or a CLI without a structured connection. */
  terminal: boolean;
  queued: number;
  /** Names of the agents this thread waits for. */
  waitingFor: string[];
  unread: number;
  /** Its browser, when a page is open in it. */
  browser: {
    title: string;
    url: string;
    control: 'bot' | 'owner';
    asked: string | null;
    wantsSignIn: boolean;
    signIn: string | null;
    press: string | null;
    mark?: string | null;
  } | null;
  /** The apps of this computer it works in, or wants to. */
  desktop?: DesktopState | null;
  /** The name of a skill it wrote for the owner to look at. */
  draft?: string | null;
  /** A new bot or self-change it suggested for the owner to review in the form. */
  botDraft?: { kind: 'new' | 'edit'; name: string } | null;
  /** The finished thread that was archived to make room for this new one. */
  madeRoom?: { id: number; title: string } | null;
  /** The oldest message there is, to tell whether more can be shown. */
  first?: number | null;
  /** Newest thing said here, for the chat list. */
  last: { text: string; at: string } | null;
}

/** Where the owner has a bot in the list: on top, or put away. Either works like any other. */
export type BotPlace = 'pinned' | 'hidden' | null;

export interface TeamAgent {
  id: number;
  projectId: number;
  name: string;
  /** Short role shown as a chip, e.g. "Reviewer". */
  title: string;
  instructions: string;
  /** Its own model first, then up to MAX_BACKUPS others in the order they take over. */
  targets: ModelTarget[];
  /** Move on when a window of the login in use has this much left, in percent. */
  switchAtPercent: number | null;
  /** Its own rules for talking to other bots. Null: the project's. */
  rules: BotRules | null;
  /** Its CLI gets the messaging tools here. Others can only receive and answer. */
  canSend: boolean;
  place: BotPlace;
  /** A display group within this project. Never a filesystem path. */
  folder?: string | null;
  createdAt: string;
  threads: TeamThread[];
}

/** One project's agents, for the page that shows them all. */
export interface ProjectTeam {
  projectId: number;
  projectName: string;
  agents: TeamAgent[];
  rooms: Room[];
}

export interface TeamAgentInput {
  name: string;
  title: string;
  instructions: string;
  targets: ModelTarget[];
  switchAtPercent: number | null;
  rules: BotRules | null;
}

/** A new bot or self-change suggested by a bot, waiting for the owner to accept in the form. */
export interface BotDraft {
  kind: 'new' | 'edit';
  name: string;
  title: string;
  instructions: string;
  readsOnly: boolean;
}

/** Where a copy of a bot went, and what it is called there. */
export type BotCopied = { project: string; name: string }[];

/** What a bot may do in the project's files: as Settings has it for its AI tool, only read, change files and
 *  ask for the rest, or decide by itself. */
export type BotWork = 'tool' | 'read' | 'edit' | 'auto';

/** What a bot may do. */
export interface BotRules {
  work: BotWork;
  /** Bots it may write to and read. It may always answer who asked it. */
  talksTo: 'all' | number[];
  /** What goes along with a message: its words only, or also the last part of the sender's chat. */
  context: 'message' | 'recent';
  /** It may read the conversations of those bots when it asks to. */
  mayRead: boolean;
  /** Each message to another bot waits for the owner's OK. */
  confirm: boolean;
  /** How many messages may follow from one another without the owner. */
  maxHops: number;
  perHour: number;
  /** Its own browser: any website, only `sites`, or none. */
  browser: 'any' | 'listed' | 'off';
  sites: string[];
  /** Whose sign-ins its browser has: those of the project's bots, its own, or those of a profile (its id)
   *  that only the bots with that profile share. */
  signIns: 'project' | 'own' | number;
  /** Before it presses what pays, sends, publishes or deletes on a website: the owner is asked, or not. */
  serious: 'ask' | 'free';
  /** Screen Use, the apps of this computer: none, each one the owner allows for a task, or all without a question. */
  desktop: 'off' | 'ask' | 'on';
}
/** A browser that several bots share. The project's own has no id and no name. */
export interface BrowserProfile {
  id: number | null;
  name: string;
  /** The bots that browse in it. */
  usedBy: string[];
}
/** Everyone may ask everyone, and sees only what it was told. */
export const DEFAULT_RULES: BotRules = {
  work: 'tool',
  talksTo: 'all',
  context: 'message',
  mayRead: false,
  confirm: false,
  maxHops: 8,
  perHour: 30,
  browser: 'any',
  sites: [],
  signIns: 'project',
  serious: 'ask',
  desktop: 'off',
};

export const MAX_BACKUPS = 8;

/** CLIs whose project sessions get the messaging tools (server/boardMcp.ts). */
export const TEAM_SENDERS: readonly string[] = TOOL_ORDER;
/** CLIs an agent can run on: the ones with a conversation we can read back. */
export const TEAM_PROVIDERS: readonly string[] = TOOL_ORDER;

export const isOver = (status: DeliveryStatus): boolean =>
  status === 'completed' ||
  status === 'failed' ||
  status === 'interrupted' ||
  status === 'cancelled';

/** Something said, found by its words. */
export interface SaidMatch {
  message: number;
  /** One of the two: a bot's thread, or a channel. */
  thread: number | null;
  room: number | null;
  /** The bot, with its thread, or the channel. */
  where: string;
  project: string;
  /** Null: the owner. */
  who: string | null;
  text: string;
  at: string;
}

/** How far back to show a conversation: `more` messages from before this one, and all after it. */
export interface Past {
  from: number;
  more: number;
}

/** Something of a bot or a channel that the owner has not dealt with, for the bell. */
export interface Waiting {
  /** Of this occurrence: another answer has another one. */
  key: string;
  /** asks: work stands still until the owner answers. stuck: it cannot go on. news: an answer not read yet. */
  kind: 'asks' | 'stuck' | 'news';
  /** Of one that is stuck: when it goes on by itself, if that is known. */
  until?: string | null;
  project: string;
  agentId: number;
  threadId: number;
  roomId: number | null;
  /** The bot, or the channel for its news. */
  name: string;
  /** The thread or the channel it is in, when the name does not say. */
  where: string | null;
  text: string;
  at: string | null;
  /** To be answered on the spot. */
  ask: BotAsk | null;
}
/** What a bot noted as left open in its own conversation. Nothing waits for the owner's answer. */
export interface LeftOpen {
  id: number;
  projectId: number;
  project: string;
  agentId: number;
  threadId: number;
  name: string;
  where: string | null;
  text: string;
  at: string;
}
export interface WaitingList {
  items: Waiting[];
  /** Notes of all bots, newest first. */
  open?: LeftOpen[];
  /** Sessions of bots that are not in a terminal: what they wait for is among the items. */
  sessions: number[];
  /** What is wrong with the backups, for the computer the app runs on. */
  backups?: string | null;
  /** Browsers that opened this computer from the site and that the owner has not seen yet. Only on this computer. */
  browsers?: SiteBrowser[];
}

/** A file that a bot changed while it worked on a message, as its tool reported it. */
export interface FileChange {
  /** From the project's folder on, or the whole path when it is elsewhere. */
  path: string;
  kind: 'add' | 'change' | 'delete';
  added: number;
  removed: number;
  /** Why the change itself is not shown: it may hold a password, it is too long, or the tool did not say. */
  hidden: 'secret' | 'large' | 'unknown' | null;
}
export interface FilePatch {
  path: string;
  /** Hunks of a unified diff. */
  patch: string | null;
}
/** How many steps a turn took. The steps themselves are asked for with the id of the message. */
export interface TurnSteps {
  id: number;
  count: number;
  failed: number;
}
export interface DidStep {
  label: string;
  failed: boolean;
  /** Some of what it said, when it failed. */
  error: string | null;
}
/** What a turn did besides its answer. */
export interface TurnWork {
  /** Of the message, to ask for the changes themselves. */
  id: number;
  changes: FileChange[];
  /** It ran commands too, which can change more without saying so. */
  commands: boolean;
}

/** The bots it is listed with, in their order. Those of one project. */
export function botsBeside<T extends { place: BotPlace; folder?: string | null }>(
  bots: T[],
  bot: T,
): T[] {
  return bots.filter(
    (b) =>
      b.place === bot.place && (bot.place !== null || (b.folder ?? null) === (bot.folder ?? null)),
  );
}
