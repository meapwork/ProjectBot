import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setPermissions } from '../agents/permissions.js';
import * as providers from '../agents/providers.js';
import { readSessionTranscript } from '../agents/sessionTranscript.js';
import { AgentSupervisor } from '../agents/supervisor.js';
import { openDb } from '../db.js';
import { insertProject } from '../store.js';
import { AccountService } from './service.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'pb-account-session-'));
  vi.stubEnv('ANTHROPIC_API_KEY', 'not-a-real-key');
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

it('runs and resumes a session on its own login, and reads its conversation there', async () => {
  const db = openDb(':memory:');
  const health = vi.spyOn(providers, 'providerBroken').mockResolvedValue(null);
  const accounts = new AccountService(db, dir);
  const supervisor = new AgentSupervisor(db, path.join(dir, 'logs'), { dataDir: dir });
  supervisor.useAccounts(accounts);
  // The level that adds no flag: Node, standing in for the CLI, would refuse one.
  setPermissions(db, { global: 'cli', providers: { claude: 'cli' } });
  try {
    await supervisor.ready;
    const account = accounts.add('claude', 'Work');
    const { home } = accounts.homeOf(account.id!);
    const chat = '019ef8dc-a4c1-7ae2-841a-e0f17c1e9b12';
    mkdirSync(path.join(home, 'projects', 'p'), { recursive: true });
    writeFileSync(
      path.join(home, 'projects', 'p', `${chat}.jsonl`),
      `${JSON.stringify({ type: 'user', uuid: 'u1', message: { role: 'user', content: 'Hello there' } })}\n`,
    );
    const script = path.join(dir, 'fake.cjs');
    writeFileSync(
      script,
      `console.log('home=' + process.env.CLAUDE_CONFIG_DIR + ' key=' + (process.env.ANTHROPIC_API_KEY || 'none'));
       setInterval(() => {}, 1000);`,
    );
    const now = new Date().toISOString();
    const id = Number(
      db
        .prepare(
          `INSERT INTO agent_sessions
             (project_id, name, provider_id, command_json, resume_json, cwd, status, desired_state,
              supervise, terminal, created_at, started_at, log_path)
           VALUES (?, 'Work', 'claude', ?, ?, ?, 'dead', 'stopped', 1, 'pipe', ?, ?, ?)`,
        )
        .run(
          insertProject(db, 'Shop', dir),
          JSON.stringify({
            command: [process.execPath, script],
            env: { CLAUDE_CONFIG_DIR: home },
            accountId: account.id,
          }),
          JSON.stringify([process.execPath, script, '--resume', chat]),
          dir,
          now,
          now,
          path.join(dir, 'session.log'),
        ).lastInsertRowid,
    );
    await expect(supervisor.startSession(id)).rejects.toThrow('not signed in');

    db.prepare("UPDATE cli_accounts SET status = 'ready' WHERE id = ?").run(account.id);
    await supervisor.startSession(id);
    await vi.waitFor(
      () => expect(supervisor.readSessionOutput(id, 0)?.data).toContain(`home=${home} key=none`),
      { timeout: 5000 },
    );
    const page = await readSessionTranscript(supervisor, id, undefined);
    expect(page.items[0]).toMatchObject({ kind: 'user', text: 'Hello there' });
    // Its folder cannot be removed on Windows while it still runs there.
    await supervisor.stopSession(id);
    await vi.waitFor(() => expect(supervisor.getSession(id)?.status).not.toBe('running'), {
      timeout: 5000,
    });
  } finally {
    await supervisor.shutdown();
    health.mockRestore();
    db.close();
  }
});

it('takes logins in turn only when the owner allowed it, and only signed-in ones', () => {
  const db = openDb(':memory:');
  const accounts = new AccountService(db, dir);
  const a = accounts.add('claude', 'A').id!;
  const b = accounts.add('claude', 'B').id!;
  db.prepare("UPDATE cli_accounts SET status = 'ready' WHERE id = ?").run(b);
  expect(accounts.inTurn('claude')).toEqual([null]);
  accounts.setPool('claude', true);
  expect(accounts.inTurn('claude')).toEqual([null, b]);
  expect(accounts.inTurn('claude')).not.toContain(a);
  expect(accounts.inTurn('grok')).toEqual([null]);
  const agy = accounts.add('antigravity', 'Alt').id!;
  db.prepare("UPDATE cli_accounts SET status = 'ready' WHERE id = ?").run(agy);
  expect(accounts.inTurn('antigravity')).toEqual([null]);
  accounts.setPool('antigravity', true);
  expect(accounts.inTurn('antigravity')).toEqual([null, agy]);
  db.close();
});

it('keeps non-structured Antigravity terminals on the computer login even when pooled', async () => {
  const db = openDb(':memory:');
  const health = vi.spyOn(providers, 'providerBroken').mockResolvedValue(null);
  const accounts = new AccountService(db, dir);
  const supervisor = new AgentSupervisor(db, path.join(dir, 'logs'), { dataDir: dir });
  supervisor.useAccounts(accounts);
  try {
    await supervisor.ready;
    const projectId = insertProject(db, 'AgyProj', dir);
    const agy = accounts.add('antigravity', 'Alt').id!;
    db.prepare("UPDATE cli_accounts SET status = 'ready' WHERE id = ?").run(agy);
    accounts.setPool('antigravity', true);
    accounts.setPoolMember('antigravity', null, false);
    expect(accounts.inTurn('antigravity')).toEqual([agy]);

    const fakeAgy = path.join(dir, 'fake-agy.cjs');
    writeFileSync(fakeAgy, 'setInterval(() => {}, 1000);');
    const build = vi
      .spyOn(providers, 'buildInteractiveArgv')
      .mockReturnValue([process.execPath, fakeAgy]);
    try {
      const session = await supervisor.createSession(projectId, {
        providerId: 'antigravity',
        name: 'Agy terminal',
        terminal: 'pipe',
      });
      const stored = db
        .prepare('SELECT command_json FROM agent_sessions WHERE id = ?')
        .get(session.id) as { command_json: string };
      expect(JSON.parse(stored.command_json).accountId).toBeUndefined();
      await expect(
        supervisor.createSession(projectId, {
          providerId: 'antigravity',
          name: 'Explicit added',
          terminal: 'pipe',
          accountId: agy,
        }),
      ).rejects.toThrow("Antigravity's own terminal only runs on this computer's login");
    } finally {
      build.mockRestore();
    }
  } finally {
    await supervisor.shutdown();
    health.mockRestore();
    db.close();
  }
});
