import { Hono } from 'hono';
import { afterEach, describe, expect, it } from 'vitest';
import type { AgentSession } from '../../shared/types.js';
import { issueBoardGrant, OWN_TOOLS, registerBoardMcp } from '../boardMcp.js';
import { openDb } from '../db.js';
import { insertProject } from '../store.js';
import {
  BOT_DRAFT_TOOL,
  botDraftOf,
  callBotDraftTool,
  registerBotDraftRoutes,
} from './botDrafts.js';
import { briefing } from './prompts.js';
import { migrateTeam } from './schema.js';
import { type SessionPort, TeamError, TeamService } from './service.js';

const databases: ReturnType<typeof openDb>[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});

function world() {
  const db = openDb(':memory:');
  databases.push(db);
  migrateTeam(db);
  const projectId = insertProject(db, 'Shop', 'C:/shop');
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
  const atlas = team.createAgent(projectId, {
    name: 'Atlas',
    title: 'Planner',
    instructions: 'Plans work carefully.',
    targets: [{ providerId: 'claude', model: null, reasoningEffort: null, accountId: null }],
    switchAtPercent: null,
    rules: null,
  });
  const forge = team.createAgent(projectId, {
    name: 'Forge',
    title: 'Builder',
    instructions: 'Builds work.',
    targets: [{ providerId: 'claude', model: null, reasoningEffort: null, accountId: null }],
    switchAtPercent: null,
    rules: null,
  });
  const mainThread = atlas.threads[0]!.id;
  const session = (threadId: number, logPath = 'log-1') => {
    const id = Number(
      db
        .prepare(
          `INSERT INTO agent_sessions (project_id, name, command_json, cwd, created_at, started_at, log_path)
           VALUES (?, 's', '{}', '', '', '', ?)`,
        )
        .run(projectId, logPath).lastInsertRowid,
    );
    team.store.patchThread(threadId, { session_id: id });
    return id;
  };
  const ownerMessage = (
    threadId: number,
    overrides: Partial<{
      kind: string;
      from_name: string | null;
      routine: number;
      app_id: number | null;
      origin_id: number | null;
    }> = {},
  ) => {
    const msg = team.store.insertMessage(
      {
        kind: (overrides.kind ?? 'request') as 'request' | 'update' | 'result' | 'routine',
        from_thread: null,
        from_name: overrides.from_name === undefined ? null : overrides.from_name,
        to_thread: threadId,
        body: 'Make a reviewer bot',
      },
      new Date().toISOString(),
    );
    team.store.patchMessage(msg.id, {
      status: 'running',
      routine: overrides.routine ?? 0,
      app_id: overrides.app_id ?? null,
      origin_id: overrides.origin_id ?? null,
    });
    return msg;
  };
  const app = new Hono();
  app.onError((err, c) =>
    err instanceof TeamError
      ? c.json({ error: err.message }, err.status)
      : c.json({ error: err.message }, 500),
  );
  registerBotDraftRoutes(app, db, team);
  registerBoardMcp(app, db, 'C:/attachments', undefined, undefined, team);
  return { db, projectId, team, atlas, forge, mainThread, session, ownerMessage, app };
}

