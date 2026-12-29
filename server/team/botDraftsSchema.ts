/** A bot or self-change that a bot suggested for the owner to review in the ordinary form. */
export const BOT_DRAFTS_SCHEMA = `
CREATE TABLE team_bot_drafts (
  thread_id    INTEGER PRIMARY KEY REFERENCES team_threads(id) ON DELETE CASCADE,
  kind         TEXT NOT NULL CHECK (kind IN ('new', 'edit')),
  name         TEXT NOT NULL,
  title        TEXT NOT NULL DEFAULT '',
  instructions TEXT NOT NULL DEFAULT '',
  reads_only   INTEGER NOT NULL DEFAULT 0
);
`;
