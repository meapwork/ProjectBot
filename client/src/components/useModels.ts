import { useEffect, useState } from 'react';
import { namedModels, type ToolModel, type ToolModels } from '../../../shared/models';
import { api } from '../api';
import { accountRevision, useAccountRevision } from './useAccounts';

const kept = new Map<string, ToolModels>();
const asking = new Map<string, Promise<ToolModels>>();

const cacheKey = (provider: string, login: number | null) => `${provider}:${login ?? 'pool'}`;

function load(providerId: string, accountId: number | null, revision: number): Promise<ToolModels> {
  const key = cacheKey(providerId, accountId);
  const request = `${key}:${revision}`;
  const running = asking.get(request);
  if (running) return running;
  const answer = api
    .models(providerId, false, accountId)
    .catch((e: unknown): ToolModels => ({
      models: [],
      asOf: null,
      error: (e as Error).message,
    }))
    .then((next) => {
      if (asking.get(request) === answer) kept.set(key, next);
      return next;
    })
    .finally(() => {
      if (asking.get(request) === answer) asking.delete(request);
    });
  asking.set(request, answer);
  return answer;
}

/** Warm the model lists for sibling tools ahead of a click so switching never flashes empty. */
export function prefetchModels(
  providers: readonly string[],
  accountId: number | null = null,
): void {
  for (const providerId of providers) {
    if (kept.has(cacheKey(providerId, accountId))) continue;
    void load(providerId, accountId, accountRevision(providerId));
  }
}

/** The models a tool offers. Null until the first answer; the last one is shown at once. */
export function useModels(
  providerId: string,
  accountId: number | null = null,
  enabled = true,
): ToolModels | null {
  const revision = useAccountRevision(providerId);
  const [, redraw] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let gone = false;
    let timer: number | undefined;
    const read = () => {
      void load(providerId, accountId, revision).then((list) => {
        if (gone) return;
        redraw((n) => n + 1);
        if (list?.pending) timer = window.setTimeout(read, 800);
      });
    };
    read();
    return () => {
      gone = true;
      window.clearTimeout(timer);
    };
  }, [providerId, accountId, revision, enabled]);
  return kept.get(cacheKey(providerId, accountId)) ?? null;
}

const EFFORTS: Record<string, string> = {
  none: 'No thinking',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra high',
  max: 'Max',
  ultra: 'Ultra',
  persistent: 'Persistent',
};
export const effortWords = (effort: string): string => EFFORTS[effort] ?? effort;

/** What the tool uses when no model is chosen. */
export const defaultModel = (list: ToolModels | null): ToolModel | undefined =>
  namedModels(list?.models ?? []).find((m) => m.isDefault);

/** The tool's own name for a model, or its id while that is not known. */
export function modelLabel(
  providerId: string,
  model: string | null,
  accountId: number | null = null,
): string | null {
  const list = kept.get(cacheKey(providerId, accountId)) ?? null;
  if (!model || model === 'default') return defaultModel(list)?.label ?? null;
  return list?.models.find((m) => m.id === model)?.label ?? model;
}

export function forgetModels(provider?: string): void {
  for (const cache of [kept, asking])
    for (const key of cache.keys())
      if (!provider || key.startsWith(provider + ':')) cache.delete(key);
}
