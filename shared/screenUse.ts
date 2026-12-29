/** Screen Use: the floating icon over every window (docs/DESKTOP.md). */
export const SHORTCUTS = [
  'Ctrl+Alt+Space',
  'Alt+Shift+Space',
  'Ctrl+Alt+S',
  'Ctrl+Alt+B',
  // Last: OpenAI's Skydive has it too, and may only not be running now.
  'Ctrl+Shift+Space',
] as const;
export type Shortcut = (typeof SHORTCUTS)[number];
export const PLACES = [
  'top',
  'top-left',
  'top-right',
  'bottom',
  'bottom-left',
  'bottom-right',
] as const;
export type Place = (typeof PLACES)[number];

export interface ScreenUse {
  /** Windows, with what is needed to build the icon. */
  available: boolean;
  on: boolean;
  /** 'none': only by a click on the icon. */
  shortcut: Shortcut | 'none';
  /** The shortcut belongs to another program, so it does nothing here. */
  taken: boolean;
  /** Null when the owner has dragged it somewhere. */
  place: Place | null;
  /** What is said there goes to the fastest model, in a thread of its own. Else to the bot's own model and chat. */
  fast: boolean;
  /** The bot that gets what is written there. */
  bot: number | null;
  bots: { id: number; name: string; project: string; apps: boolean }[];
  problem: string | null;
  /** In development it keeps how long each part of a request takes. */
  measures: boolean;
  /** What recognises speech on this computer: about 111 MB to fetch, once. English. */
  voice: { state: 'none' | 'fetching' | 'ready'; percent: number; problem: string | null };
}

/** The parts of a request at the robot, in the order they come. `act` and `done` count from the last word, the others
 *  are one part each. */
export const SCREEN_STAGES = [
  'open',
  'words',
  'recognise',
  'prepare',
  'start',
  'answer',
  'model',
  'screen',
  'act',
  'done',
] as const;
export type ScreenStage = (typeof SCREEN_STAGES)[number];
export type ScreenKind = 'plain' | 'bot' | 'microphone';
/** Milliseconds, and never a word of what was said. */
export type ScreenTimes = {
  at: string;
  kind: ScreenKind;
  /** How often the model was asked for the next step. */
  trips?: number;
} & Partial<Record<ScreenStage, number>>;
export interface ScreenTimesReport {
  kinds: {
    kind: ScreenKind;
    count: number;
    /** `slow`: nine of ten were faster. */
    stages: { stage: ScreenStage; median: number; slow: number }[];
  }[];
  newest: ScreenTimes[];
}
