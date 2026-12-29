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
