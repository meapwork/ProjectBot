/** What a bot changed in files while it worked on a message, as its tool reported it (server/team/changes.ts). */
export const CHANGES_SCHEMA = `
  CREATE TABLE team_changes (
    id         INTEGER PRIMARY KEY,
    message_id INTEGER NOT NULL REFERENCES team_messages(id) ON DELETE CASCADE,
    -- In the project: from its folder on, with "/". Elsewhere: the whole path.
    path       TEXT NOT NULL,
    kind       TEXT NOT NULL CHECK (kind IN ('add', 'change', 'delete')),
    added      INTEGER NOT NULL DEFAULT 0,
    removed    INTEGER NOT NULL DEFAULT 0,
    -- Hunks of a unified diff. NULL: "hidden" says why there is none.
    patch      TEXT,
    hidden     TEXT,
    UNIQUE (message_id, path)
  );
  -- It ran commands, which can change files without saying so.
  ALTER TABLE team_messages ADD COLUMN commands INTEGER NOT NULL DEFAULT 0;
`;
