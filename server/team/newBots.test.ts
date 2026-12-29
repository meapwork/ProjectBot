import { expect, it } from 'vitest';
import { openDb } from '../db.js';
import { newBotModel, setNewBotModel } from './newBots.js';

it('starts new bots with the chosen model, while its tool is there', () => {
  const db = openDb(':memory:');
  expect(newBotModel(db, [])).toBeNull();
  // The owner's order, whatever order they were found in.
  expect(newBotModel(db, ['grok', 'codex'])?.providerId).toBe('codex');
  const chosen = { providerId: 'grok', model: 'grok-x', reasoningEffort: 'low', accountId: 7 };
  setNewBotModel(db, chosen);
  expect(newBotModel(db, ['claude', 'grok'])).toEqual({ ...chosen, accountId: null });
  expect(newBotModel(db, ['claude'])).toEqual({
    providerId: 'claude',
    model: null,
    reasoningEffort: null,
    accountId: null,
  });
  db.close();
});
