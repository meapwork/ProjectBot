import { TOOL_ORDER } from './tools.js';

// Specialists: one-shot subagents that any agent can call on any CLI, with a backup list.

export const SPECIALIST_PROVIDERS = TOOL_ORDER;

export type SpecialistProviderId = (typeof SPECIALIST_PROVIDERS)[number];
export type SpecialistAccess = 'read' | 'edit';
export type SpecialistRotation = 'in-order' | 'spread';

export const SPECIALIST_MAX_TARGETS = 9;
export const SPECIALIST_NAME_MAX = 60;
export const SPECIALIST_PURPOSE_MAX = 300;
/** Instructions and task together must fit in a Windows command line for some CLIs. */
export const SPECIALIST_INSTRUCTIONS_MAX = 6000;
export const SPECIALIST_TASK_MAX = 20_000;
export const SPECIALIST_ANSWER_MAX = 32_000;

export interface SpecialistTarget {
  providerId: SpecialistProviderId;
  model: string | null;
  reasoningEffort: string | null;
  /** Null: a login with room, when its tool uses several. OWN_LOGIN: this computer's. */
  accountId: string | null;
}

export interface SpecialistHold {
  reason: string;
  /** When the target is expected back, or null when unknown. */
  until: string | null;
}

export interface SpecialistInput {
  /** Null: every project. */
  projectId: number | null;
  name: string;
  purpose: string;
  instructions: string;
  access: SpecialistAccess;
  timeoutMinutes: number;
  targets: SpecialistTarget[];
  /** Use the shared models for this definition's scope, including the switch threshold. */
  inheritModels?: boolean;
  rotation: SpecialistRotation;
  /** Leave a model when this much of a limit is left; null waits for the limit. */
  switchAtPercent: number | null;
}

export interface Specialist extends SpecialistInput {
  id: number;
  createdAt: string;
  updatedAt: string;
}

export interface SpecialistView extends Specialist {
  /** One entry per target: why it is held, or null when it is ready. */
  holds: (SpecialistHold | null)[];
  /** Index of the target a run started now would use, or null when all are held. */
  nextTarget: number | null;
}

export type SpecialistRunStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface SpecialistAttempt {
  target: SpecialistTarget;
  startedAt: string;
  endedAt: string | null;
  outcome: 'running' | 'completed' | 'failed' | 'timed_out' | 'cancelled';
  reason: string | null;
}

export interface SpecialistRun {
  id: number;
  specialistId: number | null;
  specialistName: string;
  sessionId: number | null;
  projectId: number;
  task: string;
  status: SpecialistRunStatus;
  attempts: SpecialistAttempt[];
  answer: string | null;
  /** Project-relative paths the CLI reported or that changed while it ran. */
  files: string[];
  /** Why the run failed or was cancelled. */
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  endedAt: string | null;
  /** The bot that called it, where several can have. */
  by?: string;
}
