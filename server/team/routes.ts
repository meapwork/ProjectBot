import { readFileSync } from 'node:fs';
import { attachmentHeader } from '../fileDownload.js';
import { providerStatuses } from '../agents/providers.js';
import { newBotModel, setNewBotModel } from './newBots.js';
import { LAN_HEADER, REMOTE_HEADER } from '../fromOutside.js';
import type { Context, Hono } from 'hono';
import { z } from 'zod';
import { MAX_FILES } from '../../shared/messageFiles.js';
import { MAX_MEMBERS } from '../../shared/rooms.js';
import {
  type BotRules,
  COMPACT_CHOICES,
  MAX_BACKUPS,
  type Past,
  TEAM_PROVIDERS,
} from '../../shared/team.js';
import { siteName } from '../browser/sites.js';
import type { Db } from '../db.js';
import { getProjectRow } from '../store.js';
import type { FollowUps } from './followUps.js';
import { BODY_CHARS, TeamError, type TeamService } from './service.js';

const line = (max: number) => z.string().trim().max(max);
export const target = z
  .object({
    providerId: z.enum(TEAM_PROVIDERS as [string, ...string[]]),
    model: line(160).min(1).nullable().default(null),
    reasoningEffort: line(32).min(1).nullable().default(null),
    accountId: z.number().int().nonnegative().nullable().default(null),
  })
  .strict();
/** The apps of this computer are opened up to a bot only by somebody who sits at it. */
function onlyHere(c: Context, rules: BotRules, before: BotRules): void {
  const far = { off: 0, ask: 1, on: 2 };
  const opens = far[rules.desktop] > far[before.desktop];
  // Without the questions before serious presses, a yes to an app is a yes to everything in it.
  const loosens = rules.desktop === 'ask' && rules.serious === 'free' && before.serious !== 'free';
  if (!opens && !loosens) return;
  if (c.req.header(LAN_HEADER) || c.req.header(REMOTE_HEADER))
    throw new TeamError(
      403,
      'Change what a bot may do in the apps of this computer only on the computer that runs ProjectBot',
    );
}
const profileBody = z.object({ name: line(40).trim().min(1, 'Give it a name') }).strict();
const rulesBody = z
  .object({
    work: z.enum(['tool', 'read', 'edit', 'auto']).default('tool'),
    talksTo: z.union([z.literal('all'), z.array(z.number().int().positive()).max(200)]),
    context: z.enum(['message', 'recent']),
    mayRead: z.boolean(),
    confirm: z.boolean(),
    maxHops: z.number().int().min(1).max(30),
    perHour: z.number().int().min(1).max(200),
    browser: z.enum(['any', 'listed', 'off']).default('any'),
    signIns: z.union([z.enum(['project', 'own']), z.number().int().positive()]).default('project'),
    serious: z.enum(['ask', 'free']).default('ask'),
    desktop: z.enum(['off', 'ask', 'on']).default('off'),
    sites: z
      .array(z.string().max(300))
      .max(100)
      .default([])
      .transform((all, ctx) => {
        const names = all.map((text) => ({ text, name: siteName(text) }));
        for (const { text } of names.filter((n) => !n.name))
          ctx.addIssue({
            code: 'custom',
            message: `“${text}” is not a website, such as example.com`,
          });
        return [...new Set(names.flatMap((n) => n.name ?? []))];
      }),
  })
  .strict();
const moveBody = z.object({ by: z.enum(['up', 'down']) }).strict();
const placeBody = z.object({ place: z.enum(['pinned', 'hidden']).nullable() }).strict();
const folderBody = z
  .object({
    folder: z
      .string()
      .trim()
      .max(60)
      .regex(/^[^\r\n\t]*$/),
  })
  .strict();
const compactBody = z
  .object({
    at: z
      .number()
      .refine((n) => COMPACT_CHOICES.includes(n))
      .nullable(),
  })
  .strict();
const releaseBody = z.object({ allow: z.boolean() }).strict();
const agentBody = z
  .object({
    name: line(40).min(1, 'Give the agent a name'),
    title: line(40).default(''),
    instructions: line(8_000).default(''),
    targets: z
      .array(target)
      .min(1)
      .max(1 + MAX_BACKUPS),
    switchAtPercent: z.number().int().min(1).max(50).nullable().default(null),
    rules: rulesBody.nullable().default(null),
  })
  .strict();
const copyBody = z
  .object({ projects: z.array(z.number().int().positive()).min(1).max(200) })
  .strict();
const title = line(60)
  .min(1)
  .refine((t) => !t.includes('/'), 'A thread title cannot contain "/"');
