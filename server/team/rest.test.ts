import { expect, it } from 'vitest';
import { openDb } from '../db.js';
import { insertProject } from '../store.js';
import { restIdleBots } from './rest.js';

it('lets only the bots with nothing to do rest at the start of the app', () => {
  const db = openDb(':memory:');
  const project = insertProject(db, 'Shop', 'C:/shop');
  const at = '2026-12-29T00:00:00.000Z';
  const agent = Number(
    db
      .prepare(
        `INSERT INTO team_agents (project_id, name, targets_json, created_at) VALUES (?, 'Atlas', '[]', ?)`,
      )
      .run(project, at).lastInsertRowid,
  );
  const add = (title: string, structured = true, status = 'running', wanted = 'running') => {
    const session = Number(
      db
        .prepare(
          `INSERT INTO agent_sessions
             (project_id, name, command_json, cwd, status, desired_state, pid, created_at, started_at, log_path)
           VALUES (?, ?, ?, '', ?, ?, 1, ?, ?, '')`,
        )
        .run(
          project,
          title,
          JSON.stringify({ command: ['claude'], structured }),
          status,
          wanted,
          at,
          at,
        ).lastInsertRowid,
    );
    const thread = Number(
      db
        .prepare(
          'INSERT INTO team_threads (agent_id, title, session_id, created_at, read_at) VALUES (?, ?, ?, ?, ?)',
        )
        .run(agent, title, session, at, at).lastInsertRowid,
    );
    return { title, session, thread };
  };
  const message = (to: number, status: string) =>
    db
      .prepare(
        `INSERT INTO team_messages (to_thread, kind, body, status, created_at) VALUES (?, 'request', 'Hi', ?, ?)`,
      )
      .run(to, status, at);
  const idle = add('idle');
  message(idle.thread, 'completed');
  const waiting = add('has a message that waits');
  message(waiting.thread, 'queued');
  const works = add('works');
  message(works.thread, 'running');
  const unsure = add('unsure');
  message(unsure.thread, 'unconfirmed');
  const terminal = add('terminal', false);
  const stopped = add('stopped by the owner', true, 'killed', 'stopped');

  expect(restIdleBots(db, 1_000)).toBe(2);
  const of = ({ thread, session }: { thread: number; session: number }) => {
    const t = db.prepare('SELECT asleep FROM team_threads WHERE id = ?').get(thread)!;
    const s = db
      .prepare('SELECT status, desired_state FROM agent_sessions WHERE id = ?')
      .get(session)!;
    return [t.asleep, s.status, s.desired_state];
  };
  // A message that waits wakes it by itself.
  for (const one of [idle, waiting]) expect(of(one)).toEqual([1_000, 'killed', 'stopped']);
  for (const one of [works, unsure, terminal]) expect(of(one)).toEqual([0, 'running', 'running']);
  expect(of(stopped)).toEqual([0, 'killed', 'stopped']);
  db.close();
});
