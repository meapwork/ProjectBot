/** One row per turn of a bot and per attempt of a subagent. It outlives both, so names are kept. */
export const USED_SCHEMA = `
  CREATE TABLE used_turns (
    id          INTEGER PRIMARY KEY,
    at          TEXT NOT NULL,
    project_id  INTEGER REFERENCES projects(id) ON DELETE SET NULL,
    project     TEXT NOT NULL,
    kind        TEXT NOT NULL CHECK (kind IN ('bot', 'subagent')),
    who         TEXT NOT NULL,
    agent_id    INTEGER REFERENCES team_agents(id) ON DELETE SET NULL,
    provider_id TEXT NOT NULL,
    model       TEXT,
    -- NULL: the computer's own login.
    account_id  INTEGER,
    -- NULL: the tool gave no count.
    input       INTEGER,
    cached      INTEGER,
    output      INTEGER
  );
  CREATE INDEX used_turns_at ON used_turns(at);
`;
