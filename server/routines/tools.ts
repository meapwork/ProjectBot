import { z } from 'zod';
import { MAX_EVERY_MINUTES } from '../../shared/routines.js';
import { endShape, scheduleShape, taskShape, titleShape } from './routes.js';
import type { RoutineService } from './service.js';

/** A bot may not check something more often than this; the owner may. */
const BOT_EVERY_MINUTES = 15;

const schedule = {
  description:
    'When it runs, in the time of this computer. {"kind":"days","time":"09:00","days":[1,2,3,4,5]} (0 is Sunday), {"kind":"every","minutes":60}, or {"kind":"once","at":"2027-01-31T09:00:00"}.',
  type: 'object',
  properties: {
    kind: { enum: ['days', 'every', 'once'] },
    time: { type: 'string' },
    days: { type: 'array', items: { type: 'integer', minimum: 0, maximum: 6 } },
    minutes: { type: 'integer', minimum: BOT_EVERY_MINUTES, maximum: MAX_EVERY_MINUTES },
    at: { type: 'string' },
  },
  required: ['kind'],
};
const tool = (name: string, description: string, properties: object, required: string[] = []) => ({
  name,
  description,
  inputSchema: { type: 'object', properties, required, additionalProperties: false },
});
const title = { type: 'string', maxLength: 60 };
const task = { type: 'string', maxLength: 8000 };
const id = { type: 'integer' };
const until = {
  description:
    'When it ends, in the time of this computer: "2027-01-31" or "2027-01-31T18:00:00". Set it for anything temporary, such as waiting for a reply. null: no end.',
  type: ['string', 'null'],
};

const catch_up = {
  description:
    'For set times ("days" and "once"). When ProjectBot was not running then, it does the run once as soon as it is back. false: it skips that run, for work that is useless later.',
  type: 'boolean',
};

export const ROUTINE_TOOLS = [
  tool(
    'list_routines',
    'Your routines: work you start by the clock, and how it went lately. In a channel, those of the channel.',
    {},
  ),
  tool(
    'create_routine',
    'Do something later or again and again, when the owner asks for it ("every morning", "remind me on Friday"). Each run starts in a thread of its own, or goes to the lead of the channel when you are asked in one. It sees only `task`, so write there everything it needs, with dates in full and not "tomorrow".',
    { title, task, schedule, until, catch_up },
    ['title', 'task', 'schedule'],
  ),
  tool(
    'update_routine',
    'Change one of your routines, or pause it with active false. Not during a run of its own: there, call routine_finished when it is no longer needed.',
    { id, title, task, schedule, until, catch_up, active: { type: 'boolean' } },
    ['id'],
  ),
  tool('delete_routine', 'Delete one of your routines, when the owner asks for it.', { id }, [
    'id',
  ]),
  tool(
    'routine_nothing_new',
    'Only in a run of a routine: there is nothing the owner needs to hear. The run ends quietly.',
    {},
  ),
  tool(
    'routine_finished',
    'Only in a run of a routine whose task says when it ends, such as "until the parcel is here", and that has happened: it never runs again. Not because this run is done: the next one starts by itself. Write your answer as usual.',
    {
      until_words: {
        type: 'string',
        maxLength: 300,
        description: 'The words of the task that say when it ends, copied exactly.',
      },
    },
    ['until_words'],
  ),
  tool(
    'routine_failed',
    'Only in a run of a routine: the work could not be done. Give the reason in one sentence.',
    { reason: { type: 'string', maxLength: 500 } },
    ['reason'],
  ),
];
export const ROUTINE_TOOL_NAMES = new Set(ROUTINE_TOOLS.map((t) => t.name));

const botSchedule = scheduleShape
  .refine(
    (s) => s.kind !== 'every' || s.minutes >= BOT_EVERY_MINUTES,
    `At most every ${BOT_EVERY_MINUTES} minutes`,
  )
  .refine((s) => s.kind !== 'web', 'Only the owner can let a routine start from outside');
const createArgs = z
  .object({
    title: titleShape,
    task: taskShape,
    schedule: botSchedule,
    until: endShape.optional(),
    catch_up: z.boolean().optional(),
  })
  .strict();
const updateArgs = createArgs.partial().extend({
  id: z.number().int().positive(),
  active: z.boolean().optional(),
});
const idArgs = z.object({ id: z.number().int().positive() }).strict();
const finishedArgs = z.object({ until_words: z.string().trim().min(1).max(300) }).strict();
const failedArgs = z.object({ reason: z.string().trim().min(1).max(500) }).strict();

export function callRoutineTool(
  routines: RoutineService,
  sessionId: number,
  name: string,
  args: Record<string, unknown>,
): unknown {
  switch (name) {
    case 'list_routines':
      return routines.ofBot(sessionId);
    case 'create_routine': {
      const { until: endsAt, catch_up: catchUp, ...input } = createArgs.parse(args);
      return routines.createAsBot(sessionId, { ...input, endsAt, catchUp });
    }
    case 'update_routine': {
      const { id: routine, until: endsAt, catch_up: catchUp, ...patch } = updateArgs.parse(args);
      return routines.updateAsBot(sessionId, routine, {
        ...patch,
        ...(endsAt === undefined ? {} : { endsAt }),
        ...(catchUp === undefined ? {} : { catchUp }),
      });
    }
    case 'delete_routine':
      return routines.removeAsBot(sessionId, idArgs.parse(args).id);
    case 'routine_nothing_new':
      return routines.report(sessionId, null);
    case 'routine_finished':
      return routines.finish(sessionId, finishedArgs.parse(args).until_words);
    case 'routine_failed':
      return routines.report(sessionId, failedArgs.parse(args).reason);
    default:
      throw new Error(`Unknown tool ${name}`);
  }
}
