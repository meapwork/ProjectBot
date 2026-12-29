import type { Context, Hono } from 'hono';
import { z } from 'zod';
import { LAN_HEADER, REMOTE_HEADER } from '../fromOutside.js';
import type { ProviderEnvStore } from './providerEnv.js';
import { AccountError } from './service.js';

const saveBody = z
  .object({
    name: z.string().trim().min(1).max(128),
    secret: z.boolean(),
    value: z.string().max(16_000).optional(),
  })
  .strict();

/** Per-tool environment variables (PM-1770). Answered on this computer only. */
export function registerProviderEnvRoutes(app: Hono, store: ProviderEnvStore): void {
  const handle = (run: (c: Context) => unknown) => async (c: Context) => {
    if (c.req.header(LAN_HEADER) || c.req.header(REMOTE_HEADER)) {
      return c.json(
        { error: 'Environment variables are managed on the computer running ProjectBot' },
        403,
      );
    }
    try {
      return c.json(await run(c));
    } catch (error) {
      if (error instanceof AccountError) return c.json({ error: error.message }, error.status);
      throw error;
    }
  };

  app.get(
    '/accounts/:provider/env',
    handle((c) => store.list(c.req.param('provider')!)),
  );
  app.put(
    '/accounts/:provider/env',
    handle(async (c) => {
      const parsed = saveBody.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) {
        throw new AccountError(400, parsed.error.issues[0]?.message ?? 'Invalid request');
      }
      return store.save(c.req.param('provider')!, parsed.data);
    }),
  );
  app.delete(
    '/accounts/:provider/env/:name',
    handle((c) => store.remove(c.req.param('provider')!, c.req.param('name')!)),
  );
}
