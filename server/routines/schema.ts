export const ROUTINES_SCHEMA = `
CREATE TABLE routines (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id    INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  agent_id      INTEGER NOT NULL REFERENCES team_agents(id) ON DELETE CASCADE,
  thread_id     INTEGER REFERENCES team_threads(id) ON DELETE SET NULL,
  title         TEXT NOT NULL,
  task          TEXT NOT NULL,
  schedule_json TEXT NOT NULL,
  active        INTEGER NOT NULL,
  next_at       TEXT,
  made_by_bot   INTEGER NOT NULL DEFAULT 0,
  -- Runs in a row that the provider failed.
  failures      INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL
);
CREATE INDEX routines_due ON routines(next_at) WHERE active = 1;
CREATE TABLE routine_runs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  routine_id  INTEGER NOT NULL REFERENCES routines(id) ON DELETE CASCADE,
  message_id  INTEGER,
  by_hand     INTEGER NOT NULL DEFAULT 0,
  status      TEXT NOT NULL,
  note        TEXT,
  started_at  TEXT NOT NULL,
  ended_at    TEXT
);
CREATE INDEX routine_runs_of ON routine_runs(routine_id, id);
CREATE INDEX routine_runs_open ON routine_runs(status) WHERE status = 'running';
-- What a routine's bot said about its run: nothing new, or why it could not be done.
ALTER TABLE team_messages ADD COLUMN quiet INTEGER NOT NULL DEFAULT 0;
ALTER TABLE team_messages ADD COLUMN failure TEXT;
`;

/** A routine is for a bot or for a channel. SQLite cannot make a column optional in place, and a new
 *  table would take the past runs with the old one. */
export const ROUTINE_ROOMS_SCHEMA = `
ALTER TABLE routines ADD COLUMN bot_id INTEGER REFERENCES team_agents(id) ON DELETE CASCADE;
UPDATE routines SET bot_id = agent_id;
ALTER TABLE routines DROP COLUMN agent_id;
ALTER TABLE routines RENAME COLUMN bot_id TO agent_id;
ALTER TABLE routines ADD COLUMN room_id INTEGER REFERENCES team_rooms(id) ON DELETE CASCADE;
`;

export const ROUTINE_ENDS_SCHEMA = `
ALTER TABLE routines ADD COLUMN ends_at TEXT;
-- done: its bot said so. time: ends_at came.
ALTER TABLE routines ADD COLUMN ended TEXT;
`;

export const ROUTINE_LATE_SCHEMA = `
-- A run that came due while the app was off happens once when it is back. Older routines were made
-- without it, but a single run would be lost.
ALTER TABLE routines ADD COLUMN catch_up INTEGER NOT NULL DEFAULT 0;
UPDATE routines SET catch_up = 1 WHERE json_extract(schedule_json, '$.kind') = 'once';
-- When a run that came late was due.
ALTER TABLE routine_runs ADD COLUMN due_at TEXT;
`;

export const ROUTINE_HOOKS_SCHEMA = `
CREATE TABLE routine_hooks (
  routine_id INTEGER PRIMARY KEY REFERENCES routines(id) ON DELETE CASCADE,
  address    TEXT NOT NULL UNIQUE,
  -- AES-256-GCM, with the key of server/vault/key.ts.
  secret     BLOB NOT NULL
);
CREATE TABLE routine_events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  routine_id INTEGER NOT NULL REFERENCES routines(id) ON DELETE CASCADE,
  at         TEXT NOT NULL,
  kind       TEXT NOT NULL,
  -- A hash of the sender's id for it, so that a repeat starts nothing.
  delivery   TEXT,
  -- What was received, until its run starts.
  body       TEXT
);
CREATE INDEX routine_events_of ON routine_events(routine_id, id);
`;

export const ROUTINE_CHECK_SCHEMA = `
ALTER TABLE routines ADD COLUMN check_script TEXT;
`;
