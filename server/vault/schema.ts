export const VAULT_SCHEMA = `
CREATE TABLE vault_entries (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id   INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name         TEXT NOT NULL COLLATE NOCASE,
  origin       TEXT NOT NULL,
  username     TEXT NOT NULL,
  -- AES-256-GCM, with the key of server/vault/key.ts.
  secret       BLOB NOT NULL,
  used_by_json TEXT NOT NULL,
  ask          INTEGER NOT NULL,
  last_use_at  TEXT,
  last_use_by  TEXT,
  created_at   TEXT NOT NULL,
  UNIQUE (project_id, name)
);
`;

/** The key of an authenticator app, encrypted like the password. */
export const VAULT_CODES = 'ALTER TABLE vault_entries ADD COLUMN code_secret BLOB;';

export const VAULT_HINTS = `ALTER TABLE vault_entries ADD COLUMN hint TEXT NOT NULL DEFAULT '';
ALTER TABLE vault_keys ADD COLUMN hint TEXT NOT NULL DEFAULT '';`;

/** The key a bot asks the owner for in a thread. */
export const KEY_ASKS_SCHEMA = `
CREATE TABLE team_key_asks (
  thread_id INTEGER PRIMARY KEY REFERENCES team_threads(id) ON DELETE CASCADE,
  name      TEXT NOT NULL,
  variable  TEXT NOT NULL,
  why       TEXT NOT NULL
);
`;

export const VAULT_KEYS_SCHEMA = `
CREATE TABLE vault_keys (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id   INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  variable     TEXT NOT NULL,
  -- AES-256-GCM, with the key of server/vault/key.ts.
  secret       BLOB NOT NULL,
  -- One more each time the value changes.
  version      INTEGER NOT NULL DEFAULT 1,
  used_by_json TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  UNIQUE (project_id, variable)
);
`;
