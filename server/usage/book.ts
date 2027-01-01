import type { UsageReport, UsedEntry } from '../../shared/usage.js';
import type { Db } from '../db.js';
import { type Counted, listedModel } from './tokens.js';

export interface UsedTurn {
  at: string;
  projectId: number;
  kind: 'bot' | 'subagent';
  who: string;
  agentId?: number;
  providerId: string;
  model: string | null;
  accountId: number | null;
  tokens: Counted | null;
}

export function noteTurn(db: Db, t: UsedTurn): void {
  db.prepare(
    `INSERT INTO used_turns
       (at, project_id, project, kind, who, agent_id, provider_id, model, account_id, input, cached, output)
     VALUES (?, ?, COALESCE((SELECT name FROM projects WHERE id = ?), ''), ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    t.at,
    t.projectId,
    t.projectId,
    t.kind,
    t.who,
    t.agentId ?? null,
    t.providerId,
    listedModel(t.model, t.tokens?.ran),
    t.accountId,
    t.tokens?.input ?? null,
    t.tokens?.cached ?? null,
    t.tokens?.output ?? null,
  );
}

const dayOf = (d: Date) =>
  [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');

/** The last `days` days, today included. */
export function usedIn(db: Db, days: number, now = new Date()): Omit<UsageReport, 'next'> {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days + 1);
  const since = db.prepare('SELECT MIN(at) AS at FROM used_turns').get() as { at: string | null };
  const entries = db
    .prepare(
      `SELECT date(u.at, 'localtime') AS day, u.project_id AS projectId,
              COALESCE(p.name, u.project) AS project, u.kind, COALESCE(a.name, u.who) AS who,
              u.agent_id AS agentId, u.provider_id AS providerId, u.model, COUNT(*) AS turns,
              SUM(u.input IS NULL) AS unknown, COALESCE(SUM(u.input), 0) AS input,
              COALESCE(SUM(u.cached), 0) AS cached, COALESCE(SUM(u.output), 0) AS output
       FROM used_turns u LEFT JOIN projects p ON p.id = u.project_id
         LEFT JOIN team_agents a ON a.id = u.agent_id
       WHERE u.at >= ? GROUP BY 1, 2, 3, 4, 5, 6, 7, 8 ORDER BY 1`,
    )
    .all(start.toISOString()) as unknown as UsedEntry[];
  return { from: dayOf(start), to: dayOf(now), since: since.at, entries };
}
