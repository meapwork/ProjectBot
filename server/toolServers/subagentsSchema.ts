export const SUBAGENT_TOOLS_SCHEMA = `
  CREATE TABLE tool_server_subagents (
    server_id     INTEGER NOT NULL REFERENCES tool_servers(id) ON DELETE CASCADE,
    specialist_id INTEGER NOT NULL REFERENCES specialists(id) ON DELETE CASCADE,
    -- Names of the tools the owner ticked.
    tools_json    TEXT NOT NULL,
    PRIMARY KEY (server_id, specialist_id)
  );
  -- The bot whose servers a run may use. NULL: none, for example because its work began outside.
  ALTER TABLE specialist_runs ADD COLUMN tools_bot INTEGER;
`;
