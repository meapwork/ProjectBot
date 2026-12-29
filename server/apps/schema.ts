export const APPS_SCHEMA = `
  -- Other programs that may write to bots. The key itself is not kept.
  CREATE TABLE team_apps (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name       TEXT NOT NULL,
    key_hash   TEXT NOT NULL UNIQUE,
    bots_json  TEXT NOT NULL,
    created_at TEXT NOT NULL,
    used_at    TEXT
  );
  -- Which of them sent a message, and what it can read as the answer: it has no thread to get one in.
  ALTER TABLE team_messages ADD COLUMN app_id INTEGER;
  ALTER TABLE team_messages ADD COLUMN reply TEXT;
  CREATE INDEX team_messages_app ON team_messages(app_id, id) WHERE app_id IS NOT NULL;
`;
