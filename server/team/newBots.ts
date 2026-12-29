import type { Db } from '../db.js';
import type { ModelTarget } from '../../shared/team.js';
import { TOOL_ORDER } from '../../shared/tools.js';
import { getSetting, setSetting } from '../store.js';

const SETTING = 'new-bots-start-with';
const plain = (providerId: string): ModelTarget => ({
  providerId,
  model: null,
  reasoningEffort: null,
  accountId: null,
});

/**
 * The model a new bot starts with: the owner's choice while its tool is installed, or else the first tool
 * there is. Null: nothing is installed.
 */
export function newBotModel(db: Db, installed: readonly string[]): ModelTarget | null {
  const chosen = getSetting<ModelTarget>(db, SETTING);
  if (chosen && installed.includes(chosen.providerId)) return chosen;
  const first = TOOL_ORDER.find((id) => installed.includes(id));
  return first ? plain(first) : null;
}

/** Without a login: which one a bot takes is said by the pool, or in its own form. */
export function setNewBotModel(db: Db, target: ModelTarget): void {
  setSetting(db, SETTING, { ...target, accountId: null });
}
