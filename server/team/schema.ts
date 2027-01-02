import { TRAINING_SCHEMA } from '../toolServers/trainingSchema.js';
import { FOLLOW_UPS_SCHEMA } from './followUps.js';
import {
  ACCOUNT_KEY_SCHEMA,
  ACCOUNT_SOURCE_SCHEMA,
  ACCOUNTS_SCHEMA,
  LINKED_ACCOUNTS_SCHEMA,
} from '../accounts/schema.js';
import { LENDING_SCHEMA } from '../browser/lendSchema.js';
import { APPS_SCHEMA } from '../apps/schema.js';
import { CHANGES_SCHEMA } from './changesSchema.js';
import { LOOK_BACK_SCHEMA, MEMORY_SCHEMA, PROJECT_MEMORY_SCHEMA } from './memorySchema.js';
import { OWN_MODEL_SCHEMA } from './ownModelSchema.js';
import { ORDER_SCHEMA, PLACE_SCHEMA } from './placeSchema.js';
import { STEPS_SCHEMA } from './steps.js';
import { BOT_DRAFTS_SCHEMA } from './botDraftsSchema.js';
import { SPEED_SCHEMA } from './speedSchema.js';
import { SKILL_DRAFTS_SCHEMA, SKILLS_SCHEMA } from './skillsSchema.js';
import { FIRST_SCHEMA } from './firstSchema.js';
import { LINKS_SCHEMA } from './linksSchema.js';
import { COPIES_SCHEMA } from './copiesSchema.js';
import { PICTURES_SCHEMA } from './picturesSchema.js';
import { SUBAGENT_TOOLS_SCHEMA } from '../toolServers/subagentsSchema.js';
import { NOTES_SCHEMA } from './notesSchema.js';
import { BROWSER_PROFILES_SCHEMA } from '../browser/profileSchema.js';
import {
  ROUTINE_CHECK_SCHEMA,
  ROUTINE_ENDS_SCHEMA,
  ROUTINE_HOOKS_SCHEMA,
  ROUTINE_LATE_SCHEMA,
  ROUTINE_ROOMS_SCHEMA,
  ROUTINES_SCHEMA,
} from '../routines/schema.js';
import {
  TOOL_SERVERS_SCHEMA,
  TOOL_SCOPE_SCHEMA,
  TOOL_SIGN_INS_SCHEMA,
  TOOL_SUGGESTIONS_SCHEMA,
} from '../toolServers/schema.js';
import {
  KEY_ASKS_SCHEMA,
  VAULT_CODES,
  VAULT_HINTS,
  VAULT_KEYS_SCHEMA,
  VAULT_SCHEMA,
} from '../vault/schema.js';
import { USED_SCHEMA } from '../usage/schema.js';
import { SPECIALISTS_PID, SPECIALISTS_SCHEMA, SPECIALISTS_SWITCH } from '../specialists/schema.js';
import type { DatabaseSync } from 'node:sqlite';

/**
 * ProjectBot's own tables, versioned apart from MIGRATIONS in db.ts. That list is ProjectManager's and
 * is counted by position: adding ours to it would make the next migration merged from there be skipped.
 * Append only; never edit one that has shipped.
 */
