import { readFileSync } from 'node:fs';
import { attachmentHeader } from '../fileDownload.js';
import { VALID_EFFORT, VALID_MODEL_ID } from '../agents/providers.js';
import {
  allDefaults,
  installedTools,
  newBotModel,
  projectDefaults,
  setGlobalDefaults,
  setNewBotModel,
  setProjectDefaults,
} from './newBots.js';
import { LAN_HEADER, REMOTE_HEADER } from '../fromOutside.js';
import type { Context, Hono } from 'hono';
import { z } from 'zod';
import { MAX_FILES } from '../../shared/messageFiles.js';
import { MAX_MEMBERS } from '../../shared/rooms.js';
import {
  type BotRules,
  BROWSER_MODES,
  COMPACT_CHOICES,
  MAX_BACKUPS,
  REACTIONS,
  repeatedModel,
  type Past,
  TEAM_PROVIDERS,
} from '../../shared/team.js';
import { siteName } from '../browser/sites.js';
import type { Db } from '../db.js';
import { commandRule } from './rules.js';
import { listProjectFolders } from '../store.js';
import { getProjectRow, listProjectNames } from '../store.js';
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
/** Full access and desktop access are turned on only by somebody who sits at this computer. */
function onlyHere(c: Context, rules: BotRules, before: BotRules): void {
  const far = { off: 0, ask: 1, on: 2 };
  const opens = far[rules.desktop] > far[before.desktop];
  // Without the questions before serious presses, a yes to an app is a yes to everything in it.
  const loosens = rules.desktop === 'ask' && rules.serious === 'free' && before.serious !== 'free';
  const full = rules.work === 'full' && before.work !== 'full';
  if (!opens && !loosens && !full) return;
  if (c.req.header(LAN_HEADER) || c.req.header(REMOTE_HEADER))
    throw new TeamError(
      403,
      full
        ? 'Turn on full access for a bot only on the computer that runs ProjectBot'
        : 'Change what a bot may do in the apps of this computer only on the computer that runs ProjectBot',
    );
}
const profileBody = z.object({ name: line(40).trim().min(1, 'Give it a name') }).strict();
const rulesBody = z
  .object({
    work: z.enum(['tool', 'read', 'edit', 'auto', 'full']).default('tool'),
    talksTo: z.union([z.literal('all'), z.array(z.number().int().positive()).max(200)]),
    context: z.enum(['message', 'recent']),
    mayRead: z.boolean(),
    confirm: z.boolean(),
    maxHops: z.number().int().min(1).max(30),
    perHour: z.number().int().min(1).max(200),
    browser: z.enum(['any', 'listed', 'off']).default('any'),
    signIns: z.union([z.enum(BROWSER_MODES), z.number().int().positive()]).default('project'),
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
const retryBody = z.object({ together: z.number().int().min(2).optional() }).strict();
const pinBody = z
  .object({
    messageId: z.number().int().positive(),
    part: z.enum(['body', 'answer']),
    pinned: z.boolean(),
  })
  .strict();
const agentBody = z
  .object({
    name: line(40).min(1, 'Give the agent a name'),
    title: line(40).default(''),
    instructions: line(8_000).default(''),
    avatar: z.number().int().min(0).max(11).nullable().optional(),
    avatarImage: z
      .string()
      .max(300_000)
      .regex(/^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/)
      .nullable()
      .optional(),
    color: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/)
      .transform((c) => c.toLowerCase())
      .nullable()
      .optional(),
    inheritModels: z.boolean().optional(),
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
const commandApproval = z
  .object({
    token: z.string().uuid(),
    allow: z.boolean(),
    remember: z.enum(['bot', 'project', 'global']).optional(),
  })
  .strict()
  .refine(({ allow, remember }) => allow || !remember, 'Only Allow can be saved here');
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
const chatReference = z
  .object({
    messageId: z.number().int().positive(),
    part: z.union([z.enum(['body', 'answer']), z.string().uuid()]),
  })
  .strict();
const reactionBody = chatReference.extend({ reaction: z.enum(REACTIONS).nullable() }).strict();
const unreadBody = z.object({ messageId: z.number().int().positive() }).strict();
const sendBody = messageBody
  .extend({
    now: z.boolean().default(false),
    requestId: z.string().uuid().toLowerCase().optional(),
    quote: chatReference.optional(),
  })
  .strict();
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
  app.get(
    '/team/agents/:id/pins',
    route((c) => {
      const value = c.req.query('before');
      const before = value === undefined ? null : Number(value);
      if (before !== null && (!Number.isSafeInteger(before) || before < 1))
        throw new TeamError(400, 'Invalid pin');
      return team.pins(id(c), before);
    }),
  );
  app.put(
    '/team/agents/:id/pins',
    route(async (c) => {
      const { messageId, part, pinned } = await read(c, pinBody);
      team.setPin(id(c), messageId, part, pinned);
    }),
  );
  const tool = (c: Context) => {
    const id = c.req.param('tool')!;
    if (!TEAM_PROVIDERS.includes(id)) throw new TeamError(404, 'No such AI tool');
    return id;
  };
  const commandSettings = (c: Context) => {
    if (c.req.header(LAN_HEADER) || c.req.header(REMOTE_HEADER))
      throw new TeamError(403, 'Only on the computer that runs ProjectBot');
    return {
      global: commandRule(db),
      projects: listProjectFolders(db).map(({ id }) => ({
        id,
        name: getProjectRow(db, id)!.name,
        rule: commandRule(db, id),
        bots: team.store
          .agents(id)
          .map((a) => ({ id: a.id, name: a.name, rule: commandRule(db, id, a.id) })),
      })),
    };
  };
  app.get('/team/command-settings', route(commandSettings));
  app.put(
    '/team/command-settings',
    route(async (c) => {
      if (c.req.header(LAN_HEADER) || c.req.header(REMOTE_HEADER))
        throw new TeamError(403, 'Only on the computer that runs ProjectBot');
      const { project, bot, rule } = await read(
        c,
        z
          .object({
            project: z.number().int().positive().optional(),
            bot: z.number().int().positive().optional(),
            rule: z.enum(['inherit', 'allow', 'ask']),
          })
          .strict(),
      );
      if (!project && (bot || rule === 'inherit')) throw new TeamError(400, 'Choose a project');
      if (project && !getProjectRow(db, project)) throw new TeamError(404, 'Project not found');
      if (bot && team.store.agent(bot)?.project_id !== project)
        throw new TeamError(404, 'Bot not found in this project');
      team.saveCommandRule(rule, project, bot);
      return commandSettings(c);
    }),
  );
  const newBots = async () => newBotModel(team.store.db, await installedTools());
  const defaultsView = async () =>
    allDefaults(team.store.db, listProjectNames(db), await installedTools());
  // A shared choice must also work in subagents, which pass both values on the command line.
  const sharedTarget = target.extend({
    model: line(160).regex(VALID_MODEL_ID, 'Invalid model ID').nullable().default(null),
    reasoningEffort: line(32).regex(VALID_EFFORT, 'Invalid effort').nullable().default(null),
  });
  const plan = z
    .object({
      targets: z
        .array(sharedTarget)
        .min(1)
        .max(1 + MAX_BACKUPS),
      switchAtPercent: z.number().int().min(1).max(50).nullable().default(null),
    })
    .strict()
    .refine((p) => !repeatedModel(p.targets), 'Choose a different backup model or effort.');
  const choice = z.union([sharedTarget, plan]);
  const globalDefaultsBody = z
    .object({
      bot: choice.optional(),
      subagent: choice.nullable().optional(),
      applyToAll: z.boolean().optional(),
    })
    .strict()
    .refine(
      (p) => !p.applyToAll || (p.bot && 'targets' in p.bot && p.subagent === undefined),
      'Choose one model list to apply to everyone.',
    );
  const projectDefaultsBody = z
    .object({ bot: choice.nullable().optional(), subagent: choice.nullable().optional() })
    .strict();
  app.get('/team/new-bot-model', route(newBots));
  app.put(
    '/team/new-bot-model',
    route(async (c) => {
      const input = await read(c, sharedTarget);
      const installed = await installedTools();
      setNewBotModel(team.store.db, input, installed);
      team.modelsChanged();
      return newBotModel(team.store.db, installed);
    }),
  );
  app.get('/team/defaults', route(defaultsView));
  app.put(
    '/team/defaults',
    route(async (c) => {
      const patch = await read(c, globalDefaultsBody);
      const installed = await installedTools();
      if (
        patch.applyToAll &&
        patch.bot &&
        'targets' in patch.bot &&
        !installed.includes(patch.bot.targets[0]!.providerId)
      )
        throw new TeamError(400, 'Choose an installed tool before applying to all.');
      setGlobalDefaults(team.store.db, patch, installed);
      if (patch.bot !== undefined) team.modelsChanged();
      return allDefaults(team.store.db, listProjectNames(db), installed);
    }),
  );
  app.get(
    '/projects/:id/team/defaults',
    route(async (c) => projectDefaults(team.store.db, project(c), await installedTools())),
  );
  app.put(
    '/projects/:id/team/defaults',
    route(async (c) => {
      const patch = await read(c, projectDefaultsBody);
      const installed = await installedTools();
      const pid = project(c);
      setProjectDefaults(team.store.db, pid, patch, installed);
      if (patch.bot !== undefined) team.modelsChanged({ projectId: pid });
      return projectDefaults(team.store.db, pid, installed);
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
        : {
            backups: team.backups?.trouble() ?? null,
            disk: team.diskTrouble?.() ?? null,
            browsers: team.newBrowsers?.() ?? [],
          }),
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
  const linkProject = (c: Context) => {
    if (c.req.header(LAN_HEADER) || c.req.header(REMOTE_HEADER))
      throw new TeamError(403, 'Change project links on the computer that runs ProjectBot.');
    return project(c);
  };
  const linkBot = z.number().int().positive().nullable();
  const linkBody = z
    .object({
      revision: z.string().length(64),
      links: z
        .array(
          z
            .object({
              agentId: linkBot,
              projectId: z.number().int().positive(),
              otherAgentId: linkBot,
            })
            .strict(),
        )
        .max(1000),
      rules: rulesBody,
    })
    .strict();
  app.get(
    '/projects/:id/team/links',
    route((c) => team.links.choices(linkProject(c))),
  );
  app.put(
    '/projects/:id/team/links',
    route(async (c) => {
      const here = linkProject(c);
      const { rules, ...changes } = await read(c, linkBody);
      team.setRules(here, rules, changes);
      return team.links.choices(here);
    }),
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
      const installed = body.inheritModels ? await installedTools() : undefined;
      const rules = team.rules(project(c));
      onlyHere(c, body.rules ?? rules, rules);
      return team.createAgent(project(c), body, installed);
    }, 201),
  );
  app.put(
    '/team/agents/:id',
    route(async (c) => {
      const body = await read(c, agentBody);
      const installed = body.inheritModels ? await installedTools() : undefined;
      // Without rules of its own it gets those of the project.
      onlyHere(c, body.rules ?? team.rulesOfItsProject(id(c)), team.rulesOfAgent(id(c)));
      return team.updateAgent(id(c), body, installed);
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
    route(
      async (c) =>
        team.copyAgent(id(c), (await read(c, copyBody)).projects, await installedTools()),
      201,
    ),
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
      const { text, files, now, requestId, quote } = await read(c, sendBody);
      return team.sendInChat(id(c), text, files, now, requestId, quote);
    }, 201),
  );
  app.put(
    '/team/threads/:id/reaction',
    route(async (c) => {
      const { reaction, ...ref } = await read(c, reactionBody);
      team.react(id(c), ref, reaction);
    }),
  );
  app.post(
    '/team/threads/:id/unread',
    route(async (c) => {
      const { messageId } = await read(c, unreadBody);
      team.markUnread(id(c), messageId);
    }),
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
    '/team/threads/:id/command-approval',
    route(async (c) => {
      if (c.req.header(LAN_HEADER) || c.req.header(REMOTE_HEADER))
        throw new TeamError(403, 'Only on the computer that runs ProjectBot');
      const { token, allow, remember } = await read(c, commandApproval);
      return team.approveCommands(id(c), token, allow, remember);
    }),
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
    route(async (c) =>
      team.retry(id(c), c.req.raw.body ? (await read(c, retryBody)).together : undefined),
    ),
  );
  app.post(
    '/team/messages/:id/new-thread',
    route((c) => team.moveToNewThread(id(c))),
  );
}
