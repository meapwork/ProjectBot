import type { Context, Hono } from 'hono';
import { z } from 'zod';
import { LEND_DAYS } from '../../shared/lending.js';
import type { BrowserProfile } from '../../shared/team.js';
import type { Db } from '../db.js';
import { LAN_HEADER, REMOTE_HEADER } from '../fromOutside.js';
import { getProjectRow } from '../store.js';
import { TeamError } from '../team/service.js';
import { MAX_TEXT, type SignInLending } from './lend.js';
import { BrowserError } from './window.js';

/** Which browser: a profile's number, or null for the one of the project. */
const profile = z.number().int().positive().nullable().default(null);
const sendBody = z
  .object({
    code: z.string().min(1).max(4000),
    site: z.string().min(1).max(300),
    days: z.union(LEND_DAYS.map((d) => z.literal(d))),
    profile,
  })
  .strict();
const receiveBody = z
  .object({ text: z.string().min(1).max(MAX_TEXT), replace: z.boolean().default(false), profile })
  .strict();

export function registerLendingRoutes(
  app: Hono,
  db: Db,
  lending: SignInLending,
  /** The browsers that bots of the project share, and who uses them. */
  browsers: (projectId: number) => BrowserProfile[] = () => [{ id: null, name: '', usedBy: ['a'] }],
): void {
  const id = (c: Context) => {
    const value = Number(c.req.param('id'));
    if (!Number.isInteger(value) || value < 1) throw new TeamError(400, 'Invalid id');
    return value;
  };
  const project = (c: Context) => {
    if (!getProjectRow(db, id(c))) throw new TeamError(404, 'Project not found');
    return id(c);
  };
  /** As the browser itself: here, and for an owner who signed in from afar. A server has no other way. */
  const owner = (c: Context) => {
    if (c.req.header(LAN_HEADER) && !c.req.header(REMOTE_HEADER))
      throw new TeamError(403, 'Only on the computer that runs ProjectBot');
  };
  /** A sign-in leaves only from the computer it is on. */
  const here = (c: Context) => {
    if (c.req.header(LAN_HEADER) || c.req.header(REMOTE_HEADER))
      throw new TeamError(403, 'Send a sign-in from the computer that has it');
  };
  const oneOf = (at: number, profile: number | null) => {
    const found = browsers(at).find((b) => b.id === profile);
    if (!found) throw new TeamError(404, 'That browser profile is gone');
    return found;
  };
  const bring = (c: Context) => {
    owner(c);
    const at = project(c);
    if (!browsers(at).some((b) => b.usedBy.length))
      throw new TeamError(
        409,
        'No bot here shares its sign-ins, so none could use it. Change “Signed in to websites” in what bots may do.',
      );
    return at;
  };
  const told = async <T>(what: () => Promise<T>): Promise<T> => {
    try {
      return await what();
    } catch (e) {
      throw e instanceof BrowserError ? new TeamError(409, e.message) : e;
    }
  };
  app.get('/projects/:id/lent-sign-ins', (c) => {
    owner(c);
    return c.json(lending.list(project(c)));
  });
  app.get('/projects/:id/lent-sign-ins/sites', async (c) => {
    here(c);
    return c.json(
      await told(() =>
        lending.sites(
          project(c),
          browsers(project(c)).flatMap((b) => b.id ?? []),
        ),
      ),
    );
  });
  app.post('/projects/:id/lent-sign-ins/ask', (c) => {
    return c.json(lending.ask(bring(c)));
  });
  app.post('/projects/:id/lent-sign-ins/send', async (c) => {
    here(c);
    const { code, site, days, profile } = sendBody.parse(await c.req.json());
    oneOf(project(c), profile);
    return c.json(await told(() => lending.send(project(c), code, site, days, profile)));
  });
  app.post('/projects/:id/lent-sign-ins/receive', async (c) => {
    const at = bring(c);
    const { text, replace, profile } = receiveBody.parse(await c.req.json());
    if (!oneOf(at, profile).usedBy.length)
      throw new TeamError(409, 'No bot uses that browser yet. Choose it for a bot first.');
    return c.json(await told(() => lending.receive(at, text, replace, profile)));
  });
  app.delete('/lent-sign-ins/:id', async (c) => {
    owner(c);
    await told(() => lending.remove(id(c)));
    return c.body(null, 204);
  });
}
