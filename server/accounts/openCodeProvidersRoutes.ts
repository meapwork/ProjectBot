import type { Context, Hono } from 'hono';
import { z } from 'zod';
import { LAN_HEADER, REMOTE_HEADER } from '../fromOutside.js';
import type { OpenCodeProvidersStore } from './openCodeProviders.js';
import { AccountError } from './service.js';

const saveBody = z
  .object({
    id: z.string().trim().min(1).max(48),
    name: z.string().trim().max(80).default(''),
    baseURL: z.string().trim().min(1).max(500),
    apiKey: z.string().max(8_000).nullable().optional(),
    models: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(120),
            name: z.string().trim().max(120).default(''),
          })
          .strict(),
      )
      .min(1)
      .max(50),
  })
  .strict();

const loadModelsBody = z
  .object({
    id: z.string().trim().min(1).max(48).optional(),
    baseURL: z.string().trim().min(1).max(500),
    apiKey: z.string().max(8_000).optional(),
  })
  .strict();

/** Custom OpenAI-compatible providers for OpenCode. Answered on this computer only. */
export function registerOpenCodeProvidersRoutes(app: Hono, store: OpenCodeProvidersStore): void {
  const handle = (run: (c: Context) => unknown) => async (c: Context) => {
    if (c.req.header(LAN_HEADER) || c.req.header(REMOTE_HEADER)) {
      return c.json(
        { error: 'Custom providers are managed on the computer running ProjectBot' },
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
    '/opencode/providers',
    handle(() => store.list()),
  );
  app.get(
    '/opencode/providers/detect',
    handle(() => store.detectLocal()),
  );
  app.put(
    '/opencode/providers',
    handle(async (c) => {
      const parsed = saveBody.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) {
        throw new AccountError(400, parsed.error.issues[0]?.message ?? 'Invalid request');
      }
      return store.save(parsed.data);
    }),
  );
  app.delete(
    '/opencode/providers/:id',
    handle((c) => store.remove(c.req.param('id')!)),
  );
  app.post(
    '/opencode/providers/models',
    handle(async (c) => {
      const parsed = loadModelsBody.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) {
        throw new AccountError(400, parsed.error.issues[0]?.message ?? 'Invalid request');
      }
      return store.loadModels(parsed.data);
    }),
  );
}