const threadBody = z.object({ title: title.optional() }).strict();
const askBody = z.object({
  ask: z.string().min(1).max(200),
  allow: z.boolean(),
  answers: z.record(z.string().max(2000), z.string().max(4000)).optional(),
});
const terminalBody = z.object({ on: z.boolean() });
const threadPatch = z
  .object({ title, archived: z.boolean(), model: target.nullable() })
  .partial()
  .strict();
const files = z
  .array(
    z
      .object({
        name: z.string().min(1).max(200),
        type: z.string(),
        data: z.string(),
        kept: z.string().max(200).optional(),
      })
      .refine((f) => f.kept || f.data, 'A file is empty'),
  )
  .max(MAX_FILES)
  .optional();
const messageBody = z.object({ text: z.string().max(BODY_CHARS), files }).strict();
const sendBody = messageBody.extend({ now: z.boolean().default(false) }).strict();
const roomBody = z
  .object({
    name: z.string().trim().min(1).max(60),
    purpose: z.string().trim().max(2000).default(''),
    members: z.array(z.number().int().positive()).max(MAX_MEMBERS),
    leadId: z.number().int().positive(),
  })
  .strict();
const postBody = z
  .object({
    text: z.string().max(BODY_CHARS),
    files,
    to: z.array(z.number().int().positive()).min(1).max(MAX_MEMBERS).optional(),
  })
  .strict();
const hideBody = z.object({ key: z.string().min(1).max(200) }).strict();
const fromSessionBody = z.object({
  sessionId: z.number().int().positive(),
  name: z.string().trim().min(1).max(60),
});
const adoptBody = z.object({ sessionId: z.number().int().positive(), title: title.optional() });

