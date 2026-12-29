import type { Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import type { AppConnection } from '../../shared/apps.js';
import { siblingScript } from '../boardMcp.js';
import type { Db } from '../db.js';
import { LAN_HEADER, REMOTE_HEADER } from '../fromOutside.js';
import { getProjectRow } from '../store.js';
import { TeamError } from '../team/service.js';
import { APP_TOOLS, type ConnectedApps } from './service.js';

const PATH = '/apps-mcp';
const body = z
  .object({
    // It stands in the first line of what a bot reads.
    name: z
      .string()
      .trim()
      .regex(/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,39}$/u, 'Use up to 40 letters, digits and spaces'),
    bots: z.array(z.number().int().positive()).min(1, 'Choose at least one bot').max(200),
  })
  .strict();
const request = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.string(), z.number(), z.null()]).optional(),
  method: z.string(),
  params: z.record(z.string(), z.unknown()).optional(),
});
const toolCall = z.object({
  name: z.string(),
  arguments: z.record(z.string(), z.unknown()).default({}),
});

export function registerAppRoutes(
  app: Hono,
  db: Db,
  apps: ConnectedApps,
  dataDir: string | null,
): void {
  // Neither a key nor a call leaves this computer.
  const here = (c: Context) => {
    if (c.req.header(LAN_HEADER) || c.req.header(REMOTE_HEADER))
      throw new TeamError(403, 'Only on the computer that runs ProjectBot');
  };
  const id = (c: Context) => {
    const value = Number(c.req.param('id'));
    if (!Number.isInteger(value) || value < 1) throw new TeamError(400, 'Invalid id');
    return value;
  };
  const project = (c: Context) => {
    if (!getProjectRow(db, id(c))) throw new TeamError(404, 'Project not found');
    return id(c);
  };
  const connection = (c: Context, key: string): AppConnection => ({
    key,
    config: JSON.stringify(
      {
        mcpServers: {
          projectbot: {
            command: process.execPath,
            args: [siblingScript('board-mcp.mjs'), dataDir ?? '', 'apps'],
            env: { PROJECTBOT_KEY: key },
          },
        },
      },
      null,
      2,
    ),
    address: `http://127.0.0.1:${new URL(c.req.url).port || 80}/api${PATH}`,
  });

  app.get('/projects/:id/apps', (c) => {
    here(c);
    return c.json(apps.list(project(c)));
  });
  app.post('/projects/:id/apps', async (c) => {
    here(c);
    const { name, bots } = body.parse(await c.req.json());
    const made = apps.create(project(c), name, bots);
    return c.json({ app: made.app, connection: connection(c, made.key) }, 201);
  });
  app.put('/apps/:id', async (c) => {
    here(c);
    const { name, bots } = body.parse(await c.req.json());
    return c.json(apps.update(id(c), name, bots));
  });
  app.post('/apps/:id/key', (c) => {
    here(c);
    const made = apps.renew(id(c));
    return c.json({ app: made.app, connection: connection(c, made.key) });
  });
  app.delete('/apps/:id', (c) => {
    here(c);
    apps.remove(id(c));
    return c.body(null, 204);
  });

  // What the other program talks to (MCP over HTTP, one answer per request).
  app.get(PATH, (c) => c.body(null, 405));
  app.post(
    PATH,
    bodyLimit({ maxSize: 256 * 1024, onError: (c) => c.json({ error: 'Too large' }, 413) }),
    async (c) => {
      here(c);
      const key = /^Bearer (\S+)$/.exec(c.req.header('authorization') ?? '')?.[1];
      const caller = key ? apps.byKey(key) : null;
      if (!key || caller === null) return c.json({ error: 'Unknown key' }, 401);
      const rpc = request.safeParse(await c.req.json().catch(() => null));
      if (!rpc.success)
        return c.json(
          { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } },
          400,
        );
      const { id: rpcId, method, params } = rpc.data;
      if (rpcId === undefined) return c.body(null, 202);
      const reply = (result: unknown) => c.json({ jsonrpc: '2.0', id: rpcId, result });
      if (method === 'initialize')
        return reply({
          protocolVersion: '2025-03-26',
          capabilities: { tools: {} },
          serverInfo: { name: 'projectbot', version: '1.0.0' },
        });
      if (method === 'ping') return reply({});
      if (method === 'tools/list') return reply({ tools: APP_TOOLS });
      if (method !== 'tools/call')
        return c.json({
          jsonrpc: '2.0',
          id: rpcId,
          error: { code: -32601, message: 'Method not found' },
        });
      const call = toolCall.safeParse(params);
      const text = (value: string, isError = false) =>
        reply({ content: [{ type: 'text', text: value }], ...(isError ? { isError } : {}) });
      if (!call.success) return text('A tool call needs a name', true);
      try {
        const value = await apps.call(caller, call.data.name, call.data.arguments);
        // The key may have been taken back while it waited for an answer.
        if (apps.byKey(key) !== caller) return c.json({ error: 'Unknown key' }, 401);
        return text(JSON.stringify(value, null, 1));
      } catch (e) {
        if (e instanceof TeamError) return text(e.message, true);
        throw e;
      }
    },
  );
}
