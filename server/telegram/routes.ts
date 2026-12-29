import type { Context, Hono } from 'hono';
import { z } from 'zod';
import { LAN_HEADER, REMOTE_HEADER } from '../fromOutside.js';
import { TeamError } from '../team/service.js';
import type { TelegramBridge } from './service.js';

const configBody = z
  .object({
    token: z.string().trim().min(1).max(200).optional(),
    enabled: z.boolean().optional(),
    bots: z.array(z.number().int().positive()).max(100).optional(),
  })
  .strict();

/** Settings, Access, Telegram. Answered on this computer only (never from another device). */
export function registerTelegramRoutes(app: Hono, telegram: TelegramBridge): void {
  const localOnly = (c: Context) => {
    if (c.req.header(LAN_HEADER) || c.req.header(REMOTE_HEADER))
      throw new TeamError(403, 'Telegram settings open on the computer that runs ProjectBot');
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
    '/telegram',
    route(() => telegram.status()),
  );
  app.put(
    '/telegram',
    route(async (c) => {
      const parsed = configBody.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success)
        throw new TeamError(400, parsed.error.issues[0]?.message ?? 'Invalid request');
      return telegram.configure(parsed.data);
    }),
  );
  app.post(
    '/telegram/pair',
    route(() => telegram.startPairing()),
  );
  app.post(
    '/telegram/unpair',
    route(() => telegram.unpair()),
  );
  app.delete(
    '/telegram',
    route(() => telegram.disconnect()),
  );
}
