import type { Context, Hono } from 'hono';
import { z } from 'zod';
import {
  MAX_EVERY_MINUTES,
  MIN_EVERY_MINUTES,
  ROUTINE_CHECK_MAX,
  ROUTINE_LINKS_MAX,
  ROUTINE_TASK_MAX,
  ROUTINE_STEPS_MAX,
  ROUTINE_TITLE_MAX,
} from '../../shared/routines.js';
import { target } from '../team/routes.js';
import { TeamError } from '../team/service.js';
import { bodyLimit } from 'hono/body-limit';
import { LAN_HEADER, REMOTE_HEADER } from '../fromOutside.js';
import { MAX_BYTES, type RoutineHooks } from './hooks.js';
import type { RoutineService } from './service.js';

export const scheduleShape = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('every'),
      minutes: z.number().int().min(MIN_EVERY_MINUTES).max(MAX_EVERY_MINUTES),
    })
    .strict(),
  z
    .object({
      kind: z.literal('days'),
      time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Give the time as 09:00'),
      days: z.array(z.number().int().min(0).max(6)).min(1, 'Choose at least one day').max(7),
    })
    .strict(),
  z
    .object({
      kind: z.literal('once'),
      at: z
        .string()
        .refine((v) => Number.isFinite(Date.parse(v)), 'Give a date and time')
        .transform((v) => new Date(v).toISOString()),
    })
    .strict(),
  z.object({ kind: z.literal('web') }).strict(),
]);
export const titleShape = z
  .string()
  .trim()
  .min(1, 'Give it a name')
  .max(ROUTINE_TITLE_MAX)
  // It names a thread, and a thread is addressed as "Bot / Thread".
  .refine((t) => !/[/\r\n"]/.test(t), 'The name cannot contain "/" or quotes');
export const taskShape = z.string().trim().min(1, 'Say what it should do').max(ROUTINE_TASK_MAX);

/** A date alone means until the end of that day, in the time of this computer. */
export const endShape = z
  .string()
  .max(40)
  .transform((s) => new Date(/^\d{4}-\d\d-\d\d$/.test(s) ? `${s}T23:59:59` : s))
  .refine((d) => !Number.isNaN(d.getTime()), 'Choose a date for the end')
  .transform((d) => d.toISOString())
  .nullable();

export const checkScriptShape = z
  .string()
  .trim()
  .max(ROUTINE_CHECK_MAX)
  .transform((s) => (s ? s : null))
  .nullable();

const createBody = z
  .object({
    agentId: z.number().int().positive().nullable().default(null),
    roomId: z.number().int().positive().nullable().default(null),
    title: titleShape,
    task: taskShape,
    reviewSteps: z.boolean().optional(),
    continueOn: z
      .string()
      .trim()
      .max(100)
      .regex(/^[^\r\n]*$/)
      .optional(),
    joinFinal: z.boolean().optional(),
    joinStep: z
      .number()
      .int()
      .min(1)
      .max(ROUTINE_STEPS_MAX - 1)
      .nullable()
      .optional(),
    fallbackAgent: z.number().int().positive().nullable().optional(),
    fallbackTask: z.string().trim().max(ROUTINE_TASK_MAX).optional(),
    steps: z
      .array(taskShape)
      .max(ROUTINE_STEPS_MAX - 1)
      .optional(),
    stepAgents: z
      .array(z.number().int().positive().nullable())
      .max(ROUTINE_STEPS_MAX - 1)
      .optional(),
    stepLinks: z
      .array(
        z
          .object({
            from: z
              .number()
              .int()
              .min(0)
              .max(ROUTINE_STEPS_MAX - 1),
            when: z
              .string()
              .trim()
              .max(100)
              .regex(/^[^\r\n]*$/)
              .optional(),
            to: z
              .number()
              .int()
              .min(1)
              .max(ROUTINE_STEPS_MAX - 1)
              .nullable(),
          })
          .strict(),
      )
      .max(ROUTINE_LINKS_MAX)
      .optional(),
    schedule: scheduleShape,
    active: z.boolean().default(true),
    endsAt: endShape.optional(),
    catchUp: z.boolean().optional(),
    model: target.nullable().optional(),
    checkScript: checkScriptShape.optional(),
  })
  .strict();
const idShape = z.coerce.number().int().positive();

export function registerRoutineRoutes(
  app: Hono,
  routines: RoutineService,
  hooks?: RoutineHooks,
): void {
  const id = (c: Context) => {
    const parsed = idShape.safeParse(c.req.param('id'));
    if (!parsed.success) throw new TeamError(404, 'Not found');
    return parsed.data;
  };
  const read = async <T extends z.ZodType>(c: Context, shape: T): Promise<z.infer<T>> => {
    const parsed = shape.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      throw new TeamError(400, parsed.error.issues[0]?.message ?? 'Invalid request');
    return parsed.data;
  };
  const route = (run: (c: Context) => unknown) => async (c: Context) => {
    try {
      return c.json((await run(c)) ?? { ok: true });
    } catch (e) {
      if (e instanceof TeamError) return c.json({ error: e.message }, e.status);
      throw e;
    }
  };
  // On this computer only: check scripts, webhook addresses, secrets and incoming calls.
  const here = (c: Context) => {
    if (c.req.header(LAN_HEADER) || c.req.header(REMOTE_HEADER))
      throw new TeamError(403, 'Only on the computer that runs ProjectBot');
  };
  app.get(
    '/projects/:id/routines',
    route((c) => routines.list(id(c))),
  );
  app.get(
    '/projects/:id/routine-scripts',
    route((c) => {
      here(c);
      return routines.scripts(id(c));
    }),
  );
  app.post(
    '/routines',
    route(async (c) => {
      const body = await read(c, createBody);
      if (body.checkScript) here(c);
      return routines.create(body);
    }),
  );
  app.patch(
    '/routines/:id',
    route(async (c) => {
      // `partial` keeps defaults: a paused routine would turn on, and one would lose its bot.
      const who = z.number().int().positive().nullable();
      const patch = { active: z.boolean(), agentId: who, roomId: who };
      const body = await read(c, createBody.extend(patch).partial());
      if (body.checkScript !== undefined) here(c);
      return routines.update(id(c), body);
    }),
  );
  app.delete(
    '/routines/:id',
    route((c) => routines.remove(id(c))),
  );
  app.post(
    '/routines/:id/step',
    route(async (c) => {
      const decision = await read(
        c,
        z
          .object({
            run: z.number().int().positive(),
            after: z.number().int().positive(),
            proceed: z.boolean(),
            skip: z.number().int().positive().optional(),
          })
          .strict(),
      );
      return routines.decideStep(id(c), decision);
    }),
  );
  app.post(
    '/routines/:id/run',
    route((c) => routines.runNow(id(c))),
  );
  if (!hooks) return;
  app.get(
    '/routines/:id/hook',
    route((c) => {
      here(c);
      return hooks.view(id(c));
    }),
  );
  app.post(
    '/routines/:id/hook',
    route((c) => {
      here(c);
      return hooks.renew(id(c));
    }),
  );
  app.put(
    '/routines/:id/hook',
    route(async (c) => {
      here(c);
      const body = await read(
        c,
        z
          .object({
            internet: z.boolean().optional(),
            filters: z.array(z.string().trim().max(60)).max(20).optional(),
          })
          .strict(),
      );
      return hooks.configure(id(c), body);
    }),
  );
  app.post(
    '/hooks/:address',
    bodyLimit({
      maxSize: MAX_BYTES,
      onError: (c) => c.json({ error: 'Too large' }, 413),
    }),
    route(async (c) => {
      here(c);
      const raw = Buffer.from(await c.req.arrayBuffer());
      return hooks.receive(c.req.param('address')!, (name) => c.req.header(name), raw);
    }),
  );
}
