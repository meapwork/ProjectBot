export const SKILLS_SCHEMA = `
CREATE TABLE team_skills (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id   INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name         TEXT NOT NULL COLLATE NOCASE,
  used_when    TEXT NOT NULL,
  steps        TEXT NOT NULL,
  -- "all", or the ids of bots.
  used_by_json TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  UNIQUE (project_id, name)
);
`;

/** What a bot wrote for the owner to look at. A row without a name: the owner asked for one. */
export const SKILL_DRAFTS_SCHEMA = `
CREATE TABLE team_skill_drafts (
  thread_id INTEGER PRIMARY KEY REFERENCES team_threads(id) ON DELETE CASCADE,
  name      TEXT,
  used_when TEXT,
  steps     TEXT
);
`;
