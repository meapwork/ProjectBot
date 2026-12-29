/** A waiting message the owner wants done before the others. */
export const FIRST_SCHEMA =
  'ALTER TABLE team_messages ADD COLUMN first INTEGER NOT NULL DEFAULT 0;';
