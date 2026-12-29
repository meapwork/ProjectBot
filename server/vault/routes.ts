import type { Context, Hono } from 'hono';
import { z } from 'zod';
import { HINT_MAX } from '../../shared/vault.js';
import type { Db } from '../db.js';
import { LAN_HEADER, REMOTE_HEADER } from '../fromOutside.js';
import { getProjectRow } from '../store.js';
import { TeamError } from '../team/service.js';
import type { VaultKeys } from './keys.js';
import type { VaultService } from './service.js';

const line = (max: number, empty: string) => z.string().trim().min(1, empty).max(max);
/** One line, as it stands in a list that bots read. */
const hint = z
  .string()
  .trim()
  .max(HINT_MAX)
  .refine((h) => !/[\0\r\n]/.test(h), 'A hint is one line')
  .optional();
const entryBody = z
  .object({
    name: line(60, 'Give it a name').refine((n) => !/["“”\r\n]/.test(n), 'No quotes in the name'),
    hint,
    site: line(500, 'Give the website'),
    username: z.string().trim().max(300),
    password: z.string().min(4, 'A password has at least 4 characters').max(1000).optional(),
    authenticator: z.string().trim().min(1).max(1000).nullable().optional(),
    usedBy: z.union([z.literal('all'), z.array(z.number().int().positive()).max(200)]),
    ask: z.boolean(),
  })
  .strict();

const keyBody = z
  .object({
    name: line(60, 'Give it a name'),
    hint,
    variable: z
      .string()
      .trim()
      .regex(/^[A-Z][A-Z0-9_]{1,63}$/, 'Use capital letters, digits and _, such as STRIPE_API_KEY'),
    value: z
      .string()
      .trim()
      .min(4, 'A key has at least 4 characters')
      .max(8000)
      .refine((v) => !/[\0\r\n]/.test(v), 'A key is one line')
      .optional(),
    usedBy: z.union([z.literal('all'), z.array(z.number().int().positive()).max(200)]),
  })
  .strict();

export function registerVaultRoutes(app: Hono, db: Db, vault: VaultService, keys: VaultKeys): void {
  const here = (c: Context) => {
    if (c.req.header(LAN_HEADER) || c.req.header(REMOTE_HEADER))
      throw new TeamError(403, 'The vault opens only on the computer that runs ProjectBot');
  };
  const id = (c: Context, name = 'id') => {
    const value = Number(c.req.param(name));
    if (!Number.isInteger(value) || value < 1) throw new TeamError(400, 'Invalid id');
    return value;
  };
  const project = (c: Context) => {
    const value = id(c);
    if (!getProjectRow(db, value)) throw new TeamError(404, 'Project not found');
    return value;
  };
  app.get('/projects/:id/vault', (c) => {
    here(c);
    return c.json(vault.list(project(c)));
  });
  app.post('/projects/:id/vault', async (c) => {
    here(c);
    return c.json(await vault.save(project(c), null, entryBody.parse(await c.req.json())), 201);
  });
  app.put('/projects/:id/vault/:entry', async (c) => {
    here(c);
    const input = entryBody.parse(await c.req.json());
    return c.json(await vault.save(project(c), id(c, 'entry'), input));
  });
  app.get('/projects/:id/vault/keys', (c) => {
    here(c);
    return c.json(keys.list(project(c)));
  });
  app.post('/projects/:id/vault/keys', async (c) => {
    here(c);
    return c.json(await keys.save(project(c), null, keyBody.parse(await c.req.json())), 201);
  });
  app.put('/projects/:id/vault/keys/:key', async (c) => {
    here(c);
    const input = keyBody.parse(await c.req.json());
    return c.json(await keys.save(project(c), id(c, 'key'), input));
  });
  app.delete('/vault/keys/:id', (c) => {
    here(c);
    keys.remove(id(c));
    return c.body(null, 204);
  });
  app.delete('/vault/:id', (c) => {
    here(c);
    vault.remove(id(c));
    return c.body(null, 204);
  });
}
