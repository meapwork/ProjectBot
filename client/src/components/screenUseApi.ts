import { ask } from '../lib/ask';
import type {
  ScreenTimesReport,
  ScreenUse,
  Shortcut,
  VoiceLanguage,
} from '../../../shared/screenUse';

export interface ScreenUseInput {
  on?: boolean;
  shortcut?: Shortcut | 'none';
  bot?: number;
  fast?: boolean;
  language?: VoiceLanguage;
  /** Turns Screen Use on for the chosen bot. */
  use?: true;
  /** Shows something to say first, on the screen. */
  practice?: true;
  /** Opens the microphone, as the shortcut does. */
  listen?: true;
}

async function request(init?: RequestInit, more = ''): Promise<ScreenUse> {
  const res = await ask(`/api/screen-use${more}`, init);
  const data = (await res.json()) as ScreenUse & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data;
}

export const screenUseApi = {
  times: async (): Promise<ScreenTimesReport> => {
    const res = await ask('/api/screen-use/times');
    if (!res.ok) throw new Error(`Request failed (${res.status})`);
    return (await res.json()) as ScreenTimesReport;
  },
  status: () => request(),
  fetchVoice: () =>
    request(
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' },
      '/voice',
    ),
  change: (input: ScreenUseInput) =>
    request({
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }),
};
