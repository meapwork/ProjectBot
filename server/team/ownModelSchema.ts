/** A model for one thread, or for one routine and with it the thread its runs are in. NULL: as its bot. */
export const OWN_MODEL_SCHEMA = `
  ALTER TABLE team_threads ADD COLUMN own_target_json TEXT;
  ALTER TABLE routines ADD COLUMN target_json TEXT;
`;
