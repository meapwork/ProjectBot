import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { CARD_LINK_OUTBOX } from '../../shared/cardLinking.js';
import type { Schedule } from '../../shared/routines.js';
import { MIGRATIONS, openDb, type Db } from '../db.js';
import { nextTime } from '../routines/schedule.js';
import { TEAM_MIGRATIONS } from '../team/schema.js';
import { ACCESS_SETTINGS, checkDb } from './copy.js';
import { load, PUT_BACK } from './settings.js';
import { takeOut } from './takeOut.js';
import { contents, DB, putFilesBack, readJson, writeWhole } from './files.js';

// Putting a backup back happens while the app starts, before the database is opened. So it also works
// when the database is what is broken, and nothing has it open.

interface Wanted {
  folder: string;
  id: string;
  /** Where the database of before goes. Written down first, so that a stop halfway loses nothing. */
  aside: string;
  /** It is in a backup of its own, so it need not stay. */
  saved: boolean;
}

/** What the folder of a database that was replaced is called. It stays only when it was damaged. */
export const ASIDE = 'before-';

const wantedFile = (dataDir: string) => path.join(dataDir, 'put-back.json');

export function wantBack(
  dataDir: string,
  { folder, id }: { folder: string; id: string },
  saved: boolean,
  now = new Date(),
): void {
  const aside = `${ASIDE}${now.toISOString().replace(/[:.]/g, '-')}`;
  writeWhole(wantedFile(dataDir), JSON.stringify({ folder, id, aside, saved } satisfies Wanted));
}

