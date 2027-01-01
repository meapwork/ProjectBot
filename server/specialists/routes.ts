// The panel's API under /specialists.

import type { Context, Env, Hono } from 'hono';
import { z } from 'zod';
import { VALID_EFFORT, VALID_MODEL_ID } from '../agents/providers.js';
import { installedTools } from '../team/newBots.js';
import {
  SPECIALIST_INSTRUCTIONS_MAX,
  SPECIALIST_MAX_TARGETS,
  SPECIALIST_NAME_MAX,
  SPECIALIST_PROVIDERS,
  SPECIALIST_PURPOSE_MAX,
  SPECIALIST_TASK_MAX,
} from '../../shared/specialists.js';
import { SpecialistError, type SpecialistService } from './service.js';

const id = z.coerce.number().int().positive();

/** Empty text from a form means "the CLI's own default". */
const optional = (pattern: RegExp, message: string) =>
  z
    .string()
    .trim()
    .nullish()
    .transform((v) => v || null)
    .refine((v) => v === null || pattern.test(v), message);

const target = z
  .object({
    providerId: z.enum(SPECIALIST_PROVIDERS, { message: 'Unknown CLI' }),
    // The patterns providers.ts accepts; anything else it would drop without saying.
    model: optional(VALID_MODEL_ID, 'Invalid model ID'),
    reasoningEffort: optional(VALID_EFFORT, 'Invalid effort'),
    accountId: optional(/^[A-Za-z0-9][A-Za-z0-9._@:-]{0,159}$/, 'Invalid account'),
  })
  .strict();

const fields = {
  inheritModels: z.boolean().optional(),
  projectId: z.number().int().positive().nullable(),
  name: z
    .string()
    .trim()
    .min(1, 'Name is required')
    .max(SPECIALIST_NAME_MAX)
    .refine((v) => !v.includes('/'), 'A name cannot contain "/"'),
  purpose: z.string().trim().min(1, 'Purpose is required').max(SPECIALIST_PURPOSE_MAX),
  instructions: z.string().max(SPECIALIST_INSTRUCTIONS_MAX),
  access: z.enum(['read', 'edit']),
  timeoutMinutes: z.number().int().min(1).max(240),
  targets: z.array(target).min(1, 'Add at least one target').max(SPECIALIST_MAX_TARGETS),
  rotation: z.enum(['in-order', 'spread']),
  switchAtPercent: z.number().int().min(1).max(50).nullable(),
};
const createBody = z
  .object({ ...fields, switchAtPercent: fields.switchAtPercent.default(null) })
  .strict();
const updateBody = z.object(fields).strict().partial();
const runBody = z
  .object({
    projectId: z.number().int().positive(),
    task: z.string().trim().min(1, 'The task is empty').max(SPECIALIST_TASK_MAX),
  })
  .strict();

async function body<T extends z.ZodType>(c: Context, shape: T): Promise<z.infer<T>> {
  let json: unknown;
  try {
    json = await c.req.json();
  } catch {
    throw new SpecialistError(400, 'Request body must be valid JSON');
  }
  const result = shape.safeParse(json);
  if (!result.success)
    throw new SpecialistError(400, result.error.issues[0]?.message ?? 'Invalid request');
  return result.data;
}

function param(value: string | undefined): number {
  const result = id.safeParse(value);
  if (!result.success) throw new SpecialistError(404, 'Not found');
  return result.data;
}

const projectQuery = (c: Context) => {
  const value = c.req.query('projectId');
  return value === undefined ? undefined : param(value);
};

export function registerSpecialistRoutes<E extends Env>(
  app: Hono<E>,
  service: SpecialistService,
): void {
  // The app's error handler does not know SpecialistError.
  const handle = (run: (c: Context) => unknown, status: 200 | 201 = 200) => {
    return async (c: Context) => {
      try {
        const value = await run(c);
        return value === undefined ? c.body(null, 204) : c.json(value as object, status);
      } catch (e) {
        if (e instanceof SpecialistError) return c.json({ error: e.message }, e.status);
        throw e;
      }
    };
  };

  app.get(
    '/specialists',
    handle((c) => service.list(projectQuery(c)).map((s) => service.view(s))),
  );
  app.post(
    '/specialists',
    handle(async (c) => {
      const input = await body(c, createBody);
      return service.view(
        service.create(input, input.inheritModels ? await installedTools() : undefined),
      );
    }, 201),
  );
  app.get(
    '/specialists/runs',
    handle((c) => {
      const room = c.req.query('roomId');
      if (room !== undefined) return service.runsForRoom(param(room));
      const thread = c.req.query('threadId');
      return thread === undefined
        ? service.runs(projectQuery(c))
        : service.runsForThread(param(thread));
    }),
  );
  app.post(
    '/specialists/runs/:runId/cancel',
    handle((c) => service.cancel(param(c.req.param('runId')), true)),
  );
  app.patch(
    '/specialists/:id',
    handle(async (c) => {
      const input = await body(c, updateBody);
      const id = param(c.req.param('id'));
      const inherited = input.inheritModels ?? service.get(id).inheritModels;
      return service.view(
        service.update(id, input, inherited ? await installedTools() : undefined),
      );
    }),
  );
  app.delete(
    '/specialists/:id',
    handle((c) => service.delete(param(c.req.param('id')))),
  );
  app.post(
    '/specialists/:id/run',
    handle(async (c) => {
      const input = await body(c, runBody);
      return service.run({ ...input, specialistId: param(c.req.param('id')), sessionId: null });
    }, 201),
  );
}
