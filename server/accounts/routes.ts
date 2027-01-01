import type { Context, Hono } from 'hono';
import { z } from 'zod';
import type { SignInTarget } from '../../shared/accounts.js';
import { LAN_HEADER, REMOTE_HEADER } from '../fromOutside.js';
import { AccountError, type AccountService } from './service.js';

const idParam = z.coerce.number().int().positive();
const addBody = z.object({
  providerId: z.string().max(40),
  /** Without one it gets a number. */
  label: z.string().trim().max(60).optional(),
});
const key = z
  .string()
  .trim()
  .min(1, 'Paste the key first.')
  // It becomes a header. The message never repeats what was pasted.
  .regex(/^[\x21-\x7e]{1,500}$/, 'That does not look like a key.');
const keyBody = addBody.extend({ key }).strict();
const newKeyBody = z.object({ key }).strict();
const usageBody = z.object({
  providerId: z.string().max(40),
  id: z.number().int().positive().nullable(),
});
const signInBody = z.object({ method: z.enum(['browser', 'code']) });
const connectBody = addBody.extend({ method: signInBody.shape.method.optional() }).strict();
function target(c: Context): SignInTarget {
  const key = c.req.param('id') ?? '';
  if (/^computer-[a-z]+$/.test(key)) return key as SignInTarget;
  return id(c);
}

function attempt(c: Context) {
  const value = c.req.query('attempt');
  if (!value) throw new AccountError(409, 'Reopen the account to continue this sign-in.');
  return value;
}
const codeBody = z.object({
  code: z
    .string()
    .trim()
    .min(1, 'Paste the code first.')
    .max(2000)
    // A newline would be a second line of input to the CLI.
    // eslint-disable-next-line no-control-regex
    .regex(/^[^\x00-\x1f\x7f]+$/, 'That does not look like a sign-in code.'),
});
const login = z.number().int().positive().nullable();
const useBody = z.object({ id: z.union([login, z.literal('auto')]) }).strict();
const poolBody = z.object({ on: z.boolean() }).strict();
const memberBody = z.object({ id: login, included: z.boolean() }).strict();
const poolModeBody = z.object({ mode: z.enum(['order', 'spread']) });

async function parse<T extends z.ZodType>(c: Context, schema: T): Promise<z.infer<T>> {
  const result = schema.safeParse(await c.req.json().catch(() => undefined));
  if (!result.success)
    throw new AccountError(400, result.error.issues[0]?.message ?? 'Invalid request');
  return result.data;
}

function id(c: Context): number {
  const result = idParam.safeParse(c.req.param('id'));
  if (!result.success) throw new AccountError(404, 'Account not found.');
  return result.data;
}

