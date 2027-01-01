import { namedModels, type ToolModel } from '../../../shared/models';
import type { ModelTarget } from '../../../shared/team';

export const EFFORT_ORDER = [
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'ultra',
  'persistent',
] as const;

const EFFORT_SET = new Set<string>(EFFORT_ORDER);

export interface ModelGroup {
  /** Stable key for list rendering and selection matching. */
  key: string;
  label: string;
  description: string | null;
  isDefault: boolean;
  /** The concrete model id to send when selected. */
  primaryId: string;
  /** Supported effort levels, weakest first. */
  efforts: string[];
  /** Present when effort levels map to distinct model ids (e.g. Antigravity). */
  variantIds?: Record<string, string>;
}

const SUFFIX_RE = /^(.*?)\s*\((minimal|low|medium|high|xhigh|max|ultra|persistent)\)$/i;

function parseVariant(
  model: ToolModel,
): { baseId: string; baseLabel: string; effort: string } | null {
  const match = SUFFIX_RE.exec(model.label.trim());
  if (!match) return null;
  const effort = match[2]!.toLowerCase();
  if (!EFFORT_SET.has(effort)) return null;
  const idSuffix = `-${effort}`;
  if (!model.id.toLowerCase().endsWith(idSuffix)) return null;
  const baseId = model.id.slice(0, -idSuffix.length);
  const baseLabel = match[1]!.trim();
  if (!baseId || !baseLabel) return null;
  return { baseId, baseLabel, effort };
}

function sortEfforts(efforts: string[]): string[] {
  return [...new Set(efforts)].sort((a, b) => {
    const ai = EFFORT_ORDER.indexOf(a as (typeof EFFORT_ORDER)[number]);
    const bi = EFFORT_ORDER.indexOf(b as (typeof EFFORT_ORDER)[number]);
    if (ai === -1 && bi === -1) return a.localeCompare(b);
    if (ai === -1) return 1;
    if (bi === -1) return -1;
    return ai - bi;
  });
}

/**
 * Collapses effort-suffixed models (such as Antigravity's `gemini-4-neon-high` /
 * `gemini-4-neon-low`) into one logical entry with selectable efforts, and folds
 * Claude's redundant `id: 'default'` alias onto the matching listed model.
 */
export function groupModels(models: ToolModel[], selectedModelId?: string | null): ModelGroup[] {
  const byKey = new Map<string, ModelGroup>();
  const ordered: ModelGroup[] = [];

  for (const model of namedModels(models)) {
    const variant = parseVariant(model);
    if (variant) {
      const existing = byKey.get(variant.baseId);
      if (existing) {
        existing.variantIds ??= {};
        existing.variantIds[variant.effort] = model.id;
        existing.efforts = sortEfforts([...existing.efforts, variant.effort]);
        if (model.isDefault) {
          existing.isDefault = true;
          existing.primaryId = model.id;
        }
        if (!existing.description && model.description) existing.description = model.description;
        continue;
      }
      const group: ModelGroup = {
        key: variant.baseId,
        label: variant.baseLabel,
        description: model.description,
        isDefault: model.isDefault,
        primaryId: model.id,
        efforts: [variant.effort],
        variantIds: { [variant.effort]: model.id },
      };
      byKey.set(group.key, group);
      ordered.push(group);
      continue;
    }

    const group: ModelGroup = {
      key: model.id,
      label: model.label,
      description: model.description,
      isDefault: model.isDefault,
      primaryId: model.id,
      efforts: sortEfforts(model.efforts),
    };
    byKey.set(group.key, group);
    ordered.push(group);
  }

  if (
    selectedModelId &&
    selectedModelId !== 'default' &&
    !ordered.some(
      (g) =>
        g.primaryId === selectedModelId ||
        g.key === selectedModelId ||
        (g.variantIds && Object.values(g.variantIds).includes(selectedModelId)),
    )
  ) {
    ordered.push({
      key: selectedModelId,
      label: selectedModelId,
      description: 'Not in the current model list',
      isDefault: false,
      primaryId: selectedModelId,
      efforts: [],
    });
  }

  return ordered;
}

/** Finds which group and effort correspond to a saved `ModelTarget`. */
export function resolveGroupSelection(
  groups: ModelGroup[],
  modelId: string | null,
  reasoningEffort: string | null,
): { group: ModelGroup | null; effort: string | null } {
  if (!groups.length) return { group: null, effort: reasoningEffort };
  if (!modelId || modelId === 'default') {
    const def = groups.find((g) => g.isDefault) ?? null;
    return { group: def, effort: reasoningEffort };
  }
  for (const g of groups) {
    if (g.variantIds) {
      for (const [effort, id] of Object.entries(g.variantIds)) {
        if (id === modelId) return { group: g, effort };
      }
    }
    if (g.primaryId === modelId || g.key === modelId) {
      return { group: g, effort: reasoningEffort };
    }
  }
  return { group: null, effort: reasoningEffort };
}

/** Converts a group and effort pick back into a `ModelTarget`. */
export function targetForSelection(
  providerId: string,
  group: ModelGroup,
  effort: string | null,
  accountId: number | null,
): ModelTarget {
  if (group.variantIds) {
    const chosenEffort =
      (effort && group.variantIds[effort] ? effort : null) ??
      group.efforts.find((e) => group.variantIds![e] === group.primaryId) ??
      group.efforts[0] ??
      null;
    return {
      providerId,
      model: (chosenEffort && group.variantIds[chosenEffort]) || group.primaryId,
      reasoningEffort: null,
      accountId,
    };
  }
  return {
    providerId,
    model: group.primaryId,
    reasoningEffort: effort,
    accountId,
  };
}

/** A clean display name and effort for the closed trigger button. */
export function displayForTarget(
  models: ToolModel[] | null,
  modelId: string | null,
  reasoningEffort: string | null,
): { label: string | null; effort: string | null } {
  if (modelId === 'default') modelId = null;
  if (!models?.length) return { label: modelId, effort: reasoningEffort };
  const groups = groupModels(models, modelId);
  const { group, effort } = resolveGroupSelection(groups, modelId, reasoningEffort);
  if (group) return { label: group.label, effort };
  return { label: modelId, effort: reasoningEffort };
}

/** Normalizes a label into a family key for splitting newest vs older models. */
function familyKey(label: string): string {
  return label
    .toLowerCase()
    .replace(/\b\d+(?:\.\d+)*\b/g, '')
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const MAX_CURRENT_MODELS = 6;

/** Shows up to 6 current/newest-generation models, folding the rest into Older models. */
export function splitCurrentAndOlder(
  groups: ModelGroup[],
  selectedKey: string | null,
): { current: ModelGroup[]; older: ModelGroup[] } {
  if (groups.length <= MAX_CURRENT_MODELS) return { current: groups, older: [] };
  const keep = new Set<string>();
  for (const g of groups) {
    if (g.key === selectedKey) keep.add(g.key);
  }
  const seenFamilies = new Set<string>();
  for (const g of groups) {
    if (keep.size >= MAX_CURRENT_MODELS) break;
    const fam = familyKey(g.label);
    if (!seenFamilies.has(fam)) {
      seenFamilies.add(fam);
      keep.add(g.key);
    }
  }
  const current = groups.filter((g) => keep.has(g.key));
  const older = groups.filter((g) => !keep.has(g.key));
  return { current, older };
}
