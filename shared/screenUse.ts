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
export const VOICE_LANGUAGES = ['en', 'vi', 'auto'] as const;
export type VoiceLanguage = (typeof VOICE_LANGUAGES)[number];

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
  /** One local recogniser at a time. Each language has its own download. */
  language: VoiceLanguage;
  voice: { state: 'none' | 'fetching' | 'ready'; percent: number; problem: string | null };
}

/** Milliseconds except for the number of model trips. `act` and `done` count from the last word.
 *  Recognition overlaps the pause. A handoff is the time spent in Fast control before the CLI.
 *  The report derives `after` and `withAction` from runs that have both an action and a finish. */
export const SCREEN_STAGES = [
  'open',
  'words',
  'recognise',
  'prepare',
  'handoff',
  'start',
  'trips',
  'answer',
  'model',
  'screen',
  'act',
  'after',
  'withAction',
  'done',
] as const;
export type ScreenStage = (typeof SCREEN_STAGES)[number];
export type ScreenKind = 'plain' | 'fast' | 'bot' | 'microphone';
/** Only times and counts, never a word of what was said. */
export type ScreenTimes = {
  at: string;
  kind: ScreenKind;
} & Partial<Record<Exclude<ScreenStage, 'after' | 'withAction'>, number>>;
export interface ScreenTimesReport {
  kinds: {
    kind: ScreenKind;
    count: number;
    /** Only entries that recorded this stage count towards its median and 90th percentile. */
    stages: { stage: ScreenStage; count: number; median: number; slow: number }[];
  }[];
  newest: ScreenTimes[];
}
