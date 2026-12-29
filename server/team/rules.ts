import { type BotRules, DEFAULT_RULES } from '../../shared/team.js';
import type { Db } from '../db.js';
import { deleteSetting, getSetting, setSetting } from '../store.js';
import type { AgentRow, MessageRow } from './store.js';

// Who a bot may talk to and what goes along. A bot follows its project until it has rules of its own.
// The service checks these on every call, so they hold whatever a bot was told or talked into.

const key = (projectId: number) => `bot-rules-${projectId}`;

type Saved = Partial<BotRules> & { ownSignIns?: boolean };
/** Before there were profiles this was a yes or no. */
function read({ ownSignIns, ...saved }: Saved = {}): BotRules {
  return { ...DEFAULT_RULES, ...(ownSignIns ? { signIns: 'own' } : {}), ...saved };
}

export function projectRules(db: Db, projectId: number): BotRules {
  return read(getSetting<Saved>(db, key(projectId)) ?? undefined);
}
export function setProjectRules(db: Db, projectId: number, rules: BotRules): void {
  setSetting(db, key(projectId), rules);
}

export const clearProjectRules = (db: Db, projectId: number): void =>
  deleteSetting(db, key(projectId));

export function rulesOf(db: Db, agent: AgentRow): BotRules {
  return agent.rules_json
    ? read(JSON.parse(agent.rules_json) as Saved)
    : projectRules(db, agent.project_id);
}

export const mayWrite = (rules: BotRules, toAgentId: number): boolean =>
  rules.talksTo === 'all' || rules.talksTo.includes(toAgentId);

const ONE_CHARS = 700;
const ALL_CHARS = 4_000;
/** More than this many messages back is no longer "recent". */
const RECENT = 8;

/** The newest part of a conversation as plain lines, for another bot. */
export function extract(
  messages: MessageRow[],
  botName: string,
  { count = RECENT, one = ONE_CHARS, all = ALL_CHARS } = {},
): string {
  const clip = (text: string) => (text.length > one ? `${text.slice(0, one)}…` : text);
  const lines = messages
    .filter((m) => !m.held)
    .slice(-count)
    .flatMap((m) => [
      `${m.from_name ?? 'Owner'}: ${clip(m.body)}`,
      ...(m.answer ? [`${botName}: ${clip(m.answer)}`] : []),
    ]);
  const kept: string[] = [];
  let size = 0;
  for (const line of lines.reverse()) {
    if (kept.length && (size += line.length) > all) break;
    kept.unshift(line);
  }
  return kept.join('\n\n');
}