export function registerAccountRoutes(app: Hono, service: AccountService): void {
  const canManagePool = (c: Context) => !c.req.header(LAN_HEADER) || !!c.req.header(REMOTE_HEADER);
  /** The app's error handler does not know AccountError, so each route answers for itself. */
  const answer =
    (
      handler: (c: Context) => Response | Promise<Response>,
      access: 'open' | 'remote' | 'host' = 'open',
    ) =>
    async (c: Context) => {
      // Signing in puts a login on this computer, and its link and code are as good as one.
      if (access === 'host' && (c.req.header(LAN_HEADER) || c.req.header(REMOTE_HEADER)))
        return c.json(
          { error: 'Accounts can only be changed on the computer running ProjectBot' },
          403,
        );
      if (access === 'remote' && !canManagePool(c))
        return c.json(
          {
            error:
              'Pool settings can only be changed on this computer or a signed-in remote session',
          },
          403,
        );
      try {
        if (c.req.path.endsWith('/sign-in') || c.req.path.endsWith('/accounts'))
          c.header('Cache-Control', 'no-store');
        return await handler(c);
      } catch (error) {
        if (error instanceof AccountError) return c.json({ error: error.message }, error.status);
        throw error;
      }
    };

  app.get(
    '/accounts',
    answer(async (c) => {
      const providers = await service.list(c.req.query('provider'));
      return c.json(
        providers.map((provider) => ({ ...provider, canManagePool: canManagePool(c) })),
      );
    }),
  );
  app.post(
    '/accounts',
    answer(async (c) => {
      const { providerId, label, method } = await parse(c, connectBody);
      if (method) return c.json(await service.addAndSignIn(providerId, method, label), 201);
      return c.json(service.add(providerId, label), 201);
    }, 'host'),
  );
  app.post(
    '/accounts/key',
    answer(async (c) => {
      const { key: pasted, ...at } = await parse(c, keyBody);
      return c.json(await service.saveKey(at, pasted), 201);
    }, 'host'),
  );
  app.put(
    '/accounts/:id/key',
    answer(
      async (c) => c.json(await service.saveKey(id(c), (await parse(c, newKeyBody)).key)),
      'host',
    ),
  );
  app.get(
    '/accounts/found',
    answer(async (c) => c.json(await service.found()), 'host'),
  );
  app.post(
    '/accounts/found',
    answer(async (c) => c.json(await service.linkFound()), 'host'),
  );
  app.post(
    '/accounts/usage',
    answer(async (c) => {
      const { providerId, id: account } = await parse(c, usageBody);
      return c.json(await service.refreshUsage(providerId, account));
    }),
  );
  app.get(
    '/accounts/:id/sign-in',
    answer((c) => c.json(service.signInState(target(c), c.req.query('attempt'))), 'host'),
  );
  app.post(
    '/accounts/:id/sign-in',
    answer(async (c) => {
      const account = target(c);
      const { method } = await parse(c, signInBody);
      return c.json(await service.startSignIn(account, method));
    }, 'host'),
  );
  app.post(
    '/accounts/:id/sign-in/code',
    answer(async (c) => {
      const account = target(c);
      service.submitCode(account, (await parse(c, codeBody)).code, attempt(c));
      return c.body(null, 204);
    }, 'host'),
  );
  app.delete(
    '/accounts/:id/sign-in',
    answer(async (c) => {
      await service.cancelSignIn(target(c), attempt(c));
      return c.body(null, 204);
    }, 'host'),
  );
  app.post(
    '/accounts/:id/check',
    answer(async (c) => c.json(await service.check(id(c))), 'host'),
  );
  app.post(
    '/accounts/computer/:provider/check',
    answer(async (c) => c.json(await service.checkComputer(c.req.param('provider')!))),
  );
  app.post(
    '/accounts/computer/:provider/disconnect',
    answer(async (c) => c.json(await service.disconnectComputer(c.req.param('provider')!)), 'host'),
  );
  app.delete(
    '/accounts/:id',
    answer(async (c) => {
      if (c.req.query('whenIdle') === '1') {
        if (await service.removeWhenIdle(id(c))) return c.json({ pending: true }, 202);
      } else await service.remove(id(c));
      return c.body(null, 204);
    }, 'host'),
  );
  app.post(
    '/accounts/:id/cancel-removal',
    answer((c) => {
      service.cancelRemoval(id(c));
      return c.body(null, 204);
    }, 'host'),
  );
  app.put(
    '/accounts/use/:provider',
    answer(async (c) => {
      service.use(c.req.param('provider')!, (await parse(c, useBody)).id);
      return c.body(null, 204);
    }, 'remote'),
  );
  app.put(
    '/accounts/pool/:provider',
    answer(async (c) => {
      service.setPool(c.req.param('provider')!, (await parse(c, poolBody)).on);
      return c.body(null, 204);
    }, 'remote'),
  );
  app.put(
    '/accounts/pool-member/:provider',
    answer(async (c) => {
      const { id, included } = await parse(c, memberBody);
      service.setPoolMember(c.req.param('provider')!, id, included);
      return c.body(null, 204);
    }, 'remote'),
  );
  app.put(
    '/accounts/pool-mode/:provider',
    answer(async (c) => {
      service.setPoolMode(c.req.param('provider')!, (await parse(c, poolModeBody)).mode);
      return c.body(null, 204);
    }, 'remote'),
  );
}
