// The models a provider offers for the owner's key, for the list in Settings. Asking costs nothing.

import { REALTIME_PROVIDER_NAMES, type RealtimeModel } from '../../shared/realtime.js';
import type { RealtimeProvider } from '../../shared/realtime.js';

const LIST_MS = 15_000;
/** Made for something else than reading a picture and answering in text. */
const OTHER_WORK =
  /audio|realtime|live|tts|transcribe|translate|image|embedding|search|codex|instruct|robotics|computer-use|moderation/;
/** A version of a day. The name without the date stands for the newest. */
const OF_A_DAY = /-\d{4}-\d{2}-\d{2}$|-\d{2}-\d{4}$/;
/** These cannot look at pictures. */
const BLIND = /^gpt-(3|4$|4-(?!turbo))/;

// The minimum varies even within Flash. Google routes 3.7 Flash to 3.8.
// Keep unlisted models on their defaults. See https://aistudio.google.com/docs/thinking
export function geminiThinkingLevel(model: string): 'low' | 'minimal' | undefined {
  switch (model) {
    case 'gemini-3-flash-preview':
    case 'gemini-3.1-flash-lite':
    case 'gemini-3.5-flash-lite':
    case 'gemini-3.6-flash':
      return 'minimal';
    case 'gemini-3-pro-preview':
    case 'gemini-3.1-pro-preview':
    case 'gemini-3.7-flash':
    case 'gemini-3.8-flash':
      return 'low';
  }
}

export async function listModels(
  provider: RealtimeProvider,
  apiKey: string,
  fetchFn: typeof fetch,
  today = new Date().toISOString().slice(0, 10),
): Promise<RealtimeModel[]> {
  const gemini = provider === 'gemini';
  const res = await fetchFn(
    gemini
      ? 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000'
      : 'https://api.openai.com/v1/models',
    {
      signal: AbortSignal.timeout(LIST_MS),
      headers: gemini ? { 'x-goog-api-key': apiKey } : { Authorization: `Bearer ${apiKey}` },
    },
  );
  const body = await res.text();
  if (!res.ok)
    throw new Error(
      `${REALTIME_PROVIDER_NAMES[provider]} HTTP ${res.status}: ${body.slice(0, 300)}`,
    );
  const data = JSON.parse(body) as {
    models?: { name?: string; displayName?: string; supportedGenerationMethods?: string[] }[];
    data?: { id?: string; shutdown_date?: string | null }[];
  };
  const all = gemini
    ? (data.models ?? [])
        .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
        .map((m) => ({ id: (m.name ?? '').replace(/^models\//, ''), label: m.displayName }))
        .filter((m) => m.id.startsWith('gemini-'))
    : (data.data ?? [])
        .filter((m) => !m.shutdown_date || m.shutdown_date > today)
        .map((m) => ({ id: m.id ?? '', label: undefined }))
        .filter((m) => /^gpt-\d/.test(m.id) && !BLIND.test(m.id));
  return all
    .filter((m) => !OTHER_WORK.test(m.id) && !OF_A_DAY.test(m.id))
    .map((m) => ({ id: m.id, label: m.label || m.id }))
    .sort((a, b) => b.id.localeCompare(a.id, 'en', { numeric: true }));
}
