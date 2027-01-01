import type { Context, Hono } from 'hono';
import { z } from 'zod';
import { LAN_HEADER, REMOTE_HEADER } from '../fromOutside.js';
import { TeamError } from '../team/service.js';
import type { RealtimeService } from './service.js';

const configBody = z
  .object({
    provider: z.enum(['gemini', 'openai']).optional(),
    model: z.string().trim().min(1).max(120).optional(),
    apiKey: z.string().trim().min(1).max(400).optional(),
    enabled: z.boolean().optional(),
    maxSteps: z.number().int().min(1).max(20).optional(),
  })
  .strict();

/** Settings, AI tools, Fast control. Answered on this computer only (never from another device). */
export function registerRealtimeRoutes(app: Hono, realtime: RealtimeService): void {
  const localOnly = (c: Context) => {
    if (c.req.header(LAN_HEADER) || c.req.header(REMOTE_HEADER))
      throw new TeamError(403, 'Fast control settings open on the computer that runs ProjectBot');
  };
  const route = (run: (c: Context) => unknown) => async (c: Context) => {
    try {
      localOnly(c);
      return c.json((await run(c)) ?? { ok: true });
    } catch (e) {
      if (e instanceof TeamError) return c.json({ error: e.message }, e.status);
      throw e;
    }
  };

  app.get(
    '/realtime',
    route(() => realtime.status()),
  );
  app.get(
    '/realtime/models',
    route(() => realtime.models()),
  );
  app.put(
    '/realtime',
    route(async (c) => {
      const parsed = configBody.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success)
        throw new TeamError(400, parsed.error.issues[0]?.message ?? 'Invalid request');
      return realtime.configure(parsed.data);
    }),
  );
  app.delete(
    '/realtime',
    route(() => realtime.remove()),
  );
}
