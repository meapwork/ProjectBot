export type RealtimeProvider = 'gemini' | 'openai';

export const REALTIME_DEFAULT_MODELS: Record<RealtimeProvider, string> = {
  gemini: 'gemini-2.5-flash',
  openai: 'gpt-4o-mini',
};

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
