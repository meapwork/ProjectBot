// AUTOINCREMENT so a removed account's id is never handed to a later login: sessions and folders
// refer to accounts by id.
export const ACCOUNTS_SCHEMA = `
CREATE TABLE cli_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider_id TEXT NOT NULL,
  label TEXT NOT NULL,
  identity_hash TEXT,
  email_hint TEXT,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'signing-in', 'ready', 'signed-out')),
  reason TEXT,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  checked_at TEXT
);
`;

/** Set for a login that stays in another program's folder: it is used there, never signed out or deleted. */
export const LINKED_ACCOUNTS_SCHEMA = 'ALTER TABLE cli_accounts ADD COLUMN linked_home TEXT;';

/** ProjectManager's id of a login whose copy a home was made from; its plan and team, as the CLI says. */
export const ACCOUNT_SOURCE_SCHEMA = `ALTER TABLE cli_accounts ADD COLUMN source TEXT;
ALTER TABLE cli_accounts ADD COLUMN plan TEXT;
ALTER TABLE cli_accounts ADD COLUMN team TEXT;`;

/** The sealed key of a login that is a key (openCodeKey.ts). */
export const ACCOUNT_KEY_SCHEMA = 'ALTER TABLE cli_accounts ADD COLUMN secret BLOB;';
