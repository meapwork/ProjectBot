// One entry covers both directions. Keep the original number on deliveries even after
// removal, so creating a similar link can never revive an old request or answer.
export const LINKS_SCHEMA = `
  CREATE TABLE team_project_links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_a INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    agent_a INTEGER REFERENCES team_agents(id) ON DELETE CASCADE,
    project_b INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    agent_b INTEGER REFERENCES team_agents(id) ON DELETE CASCADE,
    CHECK(project_a < project_b)
  );
  CREATE UNIQUE INDEX team_link_pair ON team_project_links
    (project_a, project_b, COALESCE(agent_a, 0), COALESCE(agent_b, 0));
  ALTER TABLE team_messages ADD COLUMN project_link INTEGER;
  CREATE INDEX team_link_messages ON team_messages(project_link) WHERE project_link IS NOT NULL;

  -- This also runs for a deleted bot or project. A request already received may finish
  -- there, but nobody keeps waiting for its answer on the other side.
  CREATE TRIGGER team_unlink AFTER DELETE ON team_project_links BEGIN
    UPDATE team_messages SET
      status = 'cancelled', reason = 'The link between projects was removed',
      ended_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
      WHERE project_link = OLD.id AND status = 'queued';
    UPDATE team_messages SET answered_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
      WHERE project_link = OLD.id AND kind = 'request' AND answered_at IS NULL;
    UPDATE team_threads SET briefed_session = NULL WHERE agent_id IN
      (SELECT id FROM team_agents WHERE project_id IN (OLD.project_a, OLD.project_b));
  END;
  -- A whole-project link survives deletion of an individual sender.
  CREATE TRIGGER team_link_sender_gone AFTER UPDATE OF from_thread ON team_messages
    WHEN NEW.from_thread IS NULL AND NEW.project_link IS NOT NULL AND NEW.status = 'queued' BEGIN
    UPDATE team_messages SET status = 'cancelled', reason = 'The sending bot is gone',
      ended_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = NEW.id;
  END;
`;
