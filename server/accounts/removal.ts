import type { Db } from '../db.js';

/** The terminal stores a number. A subagent stores the same ID as text. Binding a JS number
 * and casting it in SQLite would compare "5.0" with "5" and miss a running subagent. */
export function loginInUse(db: Db, id: number | null, provider: string): boolean {
  return !!db
    .prepare(
      `SELECT 1 FROM agent_sessions
       WHERE status = 'running' AND provider_id = ? AND json_extract(command_json, '$.accountId') IS ?
       UNION ALL SELECT 1 FROM specialist_runs, json_each(attempts)
       WHERE status = 'running' AND json_extract(value, '$.target.providerId') = ?
         AND CAST(json_extract(value, '$.target.accountId') AS TEXT) IS ?
         AND json_extract(value, '$.outcome') = 'running'
       LIMIT 1`,
    )
    .get(provider, id, provider, id === null ? null : String(id));
}

/** Only future choices change. The session and turn records still describe the login they used. */
export function releaseLoginPins(db: Db, id: number, provider: string): void {
  for (const [table, column] of [
    ['team_threads', 'own_target_json'],
    ['routines', 'target_json'],
  ] as const) {
    db.prepare(
      `UPDATE ${table} SET ${column} = json_set(${column}, '$.accountId', NULL)
       WHERE json_extract(${column}, '$.providerId') = ? AND json_extract(${column}, '$.accountId') = ?`,
    ).run(provider, id);
  }
  for (const [table, column, login] of [
    ['team_agents', 'targets_json', id],
    ['specialists', 'targets', String(id)],
  ] as const) {
    const pins = db
      .prepare(
        `SELECT t.id, j.key FROM ${table} t, json_each(t.${column}) j
         WHERE json_extract(j.value, '$.providerId') = ? AND json_extract(j.value, '$.accountId') = ?`,
      )
      .all(provider, login) as { id: number; key: number }[];
    const update = db.prepare(
      `UPDATE ${table} SET ${column} = json_set(${column}, ?, NULL) WHERE id = ?`,
    );
    for (const pin of pins) update.run(`$[${pin.key}].accountId`, pin.id);
  }
}
