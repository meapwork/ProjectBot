/** Without these, each look at the bots read every message there is, texts included. A partial index on the open
 *  states was there before, but SQLite uses one only for a query that repeats its condition word for word. */
export const SPEED_SCHEMA = `
  DROP INDEX IF EXISTS team_messages_open;
  CREATE INDEX team_messages_status ON team_messages(status, to_thread);
  CREATE INDEX team_messages_held ON team_messages(from_thread) WHERE held = 1;
  CREATE INDEX team_messages_awaited ON team_messages(from_thread)
    WHERE kind = 'request' AND answered_at IS NULL AND from_thread IS NOT NULL;
  -- The newest of a thread: TeamStore.latest() has to say it in the same words.
  CREATE INDEX team_messages_latest ON team_messages(to_thread, COALESCE(ended_at, created_at));
  CREATE INDEX team_messages_ended ON team_messages(to_thread, ended_at);
  -- All that is asked about the work in a channel, so that no text is read for it.
  CREATE INDEX team_messages_work ON team_messages(to_thread, root_id, status, ended_at, quiet);
`;
