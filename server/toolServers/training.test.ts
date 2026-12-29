import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CliAccount, ProviderAccounts } from '../../shared/accounts.js';
import { isGoogle } from '../../shared/aiTraining.js';
import { issueBoardGrant } from '../boardMcp.js';
import { type Db, openDb } from '../db.js';
import type { TeamService } from '../team/service.js';
import { registerToolProxy } from './proxy.js';
import type { ToolServers } from './service.js';
import type { SignInStore } from './signIns.js';
import { carriesData, TrainingChecks } from './training.js';

let dir = '';
let db: Db;
let list: ProviderAccounts[] = [];
let checks: TrainingChecks;
const login = (id: number | null, email: string | null, status = 'ready') =>
  ({ id, email, status, label: `login ${id}` }) as CliAccount;
const claude = (...accounts: CliAccount[]) =>
  [{ providerId: 'claude', name: 'Claude Code', accounts }] as ProviderAccounts[];
const own = { providerId: 'claude', accountId: null };
const second = { providerId: 'claude', accountId: 2 };

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'pb-training-'));
  db = openDb(path.join(dir, 'app.db'));
  list = claude(login(null, 'one@example.com'), login(2, 'two@example.com'));
  checks = new TrainingChecks(db, async () => list);
});
afterEach(() => {
  vi.unstubAllGlobals();
  db.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

describe('AI training', () => {
  it('allows nothing until each login that may be used is ticked', async () => {
    expect(await checks.allow([own])).toBe(false);
    await checks.set(own, true);
    expect(await checks.allow([own])).toBe(true);
    expect(await checks.allow([own, second])).toBe(false);
    expect(await checks.allowAny()).toBe(false);
    await checks.set(second, true);
    expect(await checks.allow([own, second])).toBe(true);
    expect(await checks.allowAny()).toBe(true);
    await checks.set(own, false);
    expect(await checks.allow([own])).toBe(false);
  });

  it('asks for Fast control too while it is on, and again for another key', async () => {
    let fast: { name: string; key: string } | null = { name: 'Gemini', key: 'gemini …abcd' };
    const with_ = new TrainingChecks(
      db,
      async () => list,
      () => fast,
    );
    await with_.set(own, true);
    expect(await with_.allow([own])).toBe(false);
    await with_.set({ providerId: 'fast-control', accountId: null }, true);
    expect(await with_.allow([own])).toBe(true);
    fast = { name: 'Gemini', key: 'gemini …wxyz' };
    expect(await with_.allow([own])).toBe(false);
    fast = null;
    expect(await with_.allow([own])).toBe(true);
  });

  it('allows nothing when the login is not known', async () => {
    expect(await checks.allow([])).toBe(false);
    await expect(checks.set({ providerId: 'claude', accountId: 9 }, true)).rejects.toThrow();
  });

  it('asks again when somebody else signs in there', async () => {
    await checks.set(own, true);
    list = claude(login(null, 'new@example.com'));
    const later = new TrainingChecks(db, async () => list);
    expect(await later.allow([own])).toBe(false);
    expect((await later.list())[0]!.off).toBe(false);
  });

  it('keeps a call to Google back until the login is ticked, and no other call', async () => {
    db.prepare("INSERT INTO projects (id, name, path, created_at) VALUES (1, 'shop', ?, '')").run(
      dir,
    );
    db.prepare(
      `INSERT INTO agent_sessions (id, project_id, name, provider_id, command_json, cwd, created_at, started_at, log_path)
       VALUES (9, 1, 's', 'claude', '{}', '', '', '', 'log')`,
    ).run();
    const token = issueBoardGrant(db, { kind: 'session', id: 9, logPath: 'log' });
    let url = 'https://gmailmcp.googleapis.com/mcp/v1';
    const web = vi.fn(async () => new Response('{"mail":1}'));
    vi.stubGlobal('fetch', web);
    const app = new Hono();
    registerToolProxy(
      app,
      db,
      {
        botOfSession: () => ({ id: 1, project_id: 1 }),
        loginsOf: () => [own],
      } as unknown as TeamService,
      { reach: () => url } as unknown as ToolServers,
      { state: () => 'ok', access: async () => 'secret' } as unknown as SignInStore,
      undefined,
      checks,
    );
    const ask = async (method: string) =>
      (
        await app.request('/tool-proxy/1', {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method }),
        })
      ).text();
    expect(await ask('tools/call')).toContain('AI training');
    expect(web).not.toHaveBeenCalled();
    expect(await ask('tools/list')).toContain('mail');
    await checks.set(own, true);
    expect(await ask('tools/call')).toContain('mail');
    await checks.set(own, false);
    url = 'https://mcp.notion.com/mcp';
    expect(await ask('tools/call')).toContain('mail');
  });

  it('knows which requests may carry what Google keeps', () => {
    expect(carriesData('{"id":1,"method":"tools/list"}')).toBe(false);
    expect(carriesData('{"id":1,"method":"tools/call"}')).toBe(true);
    expect(carriesData('{"id":1,"method":"resources/read"}')).toBe(true);
    expect(carriesData('[{"method":"ping"},{"method":"tools/call"}]')).toBe(true);
    expect(carriesData('nonsense')).toBe(true);
    expect(isGoogle('https://gmailmcp.googleapis.com/mcp/v1')).toBe(true);
    expect(isGoogle('https://googleapis.com.example.com/mcp')).toBe(false);
  });
});
