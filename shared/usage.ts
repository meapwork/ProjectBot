// What the bots and subagents used, as their AI tools report it (docs/USAGE.md).

/** Of one or more turns. The three do not overlap. */
export interface Tokens {
  /** What it read for the first time. */
  input: number;
  /** What it read again from the provider's cache, which costs far less. */
  cached: number;
  output: number;
}

export interface UsedEntry extends Tokens {
  /** YYYY-MM-DD, by this computer's clock. */
  day: string;
  projectId: number | null;
  project: string;
  kind: 'bot' | 'subagent';
  who: string;
  /** Null: deleted since, or a subagent. */
  agentId: number | null;
  providerId: string;
  /** Null: the tool's own default. */
  model: string | null;
  turns: number;
  /** How many of the turns came without a count. */
  unknown: number;
}

export interface UsageReport {
  /** The first day of the period. */
  from: string;
  to: string;
  /** The first turn ever counted. Null: none yet. */
  since: string | null;
  entries: UsedEntry[];
  /** Per tool, the login that new work without a chosen login starts on. Null: this computer's own. */
  next: Record<string, number | null>;
}

export const USAGE_DAYS = [1, 7, 30] as const;
