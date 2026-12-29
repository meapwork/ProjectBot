-- Opening a computer from the site (docs/WEB-APP.md). Each computer gets a web address of its own, and says
-- whether it lets itself be opened. Nothing that passes between a browser and a computer is kept.

ALTER TABLE computers ADD COLUMN host TEXT;
ALTER TABLE computers ADD COLUMN open INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX computers_host ON computers (host);

-- The way from the account's page to a computer's own address: once, within a minute. Only a hash.
CREATE TABLE tickets (
  hash TEXT PRIMARY KEY,
  computer_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

-- A browser at a computer's own address. It lasts as long as the sign-in it came from. Only a hash.
CREATE TABLE opens (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  computer_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX opens_session ON opens (session_id);
CREATE INDEX opens_computer ON opens (computer_id);
