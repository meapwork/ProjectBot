import { type BotRules, type CommandScope, DEFAULT_RULES } from '../../shared/team.js';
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
  if (agent.rules_json) return read(JSON.parse(agent.rules_json) as Saved);
  const rules = projectRules(db, agent.project_id);
  if (agent.browser_override != null) rules.signIns = agent.browser_override;
  return rules;
}

export const mayWrite = (rules: BotRules, toAgentId: number): boolean =>
  rules.talksTo === 'all' || rules.talksTo.includes(toAgentId);

// Separate from the bot's other rules so overriding its browser does not freeze the command default.
const commandKey = (project?: number, bot?: number) =>
  project
    ? bot
      ? `commands-project-${project}-bot-${bot}`
      : `commands-project-${project}`
    : 'commands-global';

export function commandRule(db: Db, project?: number, bot?: number) {
  const key = commandKey(project, bot);
  const value = getSetting<string>(db, key);
  return value === 'allow' || value === 'ask'
    ? value
    : project
      ? ('inherit' as const)
      : ('ask' as const);
}

export function setCommandRule(
  db: Db,
  value: 'allow' | 'ask' | 'inherit',
  project?: number,
  bot?: number,
) {
  const key = commandKey(project, bot);
  if (value === 'inherit') deleteSetting(db, key);
  else setSetting(db, key, value);
}

export function commandsAllowed(db: Db, project: number, bot: number) {
  const own = commandRule(db, project, bot);
  if (own !== 'inherit') return own === 'allow';
  const shared = commandRule(db, project);
  return (shared === 'inherit' ? commandRule(db) : shared) === 'allow';
}

/** A chat card must never change a broader default that would leave this bot asking. */
export function commandScopes(db: Db, project: number, bot: number): CommandScope[] {
  if (commandRule(db, project, bot) !== 'inherit') return ['bot'];
  return commandRule(db, project) === 'inherit' ? ['bot', 'project', 'global'] : ['bot', 'project'];
}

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
  const clip = (text: string) => (text.length > one ? `${text.slice(0, one)}â€¦` : text);
  const lines = messages
    .filter((m) => !m.held && (!m.project_link || m.sent_at))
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
