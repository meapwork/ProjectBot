import type { Context, Hono } from 'hono';
import { z } from 'zod';
import { LAN_HEADER, REMOTE_HEADER } from '../fromOutside.js';
import { TeamError, type TeamService } from '../team/service.js';
import { PLACES, SHORTCUTS, VOICE_LANGUAGES } from '../../shared/screenUse.js';
import type { ScreenIcon } from './icon.js';
import type { ScreenLatency } from './latency.js';
import { DesktopError, type BotDesktops } from './service.js';

const iconBody = z
  .object({
    on: z.boolean(),
    shortcut: z.enum(['none', ...SHORTCUTS]),
    place: z.enum(PLACES),
    bot: z.number().int().positive(),
    fast: z.boolean(),
    language: z.enum(VOICE_LANGUAGES),
    use: z.literal(true),
    practice: z.literal(true),
    listen: z.literal(true),
  })
  .partial()
  .strict();

/** Whether the request comes from this computer itself. Who is elsewhere does not see what would happen on its screen. */
export const isHere = (c: Context): boolean =>
  !c.req.header(LAN_HEADER) && !c.req.header(REMOTE_HEADER);

/** Settings, AI tools, Screen Use: the floating icon. On this computer only, as it is on this screen. */
export function registerScreenUseRoutes(app: Hono, icon: ScreenIcon, times?: ScreenLatency): void {
  const here = (c: Context) => {
    if (!isHere(c))
      throw new TeamError(403, 'Screen Use is set on the computer that runs ProjectBot');
  };
  app.get('/screen-use', (c) => {
    here(c);
    return c.json(icon.status());
  });
  if (times)
    app.get('/screen-use/times', (c) => {
      here(c);
      return c.json(times.report());
    });
  app.post('/screen-use/voice', (c) => {
    here(c);
    return c.json(icon.fetchVoice());
  });
  app.put('/screen-use', async (c) => {
    here(c);
    const body = iconBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw new TeamError(400, body.error.issues[0]?.message ?? 'Invalid request');
    return c.json(await icon.configure(body.data));
  });
}

export function registerDesktopRoutes(app: Hono, desktops: BotDesktops, team: TeamService): void {
  app.get('/desktop', (c) => c.json({ available: desktops.available, here: isHere(c) }));
  app.post('/team/threads/:id/desktop/allow', async (c) => {
    if (!isHere(c))
      throw new TeamError(403, 'Allow this on the computer that runs ProjectBot, where you see it');
    const { id, allow } = z
      .strictObject({ id: z.string().max(60), allow: z.boolean() })
      .parse(await c.req.json().catch(() => null));
    const { threadId } = team.browserThread(Number(c.req.param('id')));
    try {
      await desktops.allow(threadId, id, allow);
    } catch (e) {
      throw e instanceof DesktopError ? new TeamError(409, e.message) : e;
    }
    return c.body(null, 204);
  });
}
