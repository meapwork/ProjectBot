import { byName, sameName } from '../../shared/names.js';
import type { BotRules, BrowserProfile } from '../../shared/team.js';
import type { Db } from '../db.js';
import { projectRules, rulesOf } from '../team/rules.js';
import type { AgentRow } from '../team/store.js';
import { botHome, profileHome, projectHome, temporaryHome } from './service.js';

// Which browser a bot uses: that of its project, one for itself, or a named one for the bots chosen for it.

const MOST = 20;
interface Row {
  id: number;
  name: string;
}

export function homeOf(rules: BotRules, agent: Pick<AgentRow, 'id' | 'project_id'>): string {
  if (rules.signIns === 'own') return botHome(agent.id);
  if (rules.signIns === 'temporary') return temporaryHome(agent.id);
  return sharedHome(agent.project_id, rules.signIns === 'project' ? null : rules.signIns);
}
export const sharedHome = (projectId: number, profile: number | null): string =>
  profile === null ? projectHome(projectId) : profileHome(profile);

export function profileRows(db: Db, projectId: number): Row[] {
  return byName(
    db
      .prepare('SELECT id, name FROM browser_profiles WHERE project_id = ?')
      .all(projectId) as unknown as Row[],
  );
}

/** All browsers that bots of the project can share, the project's own first. */
export function sharedBrowsers(db: Db, projectId: number, bots: AgentRow[]): BrowserProfile[] {
  const rules = bots.length
    ? bots.map((bot) => ({ name: bot.name, rules: rulesOf(db, bot) }))
    : // A new project on a server gets its sign-ins before its bots.
      [{ name: 'the bots to come', rules: projectRules(db, projectId) }];
  const usedBy = (signIns: BotRules['signIns']) =>
    rules
      .filter((b) => b.rules.signIns === signIns && b.rules.browser !== 'off')
      .map((b) => b.name);
  return [
    { id: null, name: '', usedBy: usedBy('project') },
    ...profileRows(db, projectId).map(({ id, name }) => ({ id, name, usedBy: usedBy(id) })),
  ];
}

/** The number of the new one, or why there is none. */
export function addProfile(db: Db, projectId: number, name: string): number | string {
  const rows = profileRows(db, projectId);
  if (rows.some((r) => sameName(r.name, name))) return `There is a profile “${name}” already`;
  if (rows.length >= MOST) return `A project can have ${MOST} browser profiles`;
  return Number(
    db
      .prepare('INSERT INTO browser_profiles (project_id, name, created_at) VALUES (?, ?, ?)')
      .run(projectId, name, new Date().toISOString()).lastInsertRowid,
  );
}

/** Whoever has it in its rules, also with the browser off: turning it on again would need it. */
export function heldBy(db: Db, projectId: number, profile: number, bots: AgentRow[]): string[] {
  return [
    ...(projectRules(db, projectId).signIns === profile ? ['the rules for every bot'] : []),
    ...bots
      .filter((b) =>
        b.rules_json ? rulesOf(db, b).signIns === profile : b.browser_override === profile,
      )
      .map((b) => b.name),
  ];
}