/** Does what was asked for before the app stopped. Returns why it could not, and then all is as it was. */
export async function putBack(dataDir: string): Promise<string | null> {
  const wanted = readJson<Wanted>(wantedFile(dataDir));
  if (!wanted) {
    rmSync(wantedFile(dataDir), { force: true });
    return null;
  }
  const work = path.join(dataDir, 'put-back');
  const aside = path.join(dataDir, path.basename(wanted.aside));
  try {
    const list = contents(wanted.folder, wanted.id);
    if (!list) throw new Error('The backup is not there');
    rmSync(work, { recursive: true, force: true });
    mkdirSync(work, { recursive: true });
    const staged = path.join(work, DB);
    copyFileSync(path.join(wanted.folder, wanted.id, DB), staged);
    await checkDb(staged);
    notNewer(staged);
    const db = openDb(work);
    try {
      // After a stop halfway, the database of before is aside already.
      const old = [path.join(dataDir, DB), path.join(aside, DB)].find((f) => existsSync(f));
      calm(db, new Date());
      if (old) keepAccess(db, old);
      // Deleted for good since, while this backup was out of reach.
      const waiting = load(dataDir).gone.filter((g) => g.place === wanted.folder);
      if (
        takeOut(
          db,
          waiting.map((g) => g.what),
        )
      )
        db.exec('VACUUM');
      db.exec('PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE');
    } finally {
      db.close();
    }
    putFilesBack(wanted.folder, path.join(dataDir, 'attachments'), list.files);
    // With its log: an old one beside another database would damage that.
    mkdirSync(aside, { recursive: true });
    for (const end of ['', '-wal', '-shm'])
      if (existsSync(path.join(dataDir, DB + end)))
        renameSync(path.join(dataDir, DB + end), path.join(aside, DB + end));
    renameSync(staged, path.join(dataDir, DB));
    rmSync(wantedFile(dataDir), { force: true });
    // It has what gives access, and words that may be deleted for good later.
    if (wanted.saved)
      try {
        rmSync(aside, { recursive: true, force: true, maxRetries: 5 });
      } catch (e) {
        // It is listed in Settings, for the owner to delete.
        console.error('[backup]', (e as Error).message);
      }
    return null;
  } catch (e) {
    // What was moved away comes back.
    if (!existsSync(path.join(dataDir, DB)))
      for (const end of ['', '-wal', '-shm'])
        if (existsSync(path.join(aside, DB + end)))
          renameSync(path.join(aside, DB + end), path.join(dataDir, DB + end));
    rmSync(wantedFile(dataDir), { force: true });
    return `The backup was not put back. ${(e as Error).message}`;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

function notNewer(file: string): void {
  const db = new DatabaseSync(file);
  try {
    const { user_version: ours } = db.prepare('PRAGMA user_version').get() as {
      user_version: number;
    };
    const { version } = db.prepare('SELECT version FROM projectbot_schema').get() as {
      version: number;
    };
    if (ours > MIGRATIONS.length || version > TEAM_MIGRATIONS.length)
      throw new Error('A newer ProjectBot made it. Update this one first.');
  } finally {
    db.close();
  }
}

/** Nothing in it goes on by itself: work that was under way then is over, and a time that passed is not made up for. */
export function calm(db: Db, now: Date): void {
  const at = now.toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    // One that still runs is ended by the supervisor, which finds it is not wanted.
    db.exec(`
      UPDATE agent_sessions SET desired_state = 'stopped';
      DELETE FROM agent_input_queue;
      DELETE FROM settings WHERE key = '${CARD_LINK_OUTBOX}';
      UPDATE team_threads SET session_id = NULL, briefed_session = NULL, compacting_since = NULL, handoff = NULL;
    `);
    const over = 'It was under way when the backup was made';
    db.prepare(
      `UPDATE agent_runs SET status = 'killed', error = ?, ended_at = ? WHERE status IN ('queued', 'running')`,
    ).run(over, at);
    db.prepare(
      `UPDATE specialist_runs SET status = 'failed', error = ?, ended_at = ? WHERE status IN ('queued', 'running')`,
    ).run(over, at);
    db.prepare(
      `UPDATE team_messages SET status = 'interrupted', reason = ?, ended_at = ? WHERE ended_at IS NULL`,
    ).run(over, at);
    db.prepare(
      `UPDATE routine_runs SET status = 'failed', note = ?, ended_at = ? WHERE ended_at IS NULL`,
    ).run(over, at);
    const routines = db
      .prepare('SELECT id, schedule_json FROM routines WHERE active = 1')
      .all() as { id: number; schedule_json: string }[];
    for (const r of routines) {
      const schedule = JSON.parse(r.schedule_json) as Schedule;
      const next = nextTime(schedule, now.getTime(), null);
      db.prepare('UPDATE routines SET next_at = ?, active = ? WHERE id = ?').run(
        next === null ? null : new Date(next).toISOString(),
        // Once, at a time that has passed: only the owner knows whether that happened.
        next === null && schedule.kind !== 'web' ? 0 : 1,
        r.id,
      );
    }
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(PUT_BACK, 'true');
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

interface Made {
  id: number;
  created_at: string;
}

/** Who may come in is as it was a moment ago, and not as it was then. When that cannot be read, nobody may. */
function keepAccess(db: Db, old: string): void {
  const rows = (file: DatabaseSync, sql: string) => file.prepare(sql).all() as never[];
  let from: DatabaseSync;
  let settings, apps, hooks, accounts, high, made;
  try {
    from = new DatabaseSync(old);
  } catch {
    return;
  }
  try {
    settings = rows(from, `SELECT key, value FROM settings WHERE ${ACCESS_SETTINGS}`);
    apps = rows(from, 'SELECT * FROM team_apps');
    hooks = rows(from, 'SELECT * FROM routine_hooks');
    accounts = rows(from, 'SELECT * FROM cli_accounts');
    const madeAt = (table: string) =>
      new Map(
        (rows(from, `SELECT id, created_at FROM ${table}`) as Made[]).map((r) => [
          r.id,
          r.created_at,
        ]),
      );
    made = {
      projects: madeAt('projects'),
      team_agents: madeAt('team_agents'),
      routines: madeAt('routines'),
    };
    high = rows(from, `SELECT key, value FROM settings WHERE key = 'card_id_high_water'`);
  } catch {
    return;
  } finally {
    from.close();
  }
  const put = (table: string, list: Record<string, never>[]) => {
    for (const row of list) {
      const names = Object.keys(row);
      const at = names.map(() => '?').join(',');
      db.prepare(`INSERT OR REPLACE INTO ${table} (${names.join(',')}) VALUES (${at})`).run(
        ...Object.values(row),
      );
    }
  };
  // The numbers of cards are not given out a second time: files on the disk go by them.
  put('settings', [...settings, ...high]);
  db.exec('PRAGMA foreign_keys = OFF; DELETE FROM cli_accounts');
  put('cli_accounts', accounts);
  db.exec('PRAGMA foreign_keys = ON');
  // Numbers may have been given out anew since, so what they name must have been made at the same moment.
  const same = (table: string, id: number, at: string | undefined) =>
    db.prepare(`SELECT 1 FROM ${table} WHERE id = ? AND created_at = ?`).get(id, at ?? '') !==
    undefined;
  for (const app of apps as { project_id: number; bots_json: string }[])
    if (same('projects', app.project_id, made.projects.get(app.project_id))) {
      const bots = (JSON.parse(app.bots_json) as number[]).filter((id) =>
        same('team_agents', id, made.team_agents.get(id)),
      );
      put('team_apps', [{ ...app, bots_json: JSON.stringify(bots) } as never]);
    }
  for (const hook of hooks as { routine_id: number }[])
    if (same('routines', hook.routine_id, made.routines.get(hook.routine_id)))
      put('routine_hooks', [hook as never]);
}
