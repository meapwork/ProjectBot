import { describe, expect, it } from 'vitest';
import type { ToolModel } from '../../../shared/models';
import {
  displayForTarget,
  groupModels,
  resolveGroupSelection,
  splitCurrentAndOlder,
  targetForSelection,
} from './modelGroups';

const agy: ToolModel[] = [
  {
    id: 'gemini-4-neon-high',
    label: 'Gemini Neon (High)',
    description: null,
    efforts: [],
    isDefault: false,
  },
  {
    id: 'gemini-4-neon-xhigh',
    label: 'Gemini Neon (XHigh)',
    description: null,
    efforts: [],
    isDefault: false,
  },
  {
    id: 'gemini-4-neon-medium',
    label: 'Gemini Neon (Medium)',
    description: null,
    efforts: [],
    isDefault: false,
  },
  {
    id: 'gemini-4-neon-low',
    label: 'Gemini Neon (Low)',
    description: null,
    efforts: [],
    isDefault: false,
  },
  {
    id: 'gemini-4-carbon-high',
    label: 'Gemini Carbon (High)',
    description: null,
    efforts: [],
    isDefault: false,
  },
  {
    id: 'gemini-4-carbon-low',
    label: 'Gemini Carbon (Low)',
    description: null,
    efforts: [],
    isDefault: false,
  },
];

const claude: ToolModel[] = [
  {
    id: 'default',
    label: 'Opus 5.6',
    description: 'Opus 5.6 · default',
    efforts: ['low', 'medium', 'high'],
    isDefault: true,
    fullName: 'opus',
  },
  {
    id: 'opus',
    label: 'Opus 5.6',
    description: 'For complex work',
    efforts: ['low', 'medium', 'high'],
    isDefault: false,
  },
  {
    id: 'fable-5-2',
    label: 'Fable 5.2',
    description: 'Toughest',
    efforts: ['low', 'high'],
    isDefault: false,
  },
  {
    id: 'sonnet-5-6',
    label: 'Sonnet 5.6',
    description: 'Balanced',
    efforts: ['low', 'high'],
    isDefault: false,
  },
  { id: 'haiku-5-5', label: 'Haiku 5.5', description: 'Fast', efforts: [], isDefault: false },
  {
    id: 'opus-5-5',
    label: 'Opus 5.5',
    description: 'Older',
    efforts: ['low', 'high'],
    isDefault: false,
  },
  {
    id: 'sonnet-5-5',
    label: 'Sonnet 5.5',
    description: 'Older',
    efforts: ['low', 'high'],
    isDefault: false,
  },
  {
    id: 'fable-5-1',
    label: 'Fable 5.1',
    description: 'Older',
    efforts: ['low', 'high'],
    isDefault: false,
  },
];

describe('modelGroups', () => {
  it('collapses Antigravity effort variants into one row with sorted efforts', () => {
    const groups = groupModels(agy);
    expect(groups.map((g) => g.label)).toEqual(['Gemini Neon', 'Gemini Carbon']);
    expect(groups[0]!.efforts).toEqual(['low', 'medium', 'high', 'xhigh']);

    const sel = resolveGroupSelection(groups, 'gemini-4-neon-xhigh', null);
    expect(sel.group?.label).toBe('Gemini Neon');
    expect(sel.effort).toBe('xhigh');

    expect(targetForSelection('antigravity', sel.group!, 'low', null)).toEqual({
      providerId: 'antigravity',
      model: 'gemini-4-neon-low',
      reasoningEffort: null,
      accountId: null,
    });

    expect(displayForTarget(agy, 'gemini-4-neon-xhigh', null)).toEqual({
      label: 'Gemini Neon',
      effort: 'xhigh',
    });
  });

  it('folds Claude default alias onto the matching concrete model and splits older generations', () => {
    const groups = groupModels(claude);
    expect(groups.filter((g) => g.label === 'Opus 5.6')).toHaveLength(1);
    const opus = groups.find((g) => g.label === 'Opus 5.6')!;
    expect(opus.isDefault).toBe(true);
    expect(resolveGroupSelection(groups, null, 'high').group).toBe(opus);
    expect(targetForSelection('claude', opus, 'high', null)).toEqual({
      providerId: 'claude',
      model: 'opus',
      reasoningEffort: 'high',
      accountId: null,
    });

    const { current, older } = splitCurrentAndOlder(groups, 'fable-5-1');
    expect(current.map((g) => g.label)).toContain('Opus 5.6');
    expect(current.map((g) => g.label)).toContain('Fable 5.2');
    expect(current.map((g) => g.label)).toContain('Sonnet 5.6');
    expect(current.map((g) => g.label)).toContain('Haiku 5.5');
    expect(current.map((g) => g.label)).toContain('Fable 5.1');
    expect(older.map((g) => g.label)).toEqual(['Opus 5.5', 'Sonnet 5.5']);
  });

  it('never offers an unnamed alias, even for an old selection or a mixed pool', () => {
    const alias = { ...claude[0]!, fullName: undefined, label: 'Default model' };
    expect(groupModels([alias], 'default')).toEqual([]);
    expect(groupModels([alias, claude[1]!]).map((g) => g.primaryId)).toEqual(['opus']);
    expect(groupModels([claude[0]!])[0]?.primaryId).toBe('opus');
    expect(displayForTarget([alias], 'default', null).label).toBeNull();
    expect(groupModels([], 'my-custom-model')[0]?.primaryId).toBe('my-custom-model');
  });
});
