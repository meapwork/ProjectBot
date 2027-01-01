// Tables for specialists. IF NOT EXISTS: tests run this on a database that may already have them.

export const SPECIALISTS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS specialists (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id      INTEGER REFERENCES projects(id) ON DELETE CASCADE,
    name            TEXT NOT NULL COLLATE NOCASE UNIQUE,
    purpose         TEXT NOT NULL DEFAULT '',
    instructions    TEXT NOT NULL DEFAULT '',
    access          TEXT NOT NULL CHECK (access IN ('read', 'edit')),
    timeout_minutes REAL NOT NULL,
    targets         TEXT NOT NULL,
    rotation        TEXT NOT NULL CHECK (rotation IN ('in-order', 'spread')),
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS specialist_runs (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    -- History (and the hourly limit) outlives the specialist.
    specialist_id INTEGER REFERENCES specialists(id) ON DELETE SET NULL,
    -- The definition as it was when the run was asked for.
    definition    TEXT NOT NULL,
    session_id    INTEGER,
    project_id    INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    task          TEXT NOT NULL,
    status        TEXT NOT NULL,
    attempts      TEXT NOT NULL DEFAULT '[]',
    answer        TEXT,
    files         TEXT NOT NULL DEFAULT '[]',
    error         TEXT,
    created_at    TEXT NOT NULL,
    started_at    TEXT,
    ended_at      TEXT
  );
  CREATE INDEX IF NOT EXISTS specialist_runs_session ON specialist_runs(session_id, created_at);
  CREATE INDEX IF NOT EXISTS specialist_runs_project ON specialist_runs(project_id, id);
`;

export const SPECIALISTS_SWITCH = 'ALTER TABLE specialists ADD COLUMN switch_at_percent INTEGER;';

/** The process of the attempt under way, to end it when the app comes back without it. */
export const SPECIALISTS_PID = `
  ALTER TABLE specialist_runs ADD COLUMN pid INTEGER;
  ALTER TABLE specialist_runs ADD COLUMN pid_at TEXT;
`;
