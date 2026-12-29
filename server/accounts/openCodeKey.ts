// OpenCode has no sign-in that can be run per login, so an added login is one key of its Go plan. The
// provider is asked about it before it is kept, it lies encrypted in the database (vault/key.ts), and
// it is given to a process only at its start.

import type { UsageWindow } from '../../shared/limits.js';
import { num, record, str } from '../agents/structured/channel.js';

export const GO_USAGE_URL = 'https://opencode.ai/zen/go/v1/usage';
const TIMEOUT_MS = 15_000;
const WINDOWS: [name: string, label: string, minutes: number][] = [
  ['rolling', '5-hour', 300],
  ['weekly', 'Weekly', 10_080],
  ['monthly', 'Monthly', 43_200],
];

/** OpenCode runs models of many providers, and the Go plan is only about its own. */
export const planCounts = (providerId: string, model: string | null | undefined): boolean =>
  providerId !== 'opencode' || !!model?.startsWith('opencode-go/');

/** `refused` only when the provider said no to the key itself. */
export type GoAnswer = { windows: UsageWindow[] } | { error: string; refused?: true };

export function goWindows(body: unknown): UsageWindow[] {
  const usage = record(record(body).usage);
  return WINDOWS.flatMap(([name, label, windowMinutes]) => {
    const meter = record(usage[name]);
    const percent = meter.status === 'rate-limited' ? 100 : num(meter.percent);
    if (percent === null) return [];
    const reset = Date.parse(str(meter.resetsAt));
    return [
      {
        label,
        windowMinutes,
        usedPercent: Math.min(100, Math.max(0, percent)),
        resetsAt: Number.isFinite(reset) ? new Date(reset).toISOString() : null,
      },
    ];
  });
}

/** How much of a key's plan is used. No message is sent, so it costs nothing. */
export async function askGo(key: string, url = GO_USAGE_URL): Promise<GoAnswer> {
  let status: number;
  let body: unknown;
  try {
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
      // The key is for this address only.
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    status = response.status;
    body = await response.json().catch(() => null);
  } catch {
    // Not the error's own text: it could repeat the request.
    return { error: 'OpenCode could not be reached' };
  }
  if (status === 401) return { error: 'OpenCode does not accept this key', refused: true };
  if (status === 403)
    return { error: 'This key has no OpenCode Go plan, or the plan has ended', refused: true };
  if (status !== 200) return { error: `OpenCode could not answer (${status})` };
  const windows = goWindows(body);
  return windows.length ? { windows } : { error: 'OpenCode gave no plan usage for this key' };
}

/**
 * Adds the key to OpenCode's configuration, and leaves everything in it. It wins over the key OpenCode
 * keeps itself and over OPENCODE_API_KEY (tried with 1.19.0). The free models stay without a key.
 */
export function withOpenCodeKey(env: Record<string, string>, key: string): Record<string, string> {
  const config = JSON.parse(
    env.OPENCODE_CONFIG_CONTENT || process.env.OPENCODE_CONFIG_CONTENT || '{}',
  ) as Record<string, unknown>;
  const providers = record(config.provider);
  const go = record(providers['opencode-go']);
  return {
    ...env,
    OPENCODE_CONFIG_CONTENT: JSON.stringify({
      ...config,
      provider: {
        ...providers,
        'opencode-go': { ...go, options: { ...record(go.options), apiKey: key } },
      },
    }),
  };
}
