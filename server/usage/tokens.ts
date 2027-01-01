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

/** `ran`: the models that did the work, the busiest first, where the tool names them. */
export type Counted = Tokens & { ran?: string[] };

export function sum(all: (Counted | null)[]): Counted | null {
  const known = all.filter((t) => t !== null);
  if (!known.length) return null;
  return known.reduce((a, b) => ({
    input: a.input + b.input,
    cached: a.cached + b.cached,
    output: a.output + b.output,
    ...((a.ran || b.ran) && { ran: [...new Set([...(a.ran ?? []), ...(b.ran ?? [])])] }),
  }));
}

/** Claude Code's result: every model it used in the turn, those of its own helpers too. */
export function claudeTokens(result: Json): Counted | null {
  const models = Object.entries(obj(result.model_usage_since_last_result)).map(([name, usage]) => ({
    name,
    tokens: tokensOf(usage, true),
  }));
  const all = sum(models.map((m) => m.tokens));
  if (!all) return tokensOf(result.usage, true);
  const size = (t: Tokens | null) => (t ? t.input + t.cached + t.output : 0);
  models.sort((a, b) => size(b.tokens) - size(a.tokens));
  return { ...all, ran: models.map((m) => m.name) };
}

/**
 * The model a turn is listed under: the chosen one, unless its tool says that only others ran (PM-1931).
 * "haiku" and "opus[1m]" stand for a longer name with that word in it.
 */
export function listedModel(chosen: string | null, ran: string[] = []): string | null {
  const word = chosen?.replace(/\[.*$/, '');
  if (!word || word === 'default' || !ran.length || ran.some((name) => name.includes(word)))
    return chosen;
  return ran[0]!;
}
