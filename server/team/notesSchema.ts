export const NOTES_SCHEMA = `
  -- What a bot says its work left open. The number is what the owner and the bot call it.
  CREATE TABLE team_notes (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    thread_id  INTEGER NOT NULL REFERENCES team_threads(id) ON DELETE CASCADE,
    number     INTEGER NOT NULL,
    body       TEXT NOT NULL,
    open       INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    UNIQUE (thread_id, number)
  );
`;
