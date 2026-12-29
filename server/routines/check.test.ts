import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { AgentSession } from '../../shared/types.js';
import { openDb } from '../db.js';
import { insertProject } from '../store.js';
import { migrateTeam } from '../team/schema.js';
import { type SessionPort, TeamService } from '../team/service.js';
import { listProjectScripts, runCheckScript, validateCheckScript } from './check.js';
import { RoutineService } from './service.js';

const temps: string[] = [];
const databases: ReturnType<typeof openDb>[] = [];

function makeTempDir(prefix = 'pb-check-'): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

afterEach(() => {
  for (const db of databases.splice(0)) db.close();
  for (const dir of temps.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('runCheckScript', () => {
  it('returns nothing when the script prints nothing or whitespace', async () => {
    const root = makeTempDir();
    writeFileSync(path.join(root, 'empty.mjs'), 'process.stdout.write("   \\n\\t  ");\n');
    expect(await runCheckScript(root, 'empty.mjs')).toEqual({ outcome: 'nothing' });
  });

  it('returns trimmed stdout when the script prints output', async () => {
    const root = makeTempDir();
    writeFileSync(path.join(root, 'found.mjs'), 'console.log("2 new issues");\n');
    expect(await runCheckScript(root, 'found.mjs')).toEqual({
      outcome: 'output',
      output: '2 new issues',
      truncated: false,
    });
  });

  it('returns failed with exit code and first stderr line on non-zero exit', async () => {
    const root = makeTempDir();
    writeFileSync(
      path.join(root, 'fail.mjs'),
      'console.error("\\nboom details\\nsecond line"); process.exit(3);\n',
    );
    expect(await runCheckScript(root, 'fail.mjs')).toEqual({
      outcome: 'failed',
      reason: 'Check script failed (exit 3): boom details',
    });
  });

  it('kills a script that exceeds timeoutMs', async () => {
    const root = makeTempDir();
    writeFileSync(path.join(root, 'slow.mjs'), 'setTimeout(() => console.log("late"), 10_000);\n');
    const result = await runCheckScript(root, 'slow.mjs', { timeoutMs: 300 });
    expect(result.outcome).toBe('failed');
    if (result.outcome === 'failed') expect(result.reason).toMatch(/timed out/i);
  });

  it('truncates stdout above maxBytes and kills output above killBytes', async () => {
    const root = makeTempDir();
    writeFileSync(path.join(root, 'some.mjs'), 'process.stdout.write("a".repeat(300));\n');
    const clipped = await runCheckScript(root, 'some.mjs', { maxBytes: 128, killBytes: 1024 });
    expect(clipped.outcome).toBe('output');
    if (clipped.outcome === 'output') {
      expect(clipped.truncated).toBe(true);
      expect(clipped.output.length).toBe(128);
    }

    writeFileSync(path.join(root, 'flood.mjs'), 'process.stdout.write("x".repeat(2048));\n');
    const killed = await runCheckScript(root, 'flood.mjs', { maxBytes: 128, killBytes: 512 });
    expect(killed.outcome).toBe('failed');
    if (killed.outcome === 'failed') expect(killed.reason).toMatch(/too much output/i);
  });
});

describe('validateCheckScript and listProjectScripts', () => {
  it('rejects traversal, absolute paths, .git, folders, missing files, and unsupported extensions', () => {
    const root = makeTempDir();
    mkdirSync(path.join(root, '.git'));
    mkdirSync(path.join(root, 'scripts'));
    writeFileSync(path.join(root, '.git', 'hook.mjs'), '');
    writeFileSync(path.join(root, 'scripts', 'ok.mjs'), '');
    writeFileSync(path.join(root, 'scripts', 'bad.bat'), '');
    writeFileSync(path.join(root, 'scripts', 'bad.cmd'), '');
    writeFileSync(path.join(root, 'scripts', 'note.txt'), '');

    expect(validateCheckScript(root, './scripts\\ok.mjs')).toBe('scripts/ok.mjs');
    expect(() => validateCheckScript(root, '../escape.mjs')).toThrow();
    expect(() => validateCheckScript(root, path.join(root, 'scripts', 'ok.mjs'))).toThrow();
    expect(() => validateCheckScript(root, '/etc/passwd')).toThrow();
    expect(() => validateCheckScript(root, '.git/hook.mjs')).toThrow();
    expect(() => validateCheckScript(root, 'scripts')).toThrow(/not a folder/i);
    expect(() => validateCheckScript(root, 'scripts/missing.mjs')).toThrow(/not found/i);
    expect(() => validateCheckScript(root, 'scripts/bad.bat')).toThrow(/Unsupported/i);
    expect(() => validateCheckScript(root, 'scripts/bad.cmd')).toThrow(/Unsupported/i);
    expect(() => validateCheckScript(root, 'scripts/note.txt')).toThrow(/Unsupported/i);
  });

  it('rejects a symlink pointing outside the project', () => {
    const root = makeTempDir();
    const outside = makeTempDir('pb-outside-');
    const outsideScript = path.join(outside, 'secret.mjs');
    writeFileSync(outsideScript, 'console.log("nope");\n');
    const linkPath = path.join(root, 'link.mjs');
    try {
      symlinkSync(outsideScript, linkPath, 'file');
    } catch {
      // Symlinks may require elevated rights on some Windows setups.
      return;
    }
    expect(() => validateCheckScript(root, 'link.mjs')).toThrow(/inside the project/i);
  });

  it('lists supported scripts sorted and skips node_modules and .git', async () => {
    const root = makeTempDir();
    mkdirSync(path.join(root, 'scripts'));
    mkdirSync(path.join(root, 'node_modules', 'pkg'), { recursive: true });
    mkdirSync(path.join(root, '.git'));
    writeFileSync(path.join(root, 'scripts', 'z.mjs'), '');
    writeFileSync(path.join(root, 'scripts', 'a.js'), '');
    writeFileSync(path.join(root, 'scripts', 'read.txt'), '');
    writeFileSync(path.join(root, 'node_modules', 'pkg', 'index.js'), '');
    writeFileSync(path.join(root, '.git', 'check.mjs'), '');

    const listed = await listProjectScripts(root, 'win32');
    expect(listed).toEqual(['scripts/a.js', 'scripts/z.mjs']);
  });
});

describe('RoutineService end-to-end with real Node check scripts', () => {
  it('skips the bot turn when silent and passes script output when non-empty', async () => {
    const root = makeTempDir();
    writeFileSync(path.join(root, 'quiet.mjs'), '');
    writeFileSync(path.join(root, 'loud.mjs'), 'console.log("Disk at 92%");\n');

    const db = openDb(':memory:');
    databases.push(db);
    migrateTeam(db);
    const projectId = insertProject(db, 'Box', root);
    const sessions = new Map<number, AgentSession>();
    const port: SessionPort = {
      get: (id) => sessions.get(id) ?? null,
      create: async () => {
        throw new Error('not used');
      },
      type: () => undefined,
      transcript: async () => [],
      resumeOn: async () => undefined,
      stop: async () => undefined,
      context: async () => null,
      logins: () => [null],
      usage: () => null,
      recentInput: () => false,
    };
    const team = new TeamService(db, port);
    const routines = new RoutineService(db, team);
    const atlas = team.createAgent(projectId, {
      name: 'Atlas',
      title: '',
      instructions: '',
      targets: [{ providerId: 'claude', model: null, reasoningEffort: null, accountId: null }],
      switchAtPercent: null,
      rules: null,
    });

    const quietRoutine = routines.create({
      agentId: atlas.id,
      roomId: null,
      title: 'Quiet check',
      task: 'Report alert',
      schedule: { kind: 'every', minutes: 60 },
      active: true,
      checkScript: 'quiet.mjs',
    });
    routines.runNow(quietRoutine.id);
    await routines.waitForChecks();
    const afterQuiet = routines.get(quietRoutine.id);
    expect(afterQuiet.threadId).toBeNull();
    expect(afterQuiet.runs[0]).toMatchObject({ status: 'quiet', note: 'Checked by script' });

    const loudRoutine = routines.create({
      agentId: atlas.id,
      roomId: null,
      title: 'Loud check',
      task: 'Report alert',
      schedule: { kind: 'every', minutes: 60 },
      active: true,
      checkScript: 'loud.mjs',
    });
    routines.runNow(loudRoutine.id);
    await routines.waitForChecks();
    const afterLoud = routines.get(loudRoutine.id);
    expect(afterLoud.threadId).not.toBeNull();
    expect(afterLoud.runs[0]).toMatchObject({ status: 'running' });
    const history = team.store.history(afterLoud.threadId!);
    expect(history).toHaveLength(1);
    expect(history[0]!.body).toContain('Disk at 92%');
    expect(history[0]!.body).toContain('--- Check script output (loud.mjs) ---');
  });
});
