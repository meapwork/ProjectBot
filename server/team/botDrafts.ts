import type { Context, Hono } from 'hono';
import { z } from 'zod';
import type { BotDraft } from '../../shared/team.js';
import type { Db } from '../db.js';
import { visibleLine } from '../toolServers/shapes.js';
import { TeamError, type TeamService } from './service.js';

export const BOT_DRAFT_TOOL = {
  name: 'suggest_bot',
  description:
    'Suggest a new bot for this project (kind "new") or a change to your own name, role or instructions (kind "edit"), when the owner asks for it. Nothing changes until the owner opens the form and presses Create bot or Save. You cannot change permissions or other bots. Calling it again replaces your suggestion.',
  inputSchema: {
    type: 'object',
    properties: {
      kind: { enum: ['new', 'edit'] },
      name: { type: 'string', maxLength: 40 },
      title: { type: 'string', maxLength: 40 },
      instructions: { type: 'string', maxLength: 8000 },
      readsOnly: {
        type: 'boolean',
        description: 'Only for kind "new": start the new bot as read-only.',
      },
    },
    required: ['kind'],
    additionalProperties: false,
  },
};

const optionalTitle = z.union([z.string().trim().length(0), visibleLine(40)]);
const instructions = z.string().trim().max(8_000);

const newSchema = z
  .object({
    kind: z.literal('new'),
    name: visibleLine(40),
    title: optionalTitle.default(''),
    instructions: instructions.default(''),
    readsOnly: z.boolean().default(false),
  })
  .strict();

const editSchema = z
  .object({
    kind: z.literal('edit'),
    name: visibleLine(40).optional(),
    title: optionalTitle.optional(),
    instructions: instructions.optional(),
  })
  .strict();

const draftArgs = z.discriminatedUnion('kind', [newSchema, editSchema]);

interface DraftRow {
  kind: 'new' | 'edit';
  name: string;
  title: string;
  instructions: string;
  reads_only: number;
}

const draftQuery = new WeakMap<Db, ReturnType<Db['prepare']>>();

export function botDraftOf(db: Db, threadId: number): BotDraft | null {
  let query = draftQuery.get(db);
  if (!query)
    draftQuery.set(
      db,
      (query = db.prepare(
        'SELECT kind, name, title, instructions, reads_only FROM team_bot_drafts WHERE thread_id = ?',
      )),
    );
  const row = query.get(threadId) as DraftRow | undefined;
  if (!row) return null;
  return {
    kind: row.kind,
    name: row.name,
    title: row.title,
    instructions: row.instructions,
    readsOnly: row.reads_only === 1,
  };
}

export function callBotDraftTool(
  db: Db,
  team: TeamService,
  sessionId: number,
  args: unknown,
): string {
  const { agent, thread } = team.callerThread(sessionId);
  const m = team.store.inFlight(thread.id);
  const byOwner = m?.kind === 'request' && m.from_name === null && !m.routine && !m.app_id;
  if (!byOwner || thread.room_id !== null || team.beganOutside(sessionId))
    throw new Error(
      'Only suggest a bot or a change when the owner asks you directly in your chat.',
    );
  const parsed = draftArgs.safeParse(args ?? {});
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path.join('.') || 'It';
    throw new Error(`${where}: ${issue?.message ?? 'Invalid suggestion'}`);
  }
  const data = parsed.data;
  let draft: BotDraft;
  if (data.kind === 'edit') {
    if (data.name === undefined && data.title === undefined && data.instructions === undefined)
      throw new Error('Say what to change: name, title, or instructions.');
    draft = {
      kind: 'edit',
      name: data.name ?? agent.name,
      title: data.title ?? agent.title,
      instructions: data.instructions ?? agent.instructions,
      readsOnly: false,
    };
  } else {
    draft = {
      kind: 'new',
      name: data.name,
      title: data.title,
      instructions: data.instructions,
      readsOnly: data.readsOnly,
    };
  }
  db.prepare(
    `INSERT OR REPLACE INTO team_bot_drafts (thread_id, kind, name, title, instructions, reads_only)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    thread.id,
    draft.kind,
    draft.name,
    draft.title,
    draft.instructions,
    draft.readsOnly ? 1 : 0,
  );
  return 'The owner sees your suggestion under this conversation, with a button to review it in the form. Nothing has changed yet. Say in one sentence what you suggested.';
}

export function registerBotDraftRoutes(app: Hono, db: Db, team: TeamService): void {
  const thread = (c: Context) => {
    const id = Number(c.req.param('id'));
    if (!team.store.thread(id)) throw new TeamError(404, 'Thread not found');
    return id;
  };
  app.get('/team/threads/:id/bot-draft', (c) => {
    const found = botDraftOf(db, thread(c));
    if (!found) throw new TeamError(404, 'There is no suggestion');
    return c.json(found);
  });
  app.delete('/team/threads/:id/bot-draft', (c) => {
    db.prepare('DELETE FROM team_bot_drafts WHERE thread_id = ?').run(thread(c));
    return c.body(null, 204);
  });
}
