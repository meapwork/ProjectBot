// The tools agents use to call a specialist. The caller's session and project come from its
// grant, never from the arguments.

import { z } from 'zod';
import type { SpecialistRun } from '../../shared/specialists.js';
import { SPECIALIST_TASK_MAX } from '../../shared/specialists.js';
import { STOPPED_BY_OWNER, type SpecialistService } from './service.js';

const MAX_WAIT_SECONDS = 50;

const waitSeconds = {
  type: 'integer',
  minimum: 0,
  maximum: MAX_WAIT_SECONDS,
  description: 'Wait this long for the answer before returning.',
};
const runId = { type: 'integer', minimum: 1 };

const schema = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object' as const,
  properties,
  required,
  additionalProperties: false,
});

export const SPECIALIST_TOOLS = [
  {
    name: 'list_subagents',
    description:
      'List the subagents you can call: what each is for, whether it may edit files, and which model would run now.',
    inputSchema: schema({}),
  },
  {
    name: 'run_subagent',
    description:
      'Give one task to a subagent. It sees nothing of your conversation, so put everything it needs in the task: context, file paths, what to return. Returns a runId at once, and it works on by itself. For several at the same time, start them all first. Then get each answer with check_subagent and waitSeconds.',
    inputSchema: schema(
      {
        name: { type: 'string' },
        task: { type: 'string', maxLength: SPECIALIST_TASK_MAX },
      },
      ['name', 'task'],
    ),
  },
  {
    name: 'check_subagent',
    description:
      'Get the status and answer of a subagent run. With waitSeconds it returns as soon as the run is over; call it again while it still works.',
    inputSchema: schema({ runId, waitSeconds }, ['runId']),
  },
  {
    name: 'cancel_subagent',
    description: 'Stop a subagent run.',
    inputSchema: schema({ runId }, ['runId']),
  },
];

const wait = z.number().min(0).optional().default(0);
const id = z.number().int().positive();

function parse<T extends z.ZodType>(shape: T, args: unknown): z.infer<T> {
  const result = shape.safeParse(args ?? {});
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new Error(`Invalid ${issue?.path.join('.') || 'arguments'}: ${issue?.message}`);
  }
  return result.data;
}

const summary = (run: SpecialistRun) => ({
  runId: run.id,
  status: run.status,
  ...(run.answer !== null ? { answer: run.answer } : {}),
  ...(run.files.length ? { files: run.files } : {}),
  ...(run.error === STOPPED_BY_OWNER
    ? { error: 'The owner stopped it. Do not start it again unless the owner asks for it.' }
    : run.error
      ? { error: run.error }
      : {}),
});

/** Throws an Error with a message for the agent. */
export async function callSpecialistTool(
  service: SpecialistService,
  caller: {
    sessionId: number | null;
    projectId: number | null;
    readsOnly?: boolean;
    toolsBot?: number | null;
  },
  name: string,
  args: unknown,
): Promise<unknown> {
  const { sessionId, projectId } = caller;
  if (projectId === null) throw new Error('Subagents need a project, and this session has none');
  const ownRun = (runNumber: number) => {
    const run = service.getRun(runNumber);
    // Another project's run looks the same as a missing one.
    if (run.projectId !== projectId) throw new Error('Run not found');
    return run;
  };

  if (name === 'list_subagents') {
    return {
      subagents: service.list(projectId).map((definition) => {
        const view = service.view(definition);
        const next = view.nextTarget === null ? null : view.targets[view.nextTarget]!;
        const held = view.targets.flatMap((t, i) =>
          view.holds[i] ? [{ target: label(t), ...view.holds[i] }] : [],
        );
        return {
          name: view.name,
          purpose: view.purpose,
          access: view.access,
          runsOn: next ? label(next) : null,
          ...(held.length ? { held } : {}),
        };
      }),
    };
  }
  if (name === 'run_subagent') {
    const input = parse(z.object({ name: z.string(), task: z.string() }), args);
    const wanted = input.name.trim().toLowerCase();
    const definition = service.list(projectId).find((s) => s.name.toLowerCase() === wanted);
    if (!definition) throw new Error(`No subagent named "${input.name}". See list_subagents.`);
    if (caller.readsOnly && definition.access === 'edit')
      throw new Error(`You may only read, and ${definition.name} may change files.`);
    const run = service.run({
      specialistId: definition.id,
      projectId,
      sessionId,
      task: input.task,
      toolsBot: caller.toolsBot ?? null,
    });
    const left = await service.toolsLeftOut(run.id);
    return {
      // Waiting here would keep the next one from starting: Claude Code makes such calls one by one.
      ...summary(service.getRun(run.id)),
      ...(left.length
        ? {
            note: `It works without ${left.join(' and ')}: a subagent gets only connected tools that you have in this work.`,
          }
        : {}),
    };
  }
  if (name === 'check_subagent') {
    const input = parse(z.object({ runId: id, waitSeconds: wait }), args);
    ownRun(input.runId);
    return summary(await service.wait(input.runId, Math.min(input.waitSeconds, MAX_WAIT_SECONDS)));
  }
  if (name === 'cancel_subagent') {
    const input = parse(z.object({ runId: id }), args);
    ownRun(input.runId);
    return summary(service.cancel(input.runId));
  }
  throw new Error(`Unknown tool: ${name}`);
}

function label(t: { providerId: string; model: string | null; reasoningEffort: string | null }) {
  return [t.providerId, t.model, t.reasoningEffort].filter(Boolean).join(' ');
}
