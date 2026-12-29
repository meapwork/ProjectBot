export const LENDING_SCHEMA = `
  -- Sign-ins taken to or from another computer. What is in them is only in the browser.
  CREATE TABLE lent_sign_ins (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    direction  TEXT NOT NULL CHECK (direction IN ('sent', 'received')),
    site       TEXT NOT NULL,
    other      TEXT NOT NULL,
    at         TEXT NOT NULL,
    until      TEXT NOT NULL
  );
`;
