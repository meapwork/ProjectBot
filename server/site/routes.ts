import type { Context, Hono } from 'hono';
import { z } from 'zod';
import { SITE_LINK_NAME_MAX } from '../../shared/siteLink.js';
import { LAN_HEADER, REMOTE_HEADER } from '../fromOutside.js';
import { type SiteLink, SiteLinkError } from './link.js';
import { type SiteOpen, SiteOpenError } from './open.js';

const beginBody = z
  .object({
    name: z.string().trim().max(SITE_LINK_NAME_MAX).optional(),
    open: z.boolean().optional(),
  })
  .strict();

/**
 * Settings, Access, "Your account". On this computer only: who sits at a phone on the network, or comes in from
 * outside, must not be able to put this computer into an account.
 */
export function registerSiteLinkRoutes(app: Hono, link: SiteLink, open?: SiteOpen): void {
  const route = (run: (c: Context) => unknown) => async (c: Context) => {
    try {
      if (c.req.header(LAN_HEADER) || c.req.header(REMOTE_HEADER))
        throw new SiteLinkError(403, 'Only on the computer that runs ProjectBot');
      return c.json(await run(c));
    } catch (e) {
      if (e instanceof SiteLinkError || e instanceof SiteOpenError)
        return c.json({ error: e.message }, e.status);
      throw e;
    }
  };
  app.get(
    '/site-link',
    route(() => link.status()),
  );
  app.post(
    '/site-link',
    route(async (c) => {
      const parsed = beginBody.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new SiteLinkError(400, 'A name has 60 letters at most');
      return link.begin(parsed.data.name, { open: parsed.data.open });
    }),
  );
  app.post(
    '/site-link/confirm',
    route(() => link.confirm()),
  );
  app.post(
    '/site-link/cancel',
    route(() => link.cancel()),
  );
  app.delete(
    '/site-link',
    route(() => link.unlink()),
  );
  if (!open) return;
  // Opening this computer from the site. Whether that is allowed is decided here and nowhere else: somebody who
  // came in through the site must not be able to turn it on, or say that another browser is the owner's.
  app.get(
    '/site-open',
    route(() => open.status()),
  );
  app.post(
    '/site-open',
    route(() => open.turnOn()),
  );
  app.delete(
    '/site-open',
    route(() => open.off()),
  );
  app.post(
    '/site-open/devices/:id',
    route((c) => open.known(c.req.param('id') ?? '')),
  );
  app.delete(
    '/site-open/devices/:id',
    route((c) => open.signOut(c.req.param('id') ?? '')),
  );
}