/** /team, /projects/:id/team, /team/agents, /team/threads, /team/messages. */
export function registerTeamRoutes(
  app: Hono,
  db: Db,
  team: TeamService,
  followUps?: FollowUps,
): void {
  const id = (c: Context) => {
    const value = Number(c.req.param('id'));
    if (!Number.isInteger(value) || value < 1) throw new TeamError(400, 'Invalid id');
    return value;
  };
  const project = (c: Context) => {
    const value = id(c);
    if (!getProjectRow(db, value)) throw new TeamError(404, 'Project not found');
    return value;
  };
  const past = (c: Context): Past | null => {
    const from = Number(c.req.query('from'));
    const more = Number(c.req.query('more') ?? 0);
    return Number.isInteger(from) && from > 0
      ? { from, more: Number.isInteger(more) ? Math.min(Math.max(more, 0), 500) : 0 }
      : null;
  };
  const read = async <T extends z.ZodType>(c: Context, schema: T): Promise<z.output<T>> => {
    const parsed = schema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      throw new TeamError(400, parsed.error.issues[0]?.message ?? 'Invalid request');
    return parsed.data;
  };
  const route =
    (handler: (c: Context) => unknown, status: 200 | 201 = 200) =>
    async (c: Context) => {
      try {
        return c.json((await handler(c)) ?? { ok: true }, status);
      } catch (e) {
        const code = (e as { status?: number }).status;
        if (code === 400 || code === 404 || code === 409)
          return c.json({ error: (e as Error).message }, code);
        throw e;
      }
    };

  app.get(
    '/team/search',
    route((c) => team.search((c.req.query('q') ?? '').slice(0, 200))),
  );
  app.get(
    '/team/agents/:id/library',
    route((c) => team.library(id(c))),
  );
  const tool = (c: Context) => {
    const id = c.req.param('tool')!;
    if (!TEAM_PROVIDERS.includes(id)) throw new TeamError(404, 'No such AI tool');
    return id;
  };
  const newBots = async () =>
    newBotModel(
      team.store.db,
      (await providerStatuses()).filter((p) => p.available).map((p) => p.id),
    );
  app.get('/team/new-bot-model', route(newBots));
  app.put(
    '/team/new-bot-model',
    route(async (c) => {
      setNewBotModel(team.store.db, await read(c, target));
      return newBots();
    }),
  );
  app.get(
    '/team/tools/:tool/compact',
    route((c) => team.compactAt(tool(c))),
  );
  app.put(
    '/team/tools/:tool/compact',
    route(async (c) => team.setCompactAt(tool(c), (await read(c, compactBody)).at)),
  );
  app.post(
    '/team/tools/:tool/restart',
    route((c) => {
      if (c.req.header(LAN_HEADER) || c.req.header(REMOTE_HEADER))
        throw new TeamError(403, 'Only on the computer that runs ProjectBot');
      return team.restartTool(tool(c));
    }),
  );
  app.get(
    '/team/waiting',
    route((c) => ({
      ...team.waiting(),
      open: followUps?.leftOpen() ?? [],
      // Settings answers about them on this computer only, and it names a folder.
      ...(c.req.header(LAN_HEADER) || c.req.header(REMOTE_HEADER)
        ? {}
        : { backups: team.backups?.trouble() ?? null, browsers: team.newBrowsers?.() ?? [] }),
    })),
  );
  app.get(
    '/team',
    route(() => team.teams()),
  );
  app.get(
    '/projects/:id/team',
    route((c) => team.team(project(c))),
  );
  app.get(
    '/projects/:id/team/follow-ups',
    route(
      (c) =>
        followUps?.list(project(c), Number(c.req.query('thread')) || null) ?? {
          items: [],
          more: false,
        },
    ),
  );
  app.post(
    '/projects/:id/team/follow-ups/hide',
    route(async (c) => followUps?.hide(project(c), (await read(c, hideBody)).key)),
  );
  app.get(
    '/projects/:id/team/exchanges',
    route((c) => team.exchanges(project(c))),
  );
  app.get(
    '/projects/:id/team/rules',
    route((c) => team.rules(project(c))),
  );
  app.put(
    '/projects/:id/team/rules',
    route(async (c) => {
      const rules = await read(c, rulesBody);
      onlyHere(c, rules, team.rules(project(c)));
      return team.setRules(project(c), rules);
    }),
  );
  app.get(
    '/projects/:id/browser-profiles',
    route((c) => team.sharedBrowsers(project(c))),
  );
  app.post(
    '/projects/:id/browser-profiles',
    route(async (c) => team.addBrowserProfile(project(c), (await read(c, profileBody)).name), 201),
  );
  app.delete(
    '/projects/:id/browser-profiles/:profile',
    route((c) => {
      // As with a single sign-in: here, or by an owner who signed in from afar.
      if (c.req.header(LAN_HEADER) && !c.req.header(REMOTE_HEADER))
        throw new TeamError(403, 'Only on the computer that runs ProjectBot');
      return team.removeBrowserProfile(project(c), Number(c.req.param('profile')));
    }),
  );
  app.post(
    '/team/messages/:id/release',
    route(async (c) => team.release(id(c), (await read(c, releaseBody)).allow)),
  );
  app.post(
    '/projects/:id/team/agents',
    route(async (c) => {
      const body = await read(c, agentBody);
      const rules = team.rules(project(c));
      onlyHere(c, body.rules ?? rules, rules);
      return team.createAgent(project(c), body);
    }, 201),
  );
  app.put(
    '/team/agents/:id',
    route(async (c) => {
      const body = await read(c, agentBody);
      // Without rules of its own it gets those of the project.
      onlyHere(c, body.rules ?? team.rulesOfItsProject(id(c)), team.rulesOfAgent(id(c)));
      return team.updateAgent(id(c), body);
    }),
  );
  app.put(
    '/team/agents/:id/place',
    route(async (c) => team.setPlace(id(c), (await read(c, placeBody)).place)),
  );
  app.post(
    '/team/agents/:id/move',
    route(async (c) => team.moveAgent(id(c), (await read(c, moveBody)).by)),
  );
  app.put(
    '/team/agents/:id/folder',
    route(async (c) => team.setFolder(id(c), (await read(c, folderBody)).folder)),
  );
  app.delete(
    '/team/agents/:id',
    route((c) => team.deleteAgent(id(c))),
  );
  app.post(
    '/team/agents/:id/copy',
    route(async (c) => team.copyAgent(id(c), (await read(c, copyBody)).projects), 201),
  );
  app.post(
    '/team/agents/:id/threads',
    route(async (c) => team.createThread(id(c), (await read(c, threadBody)).title), 201),
  );
  app.post(
    '/projects/:id/team/from-session',
    route(async (c) => {
      const { sessionId, name } = await read(c, fromSessionBody);
      return team.botFromSession(project(c), sessionId, name);
    }, 201),
  );
  app.post(
    '/team/agents/:id/adopt',
    route(async (c) => {
      const { sessionId, title: name } = await read(c, adoptBody);
      return team.adoptSession(id(c), sessionId, name);
    }, 201),
  );

  app.get(
    '/projects/:id/rooms',
    route((c) => team.rooms.list(project(c))),
  );
  app.post(
    '/projects/:id/rooms',
    route(async (c) => team.rooms.create(project(c), await read(c, roomBody)), 201),
  );
  app.put(
    '/team/rooms/:id',
    route(async (c) => team.rooms.update(id(c), await read(c, roomBody))),
  );
  app.delete(
    '/team/rooms/:id',
    route((c) => team.rooms.remove(id(c))),
  );
  app.get(
    '/team/rooms/:id/posts',
    route((c) => team.rooms.posts(id(c), past(c))),
  );
  app.post(
    '/team/rooms/:id/posts',
    route(async (c) => {
      const { text, to, files } = await read(c, postBody);
      team.rooms.send(id(c), text, to, files);
    }, 201),
  );
  app.post(
    '/team/rooms/:id/read',
    route((c) => team.rooms.markRead(id(c))),
  );
  app.post(
    '/team/rooms/:id/stop',
    route((c) => team.rooms.stop(id(c))),
  );

  app.get(
    '/team/threads/:id/messages',
    route(async (c) => {
      await team.readFill(id(c));
      return team.history(id(c), past(c));
    }),
  );
  app.post(
    '/team/threads/:id/messages',
    route(async (c) => {
      const { text, files, now } = await read(c, sendBody);
      const sent = team.sendAsOwner(id(c), text, files);
      return now ? team.now(sent.id) : sent;
    }, 201),
  );
  app.post(
    '/team/messages/:id/branch',
    route((c) => team.branch(id(c)), 201),
  );
  app.post(
    '/team/messages/:id/edit',
    route((c) => team.edit(id(c)), 201),
  );
  app.delete(
    '/team/messages/:id',
    route(async (c) => {
      await team.removeMessage(id(c));
      return { ok: true };
    }),
  );
  app.get(
    '/team/messages/:id/steps',
    route((c) => team.stepsOf(id(c))),
  );
  app.get(
    '/team/messages/:id/changes',
    route((c) => team.changesOf(id(c))),
  );
  for (const kind of ['threads', 'rooms'] as const)
    app.get(`/team/${kind}/:id/save`, (c) => {
      try {
        const { name, text } = team.save(kind, id(c));
        return c.body(text, 200, {
          'Content-Type': 'text/markdown; charset=utf-8',
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'no-store',
          'Content-Disposition': attachmentHeader(name),
        });
      } catch (e) {
        if (e instanceof TeamError) return c.json({ error: e.message }, e.status);
        throw e;
      }
    });
  app.get('/team/files/:file', (c) => {
    try {
      if (!team.files) throw new TeamError(404, 'That file is gone');
      const { path: file, picture } = team.files.find(c.req.param('file'));
      // Only a picture is shown. Anything else could run as a page of this app, so it is saved.
      const name = (c.req.query('name') ?? 'file').slice(0, 200);
      return c.body(readFileSync(file), 200, {
        'Content-Type': picture ?? 'application/octet-stream',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "sandbox; default-src 'none'",
        'Cache-Control': 'private, max-age=31536000, immutable',
        ...(picture ? {} : { 'Content-Disposition': attachmentHeader(name) }),
      });
    } catch (e) {
      if (e instanceof TeamError) return c.json({ error: e.message }, e.status);
      throw e;
    }
  });
  app.patch(
    '/team/threads/:id',
    route(async (c) => {
      const patch = await read(c, threadPatch);
      if (patch.title !== undefined) team.renameThread(id(c), patch.title);
      if (patch.model !== undefined) team.chooseModel(id(c), patch.model);
      if (patch.archived !== undefined) team.archiveThread(id(c), patch.archived);
    }),
  );
  app.post(
    '/team/threads/:id/read',
    route((c) => team.markRead(id(c))),
  );
  app.post(
    '/team/threads/:id/start',
    route((c) => team.openSession(id(c))),
  );
  app.post(
    '/team/threads/:id/asks',
    route(async (c) => {
      const { ask, ...answer } = await read(c, askBody);
      return team.answerAsk(id(c), ask, answer);
    }),
  );
  app.post('/team/threads/:id/ready', (c) => {
    // Nobody waits for it.
    void team.getReady(id(c)).catch(() => undefined);
    return c.body(null, 204);
  });
  app.post(
    '/team/threads/:id/stop',
    route((c) => team.stopTurn(id(c))),
  );
  app.post(
    '/team/threads/:id/terminal',
    route(async (c) => team.setTerminal(id(c), (await read(c, terminalBody)).on)),
  );
  app.post(
    '/team/threads/:id/compact',
    route((c) => team.compact(id(c))),
  );
  app.post(
    '/team/threads/:id/fresh',
    route((c) => team.startFresh(id(c))),
  );

  app.post(
    '/team/messages/:id/now',
    route((c) => team.now(id(c))),
  );
  app.post(
    '/team/messages/:id/cancel',
    route((c) => team.cancel(id(c))),
  );
  app.post(
    '/team/messages/:id/retry',
    route((c) => team.retry(id(c))),
  );
  app.post(
    '/team/messages/:id/new-thread',
    route((c) => team.moveToNewThread(id(c))),
  );
}
