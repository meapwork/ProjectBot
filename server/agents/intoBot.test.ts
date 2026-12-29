import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { openDb } from '../db.js';
import { insertProject } from '../store.js';
import { AgentSupervisor } from './supervisor.js';

let dir: string;
let db: DatabaseSync;
let supervisor: AgentSupervisor;
let inside: { spawnSession: (row: { id: number }) => Promise<void>; live: Map<string, unknown> };

beforeEach(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'pb-into-bot-'));
  vi.stubEnv('CODEX_HOME', path.join(dir, 'codex'));
  db = openDb(path.join(dir, 'test.db'));
  supervisor = new AgentSupervisor(db, path.join(dir, 'logs'), { dataDir: dir });
  await supervisor.ready;
  inside = supervisor as unknown as typeof inside;
});
afterEach(async () => {
  await supervisor.shutdown();
  db.close();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

const START = '2026-10-18T10:00:00.000Z';
function terminal(providerId: string, resume: string[] | null): number {
  const project = insertProject(db, 'p', dir);
  return Number(
    db
      .prepare(
        `INSERT INTO agent_sessions
           (project_id, name, provider_id, command_json, resume_json, cwd, status, desired_state,
            supervise, created_at, started_at, log_path, terminal)
         VALUES (?, 'Helper', ?, ?, ?, ?, 'exited', 'stopped', 0, ?, ?, ?, 'pty')`,
      )
      .run(
        project,
        providerId,
        JSON.stringify({
          command: [providerId],
          env: providerId === 'codex' ? { CODEX_HOME: path.join(dir, 'codex') } : {},
        }),
        resume && JSON.stringify(resume),
        dir,
        START,
        START,
        path.join(dir, 'logs', `${providerId}.log`),
      ).lastInsertRowid,
  );
}
/** A conversation Codex saved, begun in this folder at that time. */
function saved(id: string, timestamp: string): void {
  const day = path.join(dir, 'codex', 'sessions', '2026', '10', '18');
  mkdirSync(day, { recursive: true });
  writeFileSync(
    path.join(day, `rollout-2026-10-18T10-00-00-${id}.jsonl`),
    `${JSON.stringify({ type: 'session_meta', payload: { id, cwd: dir, timestamp } })}\n`,
  );
}
const row = (id: number) =>
  db
    .prepare('SELECT command_json, resume_json, terminal FROM agent_sessions WHERE id = ?')
    .get(id) as { command_json: string; resume_json: string | null; terminal: string };
const bot = { id: 5, keys: '' };
const MINE = '019ef8dc-a4c1-7ae2-841a-e0f17c1e9b12';
const OTHER = '019ef8dc-a4c1-7ae2-841a-e0f17c1e9b13';

it('leaves a terminal as it was when it cannot start in the chat, and starts it again', async () => {
  const id = terminal('claude', ['claude', '--resume', 'abc']);
  const before = row(id);
  const starts: string[] = [];
  vi.spyOn(supervisor, 'stopSession').mockImplementation(async () => {
    inside.live.delete(`session:${id}`);
    return supervisor.getSession(id)!;
  });
  vi.spyOn(inside, 'spawnSession').mockImplementation(async () => {
    starts.push(row(id).terminal);
    if (starts.length === 1) throw new Error('no connection');
  });
  vi.spyOn(inside.live, 'has').mockImplementation(() => starts.length === 0 && !stopped());
  const stopped = () => vi.mocked(supervisor.stopSession).mock.calls.length > 0;
  await expect(supervisor.intoBot(id, 'read', bot, 'opus', null)).rejects.toThrow('no connection');
  expect(row(id)).toEqual(before);
  expect(supervisor.sessionTarget(id).model).toBeNull();
  expect(starts).toEqual(['pipe', 'pty']);
});

it('goes on with the Codex conversation of this terminal, not a later one in the folder', async () => {
  const id = terminal('codex', null);
  saved(MINE, '2026-10-18T10:00:04.000Z');
  saved(OTHER, '2026-10-18T11:30:00.000Z');
  vi.spyOn(inside, 'spawnSession').mockResolvedValue();
  // Nothing really starts here, so the restart is told that it did not.
  vi.spyOn(supervisor, 'startSession').mockResolvedValue({ status: 'running' } as never);
  await supervisor.intoBot(id, 'tool', bot, null, null);
  expect(JSON.parse(row(id).resume_json!)).toEqual(['codex', 'resume', MINE]);
  expect(row(id).terminal).toBe('pipe');
  expect(supervisor.isStructured(id)).toBe(true);
});

it('refuses when two Codex conversations could be the one, and changes nothing', async () => {
  const id = terminal('codex', null);
  saved(MINE, '2026-10-18T10:00:04.000Z');
  saved(OTHER, '2026-10-18T10:00:09.000Z');
  const before = row(id);
  await expect(supervisor.intoBot(id, 'tool', bot, null, null)).rejects.toThrow('exact');
  expect(row(id)).toEqual(before);
});

it.each(['claude', 'grok'])(
  'does not start a bot on %s afresh by itself when its conversation is gone',
  async (providerId) => {
    const id = terminal(providerId, [providerId, '--resume', MINE]);
    const { command_json } = row(id);
    db.prepare('UPDATE agent_sessions SET command_json = ? WHERE id = ?').run(
      JSON.stringify({ ...JSON.parse(command_json), structured: true }),
      id,
    );
    const { spawnSession } = supervisor as unknown as {
      spawnSession: (row: unknown, isRelaunch: boolean) => Promise<void>;
    };
    const all = db.prepare('SELECT * FROM agent_sessions WHERE id = ?').get(id);
    await expect(spawnSession.call(supervisor, all, true)).rejects.toThrow(MINE);
    expect(inside.live.size).toBe(0);
  },
);
