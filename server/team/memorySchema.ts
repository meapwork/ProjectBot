/** What bots keep in mind (memory.ts). A note goes with the message it was taken from. */
export const MEMORY_SCHEMA = `
  CREATE TABLE team_memories (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    agent_id   INTEGER NOT NULL REFERENCES team_agents(id) ON DELETE CASCADE,
    body       TEXT NOT NULL,
    message_id INTEGER REFERENCES team_messages(id) ON DELETE CASCADE,
    by_owner   INTEGER NOT NULL DEFAULT 0,
    changed_at TEXT NOT NULL
  );
  CREATE INDEX team_memories_agent ON team_memories(agent_id);
  CREATE INDEX team_memories_message ON team_memories(message_id) WHERE message_id IS NOT NULL;
  -- The notes this thread was last told of, as memorySign() names them.
  ALTER TABLE team_threads ADD COLUMN memory_told TEXT;
`;

/** What every bot in a project knows. Only the owner writes here. The message is where a bot first noted it. */
export const PROJECT_MEMORY_SCHEMA = `
  CREATE TABLE team_project_memories (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    body       TEXT NOT NULL,
    message_id INTEGER REFERENCES team_messages(id) ON DELETE SET NULL,
    changed_at TEXT NOT NULL
  );
  CREATE INDEX team_project_memories_project ON team_project_memories(project_id);
  CREATE INDEX team_project_memories_message ON team_project_memories(message_id) WHERE message_id IS NOT NULL;
`;

/** Bots that look for what they missed (lookBack.ts). */
export const LOOK_BACK_SCHEMA = `
  -- A bot the owner lets look back. read_to: the last message it read. tried_at: the last when it tried.
  CREATE TABLE team_look_back (
    agent_id INTEGER PRIMARY KEY REFERENCES team_agents(id) ON DELETE CASCADE,
    every    INTEGER NOT NULL,
    read_to  INTEGER NOT NULL,
    tried_at INTEGER NOT NULL
  );
  -- Under which message a note is shown, when that is not the one it came from.
  ALTER TABLE team_memories ADD COLUMN shown_on INTEGER REFERENCES team_messages(id) ON DELETE SET NULL;
  CREATE INDEX team_memories_shown ON team_memories(shown_on) WHERE shown_on IS NOT NULL;
`;
