import { useEffect, useState } from 'react';
import type { ToolModel, ToolModels } from '../../../shared/models';
import { api } from '../api';

const kept = new Map<string, ToolModels>();
const asking = new Map<string, Promise<ToolModels>>();

function load(providerId: string, refresh = false): Promise<ToolModels> {
  const running = asking.get(providerId);
  if (running) return running;
  const answer = api
    .models(providerId, refresh)
    .catch((e: unknown): ToolModels => ({
      models: kept.get(providerId)?.models ?? [],
      asOf: null,
      error: (e as Error).message,
    }))
    .then((next) => {
      kept.set(providerId, next);
      return next;
    })
    .finally(() => asking.delete(providerId));
  asking.set(providerId, answer);
  return answer;
}

/** The models a tool offers. Null until the first answer; the last one is shown at once. */
export function useModels(providerId: string): ToolModels | null {
  const [, redraw] = useState(0);
  useEffect(() => {
    let gone = false;
    void load(providerId).then(() => {
      if (!gone) redraw((n) => n + 1);
    });
    return () => {
      gone = true;
    };
  }, [providerId]);
  return kept.get(providerId) ?? null;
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
  list?.models.find((m) => m.isDefault);

/** The tool's own name for a model, or its id while that is not known. */
export function modelLabel(providerId: string, model: string | null): string | null {
  const list = kept.get(providerId) ?? null;
  if (!model) return defaultModel(list)?.label ?? null;
  return list?.models.find((m) => m.id === model)?.label ?? model;
}

/** For tests. */
export const forgetModels = (): void => kept.clear();
