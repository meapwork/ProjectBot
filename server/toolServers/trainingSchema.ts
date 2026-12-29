/** The AI logins of which the owner said that they do not train. 0 is the computer's own login. */
export const TRAINING_SCHEMA = `
CREATE TABLE ai_training_off (
  provider_id TEXT NOT NULL,
  account_id INTEGER NOT NULL,
  identity_hash TEXT,
  said_at TEXT NOT NULL,
  PRIMARY KEY (provider_id, account_id)
);
`;
