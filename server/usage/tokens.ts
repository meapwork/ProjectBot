import type { Tokens } from '../../shared/usage.js';

type Json = Record<string, unknown>;
const obj = (v: unknown): Json =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {};
const count = (from: Json, ...names: string[]): number | null => {
  for (const name of names) {
    const v = from[name];
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) return v;
  }
  return null;
};

/**
 * One count of tokens, by any of the tools. They disagree on whether what came from the cache is part of
 * the input, and what it thought part of the output. A total tells; without one, `apart` does.
 */
export function tokensOf(raw: unknown, apart = false): Tokens | null {
  const u = obj(raw);
  const input = count(u, 'inputTokens', 'input_tokens');
  const output = count(u, 'outputTokens', 'output_tokens');
  if (input === null || output === null) return null;
  const read =
    count(
      u,
      'cachedReadTokens',
      'cacheReadInputTokens',
      'cache_read_input_tokens',
      'cachedInputTokens',
      'cached_input_tokens',
    ) ?? 0;
  const written =
    count(
      u,
      'cachedWriteTokens',
      'cacheCreationTokens',
      'cacheCreationInputTokens',
      'cache_creation_input_tokens',
    ) ?? 0;
  const thought = count(u, 'thoughtTokens') ?? 0;
  const total = count(u, 'totalTokens', 'total_tokens');
  const rest = total === null ? null : total - input - output;
  const cacheApart =
    rest === null ? apart : read + written > 0 && rest >= read + written && rest > 0;
  const thoughtApart =
    rest !== null && thought > 0 && rest - (cacheApart ? read + written : 0) >= thought;
  return {
    input: cacheApart ? input + written : Math.max(0, input - read),
    cached: read,
    output: output + (thoughtApart ? thought : 0),
  };
}

export function sum(all: (Tokens | null)[]): Tokens | null {
  const known = all.filter((t) => t !== null);
  if (!known.length) return null;
  return known.reduce((a, b) => ({
    input: a.input + b.input,
    cached: a.cached + b.cached,
    output: a.output + b.output,
  }));
}

/** Claude Code's result: every model it used in the turn, those of its own helpers too. */
export function claudeTokens(result: Json): Tokens | null {
  const models = Object.values(obj(result.model_usage_since_last_result));
  return (
    (models.length ? sum(models.map((m) => tokensOf(m, true))) : null) ??
    tokensOf(result.usage, true)
  );
}
