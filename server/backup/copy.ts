import { Worker } from 'node:worker_threads';

/** What gives access to this app, or came from outside and waits. A backup is without it: putting an old one back
 *  must not let a device or program in again that was turned away since. */
export const ACCESS_SETTINGS = `(key IN ('lan_access', 'remote_access', 'telegram_bridge', 'telegram_waiting', 'site_link', 'site_open', 'realtime_control', 'provider_env', 'codex-rejected-refresh-fingerprints', 'remote-servers')
  OR key LIKE 'board-mcp%' OR key LIKE '%-accounts-%')`;

const STRIP = `
  PRAGMA secure_delete = ON;
  DELETE FROM settings WHERE ${ACCESS_SETTINGS};
  DELETE FROM team_apps;
  DELETE FROM routine_hooks;
  UPDATE routine_events SET body = NULL;
  DELETE FROM agent_input_queue;
`;

// Plain JavaScript in a string: a worker cannot load TypeScript in development.
const WORK = `
const { workerData: w, parentPort } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');
const sound = (db) => {
  const [row] = db.prepare('PRAGMA quick_check(1)').all();
  if (Object.values(row)[0] !== 'ok') throw new Error('DAMAGED');
};
let db = new DatabaseSync(w.from);
try {
  db.exec('PRAGMA busy_timeout = 10000');
  sound(db);
  if (w.to) {
    db.prepare('VACUUM INTO ?').run(w.to);
    db.close();
    db = new DatabaseSync(w.to);
    db.exec(w.strip);
    db.exec('VACUUM');
    sound(db);
  }
} finally {
  db.close();
}
parentPort.postMessage('done');
`;

export class DamagedError extends Error {}

const DAMAGE = /DAMAGED|malformed|not a database|disk image/i;
export const isDamage = (e: unknown): boolean =>
  e instanceof DamagedError || (e instanceof Error && DAMAGE.test(e.message));

function run(from: string, to: string | null): Promise<void> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(WORK, { eval: true, workerData: { from, to, strip: STRIP } });
    worker.once('message', () => resolve());
    worker.once('error', (e) =>
      reject(isDamage(e) ? new DamagedError('The database is damaged') : e),
    );
    worker.once('exit', (code) => reject(new Error(`The copy stopped (${code})`)));
  });
}

/** A checked copy of a database in use, without what gives access. Away from the main thread. */
export const copyDb = (from: string, to: string): Promise<void> => run(from, to);
/** Rejects with a DamagedError when a database cannot be trusted. */
export const checkDb = (file: string): Promise<void> => run(file, null);
