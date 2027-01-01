import type { Context, Hono } from 'hono';
import { z } from 'zod';
import { type KeyAsk, VARIABLE } from '../../shared/vault.js';
import type { Db } from '../db.js';
import { LAN_HEADER, REMOTE_HEADER } from '../fromOutside.js';
import { TeamError, type TeamService } from '../team/service.js';
import { visibleLine } from '../toolServers/shapes.js';
import { steers, type VaultKeys } from './keys.js';

/** A bot asks for a key it lacks, and the owner types it into the vault's own form, never into the chat. */
export const KEY_ASK_TOOL = {
  name: 'ask_for_key',
  description:
    'Ask the owner for an API key, token or other secret that a service needs and you do not have. The owner gets a protected form, and you get the key as an environment variable. Never ask the owner to paste one into the chat or into a file. Calling it again replaces what you asked for. For signing in to a website use the browser instead.',
  inputSchema: {
    type: 'object',
    properties: {
      service: { type: 'string', maxLength: 60, description: 'What it is for: "Stripe test"' },
      variable: {
        type: 'string',
        maxLength: 64,
        description: 'The environment variable you will read, as the guide of the service names it',
      },
      why: {
        type: 'string',
        maxLength: 200,
        description: 'One line for the owner: what you do with it, and the least rights it needs',
      },
    },
    required: ['service', 'variable', 'why'],
    additionalProperties: false,
  },
};

const askArgs = z
  .object({
    service: visibleLine(60),
    variable: z.string().trim().regex(VARIABLE, 'Use capital letters, digits and _'),
    why: visibleLine(200),
  })
  .strict();

export function keyAskOf(db: Db, threadId: number): KeyAsk | null {
  return (
    (db
      .prepare('SELECT name, variable, why FROM team_key_asks WHERE thread_id = ?')
      .get(threadId) as KeyAsk | undefined) ?? null
  );
}

const drop = (db: Db, threadId: number) =>
  void db.prepare('DELETE FROM team_key_asks WHERE thread_id = ?').run(threadId);

export function callKeyAskTool(
  db: Db,
  team: TeamService,
  keys: VaultKeys,
  sessionId: number,
  args: unknown,
): string {
  const { agent, thread } = team.callerThread(sessionId);
  if (thread.room_id !== null)
    throw new Error('Not in a channel. Say in your answer which key is missing.');
  if (team.beganOutside(sessionId))
    throw new Error('This work came from outside. Say in your answer which key is missing.');
  const parsed = askArgs.safeParse(args ?? {});
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new Error(`${issue?.path.join('.') || 'It'}: ${issue?.message ?? 'Not valid'}`);
  }
  const { service, variable, why } = parsed.data;
  if (steers(variable))
    throw new Error(
      `${variable} steers the computer, this app or your own AI tool. Say in your answer what is missing.`,
    );
  if (keys.has(agent.project_id, agent.id, variable))
    return `The owner gave you ${variable} already. When it is not in your environment, end your turn: you have it from the next message on. When the service refuses it, say so in your answer.`;
  db.prepare(
    'INSERT OR REPLACE INTO team_key_asks (thread_id, name, variable, why) VALUES (?, ?, ?, ?)',
  ).run(thread.id, service, variable, why);
  return 'The owner sees under this conversation what you ask for, with a button to fill it in. Say in one sentence that you wait for it, and end your turn. A message comes when it is there.';
}

export function registerKeyAskRoutes(app: Hono, db: Db, team: TeamService, keys: VaultKeys): void {
  const thread = (c: Context) => {
    const found = team.store.thread(Number(c.req.param('id')));
    if (!found) throw new TeamError(404, 'Thread not found');
    return found;
  };
  app.delete('/team/threads/:id/key-ask', (c) => {
    drop(db, thread(c).id);
    return c.body(null, 204);
  });
  /** The owner saved it in the vault. The bot hears its variable only. */
  app.post('/team/threads/:id/key-ask/saved', (c) => {
    if (c.req.header(LAN_HEADER) || c.req.header(REMOTE_HEADER))
      throw new TeamError(403, 'The vault opens only on the computer that runs ProjectBot');
    const { id, agent_id } = thread(c);
    const ask = keyAskOf(db, id);
    if (!ask) throw new TeamError(404, 'The bot does not ask for a key any more');
    const bot = team.store.agent(agent_id)!;
    if (!keys.has(bot.project_id, bot.id, ask.variable))
      throw new TeamError(
        409,
        `${bot.name} waits for ${ask.variable}. No key with this variable is ticked for it`,
      );
    drop(db, id);
    team.sendAsOwner(
      id,
      `I saved the key you asked for. It is in your environment as ${ask.variable}. Please go on.`,
    );
    return c.body(null, 204);
  });
}