describe('suggest_bot', () => {
  it('stores a new bot suggestion without changing team_agents and supports GET/DELETE', async () => {
    const w = world();
    const sessionId = w.session(w.mainThread);
    w.ownerMessage(w.mainThread);

    const out = callBotDraftTool(w.db, w.team, sessionId, {
      kind: 'new',
      name: 'Iris',
      title: 'Reviewer',
      instructions: 'Review diffs before merge.',
      readsOnly: true,
    });
    expect(out).toContain('Nothing has changed yet');
    expect(w.team.store.agents(w.projectId)).toHaveLength(2);

    const view = w.team.team(w.projectId)[0]!.threads[0]!;
    expect(view.botDraft).toEqual({ kind: 'new', name: 'Iris' });

    const res = await w.app.request(`/team/threads/${w.mainThread}/bot-draft`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      kind: 'new',
      name: 'Iris',
      title: 'Reviewer',
      instructions: 'Review diffs before merge.',
      readsOnly: true,
    });

    const del = await w.app.request(`/team/threads/${w.mainThread}/bot-draft`, {
      method: 'DELETE',
    });
    expect(del.status).toBe(204);
    expect(botDraftOf(w.db, w.mainThread)).toBeNull();
    expect((await w.app.request(`/team/threads/${w.mainThread}/bot-draft`)).status).toBe(404);
  });

  it('merges partial self-edit fields, replaces prior drafts, and rejects empty or readsOnly edits', () => {
    const w = world();
    const sessionId = w.session(w.mainThread);
    w.ownerMessage(w.mainThread);

    callBotDraftTool(w.db, w.team, sessionId, {
      kind: 'edit',
      instructions: 'Also summarize open pull requests.',
    });
    expect(botDraftOf(w.db, w.mainThread)).toEqual({
      kind: 'edit',
      name: 'Atlas',
      title: 'Planner',
      instructions: 'Also summarize open pull requests.',
      readsOnly: false,
    });
    expect(w.team.store.agent(w.atlas.id)!.instructions).toBe('Plans work carefully.');

    // Calling again replaces the suggestion.
    callBotDraftTool(w.db, w.team, sessionId, {
      kind: 'edit',
      name: 'Atlas Pro',
      title: 'Lead planner',
    });
    expect(botDraftOf(w.db, w.mainThread)).toEqual({
      kind: 'edit',
      name: 'Atlas Pro',
      title: 'Lead planner',
      instructions: 'Plans work carefully.',
      readsOnly: false,
    });

    expect(() => callBotDraftTool(w.db, w.team, sessionId, { kind: 'edit' })).toThrow(
      /Say what to change/,
    );
    expect(() =>
      callBotDraftTool(w.db, w.team, sessionId, { kind: 'edit', title: 'X', readsOnly: true }),
    ).toThrow();
  });

  it('rejects permission/target keys and non-owner contexts', () => {
    const w = world();
    const sessionId = w.session(w.mainThread);
    w.ownerMessage(w.mainThread);

    for (const extra of [
      { rules: { work: 'auto' } },
      { work: 'auto' },
      { browser: 'any' },
      { serious: 'free' },
      { targets: [] },
      { accountId: 1 },
      { agentId: 99 },
    ]) {
      expect(() =>
        callBotDraftTool(w.db, w.team, sessionId, {
          kind: 'new',
          name: 'Scout',
          ...extra,
        }),
      ).toThrow();
    }

    // Routine run.
    const msg = w.team.store.inFlight(w.mainThread)!;
    w.team.store.patchMessage(msg.id, { routine: 1 });
    expect(() => callBotDraftTool(w.db, w.team, sessionId, { kind: 'new', name: 'Scout' })).toThrow(
      /owner asks you directly/,
    );

    // Teammate request.
    w.team.store.patchMessage(msg.id, { routine: 0, from_name: 'Forge' });
    expect(() => callBotDraftTool(w.db, w.team, sessionId, { kind: 'new', name: 'Scout' })).toThrow(
      /owner asks you directly/,
    );

    // Connected app.
    w.team.store.patchMessage(msg.id, { from_name: null, app_id: 7 });
    expect(() => callBotDraftTool(w.db, w.team, sessionId, { kind: 'new', name: 'Scout' })).toThrow(
      /owner asks you directly/,
    );

    // Work that began outside (origin came from an app).
    const outside = w.team.store.insertMessage(
      {
        kind: 'request',
        from_thread: null,
        from_name: 'Hook',
        to_thread: w.mainThread,
        body: 'outside',
      },
      new Date().toISOString(),
    );
    w.team.store.patchMessage(outside.id, { app_id: 9 });
    w.team.store.patchMessage(msg.id, { app_id: null, origin_id: outside.id });
    expect(() => callBotDraftTool(w.db, w.team, sessionId, { kind: 'new', name: 'Scout' })).toThrow(
      /owner asks you directly/,
    );

    // Channel thread.
    const room = w.team.rooms.create(w.projectId, {
      name: 'Launch',
      purpose: '',
      members: [w.atlas.id, w.forge.id],
      leadId: w.atlas.id,
    });
    const roomThread = w.team.rooms.leadThread(room.id)!;
    const roomSession = w.session(roomThread.id, 'log-room');
    w.ownerMessage(roomThread.id);
    expect(() =>
      callBotDraftTool(w.db, w.team, roomSession, { kind: 'new', name: 'Scout' }),
    ).toThrow(/owner asks you directly/);
  });

  it('is allowed without approval and works through /board-mcp', async () => {
    expect(OWN_TOOLS.has(BOT_DRAFT_TOOL.name)).toBe(true);
    const w = world();
    const sessionId = w.session(w.mainThread);
    w.ownerMessage(w.mainThread);
    const token = issueBoardGrant(w.db, { kind: 'session', id: sessionId, logPath: 'log-1' });
    const rpc = async (method: string, params?: object) =>
      w.app.request('/board-mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      });

    const listJson = (await (await rpc('tools/list')).json()) as {
      result: { tools: { name: string }[] };
    };
    expect(listJson.result.tools.some((t) => t.name === 'suggest_bot')).toBe(true);

    const callRes = await rpc('tools/call', {
      name: 'suggest_bot',
      arguments: { kind: 'new', name: 'Helper', title: 'QA', instructions: 'Run checks.' },
    });
    expect(callRes.status).toBe(200);
    const callJson = (await callRes.json()) as { result: { content: { text: string }[] } };
    expect(callJson.result.content[0]!.text).toContain('Nothing has changed yet');
    expect(botDraftOf(w.db, w.mainThread)?.name).toBe('Helper');
  });

  it('is mentioned in the briefing only for direct chats with tools', () => {
    const w = world();
    const { agent, thread } = w.team.callerThread(w.session(w.mainThread));
    expect(briefing(agent, thread, [], true)).toContain('suggest_bot');
    expect(briefing(agent, thread, [], false)).not.toContain('suggest_bot');

    const room = w.team.rooms.create(w.projectId, {
      name: 'Team',
      purpose: '',
      members: [w.atlas.id, w.forge.id],
      leadId: w.atlas.id,
    });
    const roomThread = w.team.rooms.leadThread(room.id)!;
    expect(briefing(agent, roomThread, [], true)).not.toContain('suggest_bot');
  });
});
