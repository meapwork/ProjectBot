import type { Db } from '../db.js';

/**
 * Before the sessions come back at the start of the app: a bot with nothing to do is put to sleep instead, as it
 * would be after an idle while (docs/TEAM.md, "Idle bots make room"). Otherwise every bot's CLI would start at once.
 * One in the middle of a message comes back, so that its message is told what became of it. A terminal is the
 * owner's, and may still be running. Returns how many rest.
 */
export function restIdleBots(db: Db, now = Date.now()): number {
  const idle = db
    .prepare(
      `SELECT t.id AS thread, s.id AS session FROM team_threads t JOIN agent_sessions s ON s.id = t.session_id
       WHERE s.status = 'running' AND s.desired_state = 'running'
         AND s.command_json LIKE '%"structured":true%' AND t.compacting_since IS NULL
         AND NOT EXISTS (SELECT 1 FROM team_messages m WHERE m.to_thread = t.id
                         AND m.status IN ('starting', 'running', 'unconfirmed'))`,
    )
    .all() as { thread: number; session: number }[];
  const thread = db.prepare('UPDATE team_threads SET asleep = ? WHERE id = ?');
  const session = db.prepare(
    `UPDATE agent_sessions SET status = 'killed', desired_state = 'stopped', pid = NULL, ended_at = ? WHERE id = ?`,
  );
  db.exec('BEGIN');
  for (const one of idle) {
    // Without this note it would look like the owner's Stop.
    thread.run(now, one.thread);
    session.run(new Date(now).toISOString(), one.session);
  }
  db.exec('COMMIT');
  return idle.length;
}