export const TEAM_MIGRATIONS: string[] = [
  `
  CREATE TABLE team_agents (
    id               INTEGER PRIMARY KEY,
    project_id       INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name             TEXT NOT NULL COLLATE NOCASE,
    title            TEXT NOT NULL DEFAULT '',
    instructions     TEXT NOT NULL DEFAULT '',
    -- ModelTarget[]: its own model, then its backups in order.
    targets_json     TEXT NOT NULL,
    switch_at_percent INTEGER,
    created_at       TEXT NOT NULL,
    UNIQUE (project_id, name)
  );

  CREATE TABLE team_threads (
    id             INTEGER PRIMARY KEY,
    agent_id       INTEGER NOT NULL REFERENCES team_agents(id) ON DELETE CASCADE,
    title          TEXT NOT NULL,
    is_main        INTEGER NOT NULL DEFAULT 0,
    archived_at    TEXT,
    session_id     INTEGER REFERENCES agent_sessions(id) ON DELETE SET NULL,
    -- The session that was told who it is. Another session in this thread is told again.
    briefed_session INTEGER,
    -- The ModelTarget that session runs on.
    target_json    TEXT,
    -- What the next session must read first, after a move to another model or a fresh start.
    handoff        TEXT,
    compacting_since TEXT,
    compact_fails  INTEGER NOT NULL DEFAULT 0,
    read_at        TEXT NOT NULL,
    created_at     TEXT NOT NULL
  );
  CREATE UNIQUE INDEX team_threads_main ON team_threads(agent_id) WHERE is_main = 1;
  CREATE UNIQUE INDEX team_threads_session ON team_threads(session_id) WHERE session_id IS NOT NULL;

  -- Every session a thread has had, so none of them counts as the owner's own.
  CREATE TABLE team_sessions (
    session_id INTEGER PRIMARY KEY REFERENCES agent_sessions(id) ON DELETE CASCADE,
    thread_id  INTEGER NOT NULL REFERENCES team_threads(id) ON DELETE CASCADE,
    started_at TEXT NOT NULL
  );

  CREATE TABLE team_messages (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    kind        TEXT NOT NULL CHECK (kind IN ('request', 'update', 'result')),
    -- NULL from_name: the owner. The name outlives the agent.
    from_thread INTEGER REFERENCES team_threads(id) ON DELETE SET NULL,
    from_name   TEXT,
    to_thread   INTEGER NOT NULL REFERENCES team_threads(id) ON DELETE CASCADE,
    body        TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'queued',
    reason      TEXT,
    answer      TEXT,
    reply_to    INTEGER,
    -- Requests sent together share a group: their answers wait for each other.
    group_id    INTEGER,
    -- The request this message serves: what the sender was working on when it asked, and for an
    -- answer, what the asker was working on.
    origin_id   INTEGER,
    -- Results typed in one prompt follow the first of them.
    lead_id     INTEGER,
    -- How many agent messages led to this one, back to something the owner did.
    hops        INTEGER NOT NULL DEFAULT 0,
    -- The asker has its answer already (reply_message), so the end of the turn sends none.
    answered_at TEXT,
    retry_at    TEXT,
    -- Models that failed this message: it runs at most once on each.
    tried_json  TEXT NOT NULL DEFAULT '[]',
    -- Work on it had begun when its model gave out.
    resumed     INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL,
    sent_at     TEXT,
    started_at  TEXT,
    ended_at    TEXT
  );
  CREATE INDEX team_messages_to ON team_messages(to_thread, id);
  CREATE INDEX team_messages_from ON team_messages(from_thread, id);
  CREATE INDEX team_messages_open ON team_messages(status)
    WHERE status IN ('queued', 'starting', 'running', 'waiting', 'unconfirmed');
  CREATE INDEX team_messages_origin ON team_messages(origin_id) WHERE origin_id IS NOT NULL;
  `,
  ACCOUNTS_SCHEMA,
  SPECIALISTS_SCHEMA,
  LINKED_ACCOUNTS_SCHEMA,
  `
  -- Rules for talking to other bots; NULL follows the project's.
  ALTER TABLE team_agents ADD COLUMN rules_json TEXT;
  -- Waits for the owner's OK.
  ALTER TABLE team_messages ADD COLUMN held INTEGER NOT NULL DEFAULT 0;
  -- What went along from the sender's conversation.
  ALTER TABLE team_messages ADD COLUMN context TEXT;
  `,
  ROUTINES_SCHEMA,
  'ALTER TABLE team_messages ADD COLUMN routine INTEGER NOT NULL DEFAULT 0;',
  VAULT_SCHEMA,
  `
  -- A deleted bot's number is never given to another one: rules and sign-ins name bots by it.
  CREATE TABLE team_agent_numbers (id INTEGER PRIMARY KEY AUTOINCREMENT);
  INSERT INTO team_agent_numbers (id) SELECT COALESCE(MAX(id), 0) FROM team_agents;
  `,
  SPECIALISTS_SWITCH,
  VAULT_KEYS_SCHEMA,
  VAULT_CODES,
  TOOL_SERVERS_SCHEMA,
  ROUTINE_HOOKS_SCHEMA,
  TOOL_SUGGESTIONS_SCHEMA,
  APPS_SCHEMA,
  LENDING_SCHEMA,
  // When its session was stopped to make room, not by the owner: the next message starts it again.
  'ALTER TABLE team_threads ADD COLUMN asleep INTEGER NOT NULL DEFAULT 0;',
  `
  -- A channel on screen (server/team/rooms.ts). Its members are the threads that name it.
  CREATE TABLE team_rooms (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name       TEXT NOT NULL COLLATE NOCASE,
    purpose    TEXT NOT NULL DEFAULT '',
    lead_agent INTEGER REFERENCES team_agents(id) ON DELETE SET NULL,
    read_at    TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (project_id, name)
  );
  ALTER TABLE team_threads ADD COLUMN room_id INTEGER REFERENCES team_rooms(id) ON DELETE CASCADE;
  -- Until when it has been told what the others said there.
  ALTER TABLE team_threads ADD COLUMN heard_at TEXT;
  CREATE UNIQUE INDEX team_threads_room ON team_threads(room_id, agent_id) WHERE room_id IS NOT NULL;
  -- In a room: the message of the owner that everything after it is for.
  ALTER TABLE team_messages ADD COLUMN root_id INTEGER;
  CREATE INDEX team_messages_root ON team_messages(root_id) WHERE root_id IS NOT NULL;
  `,
  `
  -- A deleted bot takes its threads and their messages with it. What was said in a room is kept here first.
  CREATE TABLE team_room_kept (
    room_id  INTEGER NOT NULL REFERENCES team_rooms(id) ON DELETE CASCADE,
    key      TEXT NOT NULL,
    post     TEXT NOT NULL,
    -- 0: it never went out, so the other bots do not hear of it.
    went_out INTEGER NOT NULL,
    PRIMARY KEY (room_id, key)
  );
  `,
  ROUTINE_ROOMS_SCHEMA,
  FOLLOW_UPS_SCHEMA,
  TOOL_SIGN_INS_SCHEMA,
  BROWSER_PROFILES_SCHEMA,
  NOTES_SCHEMA,
  SUBAGENT_TOOLS_SCHEMA,
  PICTURES_SCHEMA,
  COPIES_SCHEMA,
  ROUTINE_ENDS_SCHEMA,
  CHANGES_SCHEMA,
  ROUTINE_LATE_SCHEMA,
  USED_SCHEMA,
  FIRST_SCHEMA,
  SKILLS_SCHEMA,
  SKILL_DRAFTS_SCHEMA,
  SPEED_SCHEMA,
  MEMORY_SCHEMA,
  OWN_MODEL_SCHEMA,
  PLACE_SCHEMA,
  ROUTINE_CHECK_SCHEMA,
  BOT_DRAFTS_SCHEMA,
  'ALTER TABLE team_messages ADD COLUMN tool_labels TEXT;',
  'ALTER TABLE team_agents ADD COLUMN folder TEXT;',
  `ALTER TABLE routines ADD COLUMN steps_json TEXT;
   ALTER TABLE routine_runs ADD COLUMN remaining_json TEXT;`,
  `ALTER TABLE routines ADD COLUMN review_steps INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE routine_runs ADD COLUMN review_steps INTEGER NOT NULL DEFAULT 0;`,
  `ALTER TABLE routines ADD COLUMN continue_on TEXT;
  ALTER TABLE routine_runs ADD COLUMN continue_on TEXT;`,
  `ALTER TABLE routines ADD COLUMN fallback_task TEXT;
  ALTER TABLE routine_runs ADD COLUMN fallback_task TEXT;`,
  `ALTER TABLE routine_hooks ADD COLUMN internet INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE routine_hooks ADD COLUMN filters_json TEXT;`,
  PROJECT_MEMORY_SCHEMA,
  ACCOUNT_SOURCE_SCHEMA,
  ACCOUNT_KEY_SCHEMA,
  LOOK_BACK_SCHEMA,
  `ALTER TABLE routines ADD COLUMN step_agents_json TEXT;
  ALTER TABLE routine_runs ADD COLUMN remaining_agents_json TEXT;`,
  ORDER_SCHEMA,
  STEPS_SCHEMA,
  // The steps a run took, by their place (-1: the fallback), and of which plan: it can be changed meanwhile.
  `ALTER TABLE routine_runs ADD COLUMN path_json TEXT;
  ALTER TABLE routine_runs ADD COLUMN plan_hash TEXT;`,
  `ALTER TABLE routines ADD COLUMN fallback_agent INTEGER;
  ALTER TABLE routine_runs ADD COLUMN fallback_agent INTEGER;`,
  `ALTER TABLE routines ADD COLUMN join_step INTEGER;
  ALTER TABLE routine_runs ADD COLUMN join_step INTEGER;`,
  // The header a web server wants its key in. Empty: Authorization, as a bearer token.
  'ALTER TABLE tool_servers ADD COLUMN key_header TEXT;',
  // The message that took its place when the owner sent it again.
  'ALTER TABLE team_messages ADD COLUMN again_id INTEGER;',
  TRAINING_SCHEMA,
  VAULT_HINTS,
  `ALTER TABLE routines ADD COLUMN step_links_json TEXT;
  ALTER TABLE routine_runs ADD COLUMN step_links_json TEXT;
  ALTER TABLE routine_runs ADD COLUMN all_steps_json TEXT;
  ALTER TABLE routine_runs ADD COLUMN all_agents_json TEXT;`,
  KEY_ASKS_SCHEMA,
  SPECIALISTS_PID,
  'ALTER TABLE team_messages ADD COLUMN restarted INTEGER NOT NULL DEFAULT 0;',
  // Project numbers can be reused. A failed deletion must leave the owner's choices intact.
  `CREATE TRIGGER forget_project_commands AFTER DELETE ON projects BEGIN
    DELETE FROM settings WHERE key = 'commands-project-' || OLD.id
      OR key GLOB ('commands-project-' || OLD.id || '-bot-*');
  END;
  CREATE TRIGGER forget_bot_commands AFTER DELETE ON team_agents BEGIN
    DELETE FROM settings WHERE key = 'commands-project-' || OLD.project_id || '-bot-' || OLD.id;
  END;
  ALTER TABLE team_messages ADD COLUMN recovery_attempts INTEGER NOT NULL DEFAULT 0;
  UPDATE team_messages SET recovery_attempts = 2 WHERE tried_json LIKE '%"retry-once"%';`,
  // The receipt is saved with the message, even if the browser misses the response.
  `ALTER TABLE team_messages ADD COLUMN send_id TEXT;
  ALTER TABLE team_messages ADD COLUMN send_hash TEXT;
  CREATE UNIQUE INDEX team_messages_send ON team_messages(to_thread, send_id)
    WHERE send_id IS NOT NULL;`,
  `ALTER TABLE team_steps ADD COLUMN kind TEXT NOT NULL DEFAULT 'tool';`,
  'ALTER TABLE routine_runs ADD COLUMN parallel_json TEXT;',
  TOOL_SCOPE_SCHEMA,
  'ALTER TABLE team_messages ADD COLUMN replies_json TEXT;',
  `ALTER TABLE team_messages ADD COLUMN answer_id TEXT;
  ALTER TABLE team_messages ADD COLUMN quote_id INTEGER REFERENCES team_messages(id) ON DELETE SET NULL;
  ALTER TABLE team_messages ADD COLUMN quote_part TEXT;
  CREATE INDEX team_messages_quote ON team_messages(quote_id) WHERE quote_id IS NOT NULL;
  CREATE TABLE team_message_reactions (
    message_id INTEGER NOT NULL REFERENCES team_messages(id) ON DELETE CASCADE,
    part TEXT NOT NULL,
    reaction TEXT NOT NULL,
    PRIMARY KEY (message_id, part)
  );`,
  LINKS_SCHEMA,
  `ALTER TABLE team_agents ADD COLUMN avatar_index INTEGER;
  ALTER TABLE team_agents ADD COLUMN avatar_image TEXT;
  ALTER TABLE team_agents ADD COLUMN color TEXT;`,
  // Only for bots that inherit the project's rules. Preserve the shared type (word or profile id).
  `ALTER TABLE team_agents ADD COLUMN browser_override INTEGER
     CHECK (browser_override IN ('own', 'project', 'temporary') OR
            (typeof(browser_override) = 'integer' AND browser_override > 0));`,
  // Bots saved with the earlier presets move to the closest swatch of Grok's palette. Custom colours stay.
  `UPDATE team_agents SET color = CASE color
     WHEN '#d93829' THEN '#fb2b3e'
     WHEN '#e06614' THEN '#fd690f'
     WHEN '#c27803' THEN '#f59312'
     WHEN '#1e8e3e' THEN '#14c16f'
     WHEN '#0d9488' THEN '#13b7a2'
     WHEN '#0284c7' THEN '#1e86fc'
     WHEN '#2563eb' THEN '#1e86fc'
     WHEN '#4f46e5' THEN '#8f59f9'
     WHEN '#7c3aed' THEN '#8f59f9'
     WHEN '#c026d3' THEN '#f93498'
     WHEN '#db2777' THEN '#f93498'
     WHEN '#52525b' THEN '#959595'
     ELSE color END
   WHERE color IS NOT NULL;`,
];

