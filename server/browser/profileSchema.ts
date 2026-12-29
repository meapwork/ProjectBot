/** Never the number of a removed one again: its folder could still be there. */
export const BROWSER_PROFILES_SCHEMA = `
  CREATE TABLE browser_profiles (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name       TEXT NOT NULL COLLATE NOCASE,
    created_at TEXT NOT NULL,
    UNIQUE (project_id, name)
  );
  -- Which browser of the project a sign-in is in. Null: the one its bots share.
  ALTER TABLE lent_sign_ins ADD COLUMN profile_id INTEGER;
`;
