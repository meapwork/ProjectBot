export const TOOL_SERVERS_SCHEMA = `
CREATE TABLE tool_servers (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id   INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  -- One of the two. A command is a JSON array and never goes through a shell.
  command_json TEXT,
  url          TEXT,
  -- Ids of vault_keys. Their values are never here.
  keys_json    TEXT NOT NULL,
  used_by_json TEXT NOT NULL,
  tools_json   TEXT NOT NULL,
  -- One more each time what it runs changes.
  version      INTEGER NOT NULL DEFAULT 1,
  created_at   TEXT NOT NULL,
  UNIQUE (project_id, name)
);
`;

/** The chosen server and its copies share a number. If its project goes away,
 * a surviving copy takes over. Adding the project and copying the sealed sign-in
 * are one SQLite statement, including for batch imports. */
export const TOOL_SCOPE_SCHEMA = `
ALTER TABLE tool_servers ADD COLUMN all_projects INTEGER;
CREATE INDEX tool_server_scope ON tool_servers(all_projects) WHERE all_projects IS NOT NULL;
CREATE VIEW tool_server_sources AS
  SELECT all_projects, COALESCE(MIN(id) FILTER (WHERE id = all_projects), MIN(id)) AS source_id
  FROM tool_servers WHERE all_projects IS NOT NULL AND keys_json = '[]' GROUP BY all_projects;
CREATE TRIGGER inherit_project_apps AFTER INSERT ON projects BEGIN
  INSERT INTO tool_servers (project_id, name, command_json, url, keys_json, used_by_json,
                            tools_json, created_at, all_projects)
    SELECT NEW.id, s.name, s.command_json, s.url, '[]', '"all"', s.tools_json, NEW.created_at, s.all_projects
    FROM tool_server_sources a JOIN tool_servers s ON s.id = a.source_id;
  INSERT INTO tool_sign_ins (server_id, sealed, ended, lacks, serial)
    SELECT s.id, i.sealed, i.ended, i.lacks, i.serial
    FROM tool_servers s JOIN tool_server_sources a ON a.all_projects = s.all_projects
      JOIN tool_sign_ins i ON i.server_id = a.source_id WHERE s.project_id = NEW.id;
END;
`;

export const TOOL_SUGGESTIONS_SCHEMA = `
CREATE TABLE tool_suggestions (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id   INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  agent_id     INTEGER NOT NULL REFERENCES team_agents(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  command_json TEXT,
  url          TEXT,
  why          TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  UNIQUE (project_id, name)
);
`;

export const TOOL_SIGN_INS_SCHEMA = `
CREATE TABLE tool_sign_ins (
  server_id INTEGER PRIMARY KEY REFERENCES tool_servers(id) ON DELETE CASCADE,
  -- Where to renew it, as which client, and the tokens. Locked with the key of the vault.
  sealed    BLOB NOT NULL,
  -- 1 once the service no longer renews it.
  ended     INTEGER NOT NULL DEFAULT 0,
  -- Rights a tool lacked. The next sign-in asks for them too.
  lacks     TEXT,
  -- One more with each sign-in, so that a late renewal does not undo a newer one.
  serial    INTEGER NOT NULL
);
`;
