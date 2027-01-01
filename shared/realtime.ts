export type RealtimeProvider = 'gemini' | 'openai';

export const REALTIME_DEFAULT_MODELS: Record<RealtimeProvider, string> = {
  gemini: 'gemini-3.5-flash-lite',
  openai: 'gpt-6-luna',
};

/** Defaults of before that the providers took away, on 2026-12-01 and 2027-01-14 (PM-1940). */
export const REALTIME_RETIRED = ['gemini-2.5-flash', 'gpt-4o-mini'];

export const REALTIME_PROVIDER_NAMES: Record<RealtimeProvider, string> = {
  gemini: 'Gemini',
  openai: 'OpenAI',
};

export interface RealtimeModel {
  id: string;
  label: string;
}

/** What the provider offers for the saved key. */
export interface RealtimeModels {
  provider: RealtimeProvider;
  models: RealtimeModel[];
  error: string | null;
}

export interface RealtimeStatus {
  configured: boolean;
  enabled: boolean;
  provider: RealtimeProvider;
  model: string;
  keyHint: string | null;
  maxSteps: number;
  error: string | null;
}

export interface RealtimeConfigInput {
  provider?: RealtimeProvider;
  model?: string;
  apiKey?: string;
  enabled?: boolean;
  maxSteps?: number;
}
