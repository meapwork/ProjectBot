import type { ModelTarget } from './team.js';
// Work a bot starts by the clock, or when something calls its address.

/** Times are this computer's own. Days: 0 is Sunday. */
export type Schedule =
  | { kind: 'every'; minutes: number }
  | { kind: 'days'; time: string; days: number[] }
  | { kind: 'once'; at: string }
  /** When its address is called (docs/WEBHOOKS.md). */
  | { kind: 'web' };

export type RoutineRunStatus =
  | 'running'
  | 'done'
  | 'quiet' // nothing new to tell
  | 'failed'
  | 'stopped'
  | 'missed' // the app was not running then
  | 'skipped'; // the one before it was still going

export interface RoutineRun {
  id: number;
  status: RoutineRunStatus;
  byHand: boolean;
  startedAt: string;
  endedAt: string | null;
  note: string | null;
  /** When it should have started, if ProjectBot was not running then. */
  dueAt: string | null;
  /** The steps it took so far, the first is 0. Missing when the routine was changed since. */
  path?: number[];
  /** 0-based steps currently running in parallel. Omitted when sequential or plan changed. */
  activeSteps?: number[];
}

/** Forward branch connection from a step in a multi-step routine. Null target ends the run. */
export interface StepLink {
  /** 0-based source step (0 = Step 1, 1 = Step 2, ...). */
  from: number;
  /** Optional exact last-line match (case-sensitive). Omitted or empty means the default path. */
  when?: string;
  /** 0-based destination step (strictly greater than `from`), or null to end the run. */
  to: number | null;
}

export interface Routine {
  reviewSteps?: boolean;
  continueOn?: string;
  fallbackTask?: string;
  fallbackAgent?: number | null;
  joinFinal?: boolean;
  /** Zero-based position of the first shared task, excluding step one. */
  joinStep?: number | null;
  /** Forward branch connections between steps (0-based indices). */
  stepLinks?: StepLink[];
  pendingStep?: {
    run: number;
    /** Its place among the steps, or OTHER_WAY. */
    step?: number;
    after: number;
    task: string;
    agentId?: number | null;
    later?: string[];
    laterAgents?: (number | null)[];
  };
  steps?: string[];
  /** Parallel to `steps`: bot id per added step, or null for the step 1 bot. */
  stepAgents?: (number | null)[];
  id: number;
  projectId: number;
  /** Who does it: a bot, or a channel. The other one is null. */
  agentId: number | null;
  roomId: number | null;
  title: string;
  task: string;
  schedule: Schedule;
  active: boolean;
  nextAt: string | null;
  /** It does not run after this. */
  endsAt: string | null;
  /** A run at a set time that was missed happens once when ProjectBot is back. */
  catchUp: boolean;
  /** A model for its runs alone. Null: as its bot. Not for a channel. */
  model: ModelTarget | null;
  /** Project-relative script run before starting a bot turn. Null means none. */
  checkScript: string | null;
  /** Why it stopped for good: its bot said that it is finished, or its end came. */
  ended: 'done' | 'time' | null;
  /** Where its runs are written. Null until the first one, and for a channel. */
  threadId: number | null;
  madeByBot: boolean;
  /** Newest first. */
  runs: RoutineRun[];
}

/** The address that starts a routine. The secret is told only when it is made. */
export interface RoutineHook {
  /** Null until it has a secret. */
  path: string | null;
  /** Its address at projectbot.me, when it is allowed for this routine. */
  publicUrl?: string | null;
  /** Whether it may be called from the internet (off by default). */
  internet?: boolean;
  /** Whether this computer is linked to the site and the site passes calls on. */
  internetReady?: boolean;
  /** Event names allowed to start a run (empty means any event). `ping` is always answered. */
  filters?: string[];
  /** Newest first. */
  events: { id: number; at: string; kind: string; waiting: boolean }[];
}

export interface RoutineInput {
  reviewSteps?: boolean;
  continueOn?: string;
  fallbackTask?: string;
  fallbackAgent?: number | null;
  joinFinal?: boolean;
  /** Zero-based position of the first shared task, excluding step one. */
  joinStep?: number | null;
  /** Forward branch connections between steps (0-based indices). */
  stepLinks?: StepLink[];
  /** Additional turns after the first task. */
  steps?: string[];
  /** Parallel to `steps`: bot id per added step, or null for the step 1 bot. */
  stepAgents?: (number | null)[];
  /** One of the two. */
  agentId: number | null;
  roomId: number | null;
  title: string;
  task: string;
  schedule: Schedule;
  active: boolean;
  endsAt?: string | null;
  /** True unless said otherwise. */
  catchUp?: boolean;
  model?: ModelTarget | null;
  checkScript?: string | null;
}

/** In the path of a run: the fallback task. */
export const OTHER_WAY = -1;
export const ROUTINE_TITLE_MAX = 60;
export const ROUTINE_TASK_MAX = 8_000;
export const ROUTINE_STEPS_MAX = 8;
export const ROUTINE_LINKS_MAX = 24;
export const ROUTINE_CHECK_MAX = 260;
export const MIN_EVERY_MINUTES = 5;
export const MAX_EVERY_MINUTES = 7 * 24 * 60;