/** Each definition opts in separately. Older installations keep every existing target and pin. */
const MODEL_MIGRATIONS = ['team_agents', 'specialists'] as const;

/** Additive and idempotent, independent of the numbered migrations for existing tables. */
const MESSAGE_PIN_MIGRATIONS = [
  `CREATE TABLE IF NOT EXISTS team_message_pins (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    thread_id INTEGER NOT NULL REFERENCES team_threads(id) ON DELETE CASCADE,
    message_id INTEGER NOT NULL REFERENCES team_messages(id) ON DELETE CASCADE,
    part TEXT NOT NULL CHECK (part IN ('body', 'answer')),
    UNIQUE (message_id, part)
  );
  CREATE INDEX IF NOT EXISTS team_message_pins_thread ON team_message_pins(thread_id);
  -- Run in new thread can move a queued message.
  CREATE TRIGGER IF NOT EXISTS move_message_pins AFTER UPDATE OF to_thread ON team_messages BEGIN
    UPDATE team_message_pins SET thread_id = NEW.to_thread WHERE message_id = NEW.id;
  END;`,
];

export function repairTeamSchema(db: DatabaseSync): void {
  const cols = db.prepare('PRAGMA table_info(cli_accounts)').all() as { name: string }[];
  if (!cols.length) return;
  if (!cols.some((c) => c.name === 'plan')) {
    db.exec('ALTER TABLE cli_accounts ADD COLUMN plan TEXT;');
  }
  if (!cols.some((c) => c.name === 'team')) {
    db.exec('ALTER TABLE cli_accounts ADD COLUMN team TEXT;');
  }
}

