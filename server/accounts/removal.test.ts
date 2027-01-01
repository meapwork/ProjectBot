import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { loginInUse, releaseLoginPins } from './removal.js';

let db: DatabaseSync;
beforeEach(() => {
  db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE agent_sessions(provider_id TEXT, status TEXT, command_json TEXT);
    CREATE TABLE specialist_runs(status TEXT, attempts TEXT);
    CREATE TABLE team_agents(id INTEGER PRIMARY KEY, targets_json TEXT);
    CREATE TABLE team_threads(own_target_json TEXT, target_json TEXT);
    CREATE TABLE routines(target_json TEXT);
    CREATE TABLE specialists(id INTEGER PRIMARY KEY, targets TEXT);
  `);
});
afterEach(() => db.close());

it('protects every overlapping subagent login, including the default, until its attempt ends', () => {
  const add = db.prepare('INSERT INTO specialist_runs VALUES (?, ?)');
  for (const accountId of ['5', '50', null]) {
    add.run(
      'running',
      JSON.stringify([
        { target: { providerId: 'codex', accountId: '9' }, outcome: 'failed' },
        { target: { providerId: 'codex', accountId }, outcome: 'running' },
      ]),
    );
  }
  expect(loginInUse(db, 5, 'codex')).toBe(true);
  expect(loginInUse(db, 50, 'codex')).toBe(true);
  expect(loginInUse(db, null, 'codex')).toBe(true);
  expect(loginInUse(db, 9, 'codex')).toBe(false);
  expect(loginInUse(db, null, 'claude')).toBe(false);
  db.exec("UPDATE specialist_runs SET status = 'completed' WHERE rowid = 1");
  expect(loginInUse(db, 5, 'codex')).toBe(false);
  expect(loginInUse(db, 50, 'codex')).toBe(true);
  db.exec(`INSERT INTO agent_sessions VALUES ('codex', 'running', '{"accountId":5}'),
    ('claude', 'running', '{}')`);
  expect(loginInUse(db, 5, 'codex')).toBe(true);
  expect(loginInUse(db, null, 'claude')).toBe(true);
  db.exec("UPDATE agent_sessions SET status = 'dead'");
  expect(loginInUse(db, 5, 'codex')).toBe(false);
  expect(loginInUse(db, null, 'claude')).toBe(false);
});

it('clears a removed pin in future choices without changing models, other logins or history', () => {
  const pin = { providerId: 'codex', accountId: 5, model: 'small' };
  const pool = { ...pin, accountId: null };
  const other = { ...pin, accountId: 15 };
  const own = { ...pin, accountId: 0 };
  const anotherTool = { ...pin, providerId: 'claude' };
  db.prepare('INSERT INTO team_agents VALUES (1, ?)').run(
    JSON.stringify([pin, own, other, anotherTool, pin]),
  );
  db.prepare('INSERT INTO specialists VALUES (1, ?)').run(
    JSON.stringify([
      { ...pin, accountId: '5' },
      { ...pin, accountId: '15' },
    ]),
  );
  db.prepare('INSERT INTO team_threads VALUES (?, ?)').run(
    JSON.stringify(pin),
    JSON.stringify(pin),
  );
  db.prepare('INSERT INTO routines VALUES (?)').run(JSON.stringify(pin));
  releaseLoginPins(db, 5, 'codex');
  const read = (sql: string) => JSON.parse(db.prepare(sql).get()!.v as string) as unknown;
  expect(read('SELECT targets_json AS v FROM team_agents')).toEqual([
    pool,
    own,
    other,
    anotherTool,
    pool,
  ]);
  expect(read('SELECT targets AS v FROM specialists')).toEqual([pool, { ...pin, accountId: '15' }]);
  expect(read('SELECT own_target_json AS v FROM team_threads')).toEqual(pool);
  expect(read('SELECT target_json AS v FROM team_threads')).toEqual(pin);
  expect(read('SELECT target_json AS v FROM routines')).toEqual(pool);
});
