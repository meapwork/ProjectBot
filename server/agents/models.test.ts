import { expect, it, vi } from 'vitest';
import type { ToolModel } from '../../shared/models.js';
import { openDb } from '../db.js';
import {
  antigravityModels,
  claudeModels,
  codexModels,
  grokModels,
  ModelBook,
  openCodeModels,
} from './models.js';

it('reads the list each tool gives', () => {
  const claude = claudeModels({
    type: 'control_response',
    response: {
      request_id: 'models',
      response: {
        models: [
          { value: 'default', displayName: 'Default (recommended)', description: 'Opus 9 · Work' },
          {
            value: 'haiku',
            displayName: 'Haiku 9',
            supportsEffort: true,
            supportedEffortLevels: ['low', 'high'],
          },
          { value: 'old', displayName: 'Old', supportedEffortLevels: ['low'] },
        ],
      },
    },
  });
  expect(claude?.map((m) => [m.id, m.label, m.efforts, m.isDefault])).toEqual([
    ['default', 'Opus 9', [], true],
    ['haiku', 'Haiku 9', ['low', 'high'], false],
    ['old', 'Old', [], false],
  ]);
  expect(claudeModels({ type: 'system' })).toBeNull();

  const codex = codexModels({
    data: [
      {
        model: 'gpt-9',
        displayName: 'GPT 9',
        isDefault: true,
        supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'max' }],
      },
      { model: 'secret', hidden: true },
    ],
  });
  expect(codex.map((m) => [m.id, m.label, m.efforts, m.isDefault])).toEqual([
    ['gpt-9', 'GPT 9', ['low', 'max'], true],
  ]);

  expect(
    grokModels(
      'You are logged in.\n\nDefault model: grok-9\n\nAvailable models:\n  * grok-9 (default)\n  - grok-8\n',
    ).map((m) => [m.id, m.isDefault]),
  ).toEqual([
    ['grok-9', true],
    ['grok-8', false],
  ]);
  expect(
    antigravityModels('Fetching available models...\ngemini-9-high\tGemini 9 (High)\r\n').map(
      (m) => [m.id, m.label, m.efforts],
    ),
  ).toEqual([['gemini-9-high', 'Gemini 9 (High)', []]]);
  expect(openCodeModels('opencode/big-pickle\nsome words\n').map((m) => m.id)).toEqual([
    'opencode/big-pickle',
  ]);
});

it('keeps a list, renews an old one behind it, and keeps it when the tool fails', async () => {
  const db = openDb(':memory:');
  let now = Date.parse('2026-12-25T10:00:00Z');
  const model = (id: string): ToolModel => ({
    id,
    label: id,
    description: null,
    efforts: [],
    isDefault: false,
  });
  const ask = vi.fn(async () => [model('a')]);
  const book = new ModelBook(db, ask, () => now);
  const ids = async (refresh = false) => (await book.get('codex', refresh)).models.map((m) => m.id);

  expect(await ids()).toEqual(['a']);
  expect(await ids()).toEqual(['a']);
  expect(ask).toHaveBeenCalledTimes(1);

  now += 7 * 60 * 60_000;
  ask.mockResolvedValueOnce([model('b')]);
  expect(await ids()).toEqual(['a']);
  await vi.waitFor(async () => expect(await ids()).toEqual(['b']));
  expect(ask).toHaveBeenCalledTimes(2);

  ask.mockRejectedValueOnce(new Error('signed out'));
  expect(await book.get('codex', true)).toMatchObject({
    error: 'signed out',
    models: [{ id: 'b' }],
  });
  // A new book, as after a restart, still has it.
  expect((await new ModelBook(db, ask, () => now).get('codex')).models[0]!.id).toBe('b');
  db.close();
});