export function migrateTeam(db: DatabaseSync, migrations = TEAM_MIGRATIONS): void {
  db.exec('CREATE TABLE IF NOT EXISTS projectbot_schema (version INTEGER NOT NULL)');
  const row = db.prepare('SELECT version FROM projectbot_schema').get() as
    { version: number } | undefined;
  if (!row) db.exec('INSERT INTO projectbot_schema (version) VALUES (0)');
  for (let version = row?.version ?? 0; version < migrations.length; version++) {
    db.exec('BEGIN');
    try {
      db.exec(migrations[version]!);
      db.prepare('UPDATE projectbot_schema SET version = ?').run(version + 1);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  // A partial migration must leave the columns for the migration that adds them.
  if (migrations.includes(ACCOUNT_SOURCE_SCHEMA)) repairTeamSchema(db);
  if (migrations === TEAM_MIGRATIONS) {
    for (const sql of MESSAGE_PIN_MIGRATIONS) db.exec(sql);
  }
  if (migrations.includes(SPECIALISTS_SWITCH)) {
    for (const table of MODEL_MIGRATIONS) {
      const columns = db.prepare(`PRAGMA table_info(${table})`).all();
      if (!columns.some((c) => c.name === 'inherit_models'))
        db.exec(`ALTER TABLE ${table} ADD COLUMN inherit_models INTEGER NOT NULL DEFAULT 0`);
    }
  }
}
