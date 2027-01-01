import type { Context, Hono } from 'hono';
import { z } from 'zod';
import type { Db } from '../db.js';
import { LAN_HEADER, REMOTE_HEADER } from '../fromOutside.js';
import { getProjectRow } from '../store.js';
import { TeamError } from '../team/service.js';
import { craftReady, installCraft } from './craftInstall.js';
import type { ToolServers } from './service.js';
import { serverName } from './shapes.js';
import type { SignInFlow } from './signIns.js';
import type { SubagentTools } from './subagents.js';
import type { ToolSuggestions } from './suggest.js';

const ids = z.array(z.number().int().positive()).max(200);
const oneLine = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((v) => !/[\0\r\n]/.test(v), 'It is one line');
const body = z
  .object({
    name: serverName,
    command: oneLine(2000).nullable(),
    url: oneLine(1000).nullable(),
    keys: ids,
    allProjects: z.boolean().optional(),
    keyHeader: z.string().trim().max(64).nullable().default(null),
    signIn: z.boolean().default(false),
    usedBy: z.union([z.literal('all'), ids]),
  })
  .strict();

const subagentBody = z.object({ tools: z.array(z.string().max(200)).max(500) }).strict();
const projectsBody = z.object({ projects: ids, allProjects: z.boolean().optional() }).strict();
const signInBody = body.extend({
  client: z
    .object({ id: oneLine(500), secret: oneLine(2000).nullable() })
    .strict()
    .nullable()
    .default(null),
  alsoProjects: ids.optional(),
});
/** Nothing of the address is repeated on it: anybody could have written that. */
const page = (words: string) =>
  `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light dark"><title>ProjectBot</title><body style="font:16px/24px system-ui;max-width:420px;margin:20vh auto;padding:0 16px"><h1 style="font-size:20px">${words}</h1><p>You can close this page and go back to ProjectBot.</p></body></html>`;

export function registerToolServerRoutes(
  app: Hono,
  db: Db,
  servers: ToolServers,
  suggestions: ToolSuggestions,
  signIns: SignInFlow,
  subagents: SubagentTools,
  dataDir: string | null = null,
): void {
  // Connecting one runs a program here.
  const here = (c: Context) => {
    if (c.req.header(LAN_HEADER) || c.req.header(REMOTE_HEADER))
      throw new TeamError(403, 'Tools are connected only on the computer that runs ProjectBot');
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
  app.get('/tool-programs/craft-anything', (c) => {
    here(c);
    if (!dataDir) throw new TeamError(400, 'This app has no data folder yet');
    return c.json(craftReady(dataDir));
  });
  app.post('/tool-programs/craft-anything', async (c) => {
    here(c);
    if (!dataDir) throw new TeamError(400, 'This app has no data folder yet');
    return c.json(await installCraft(dataDir));
  });
  app.get('/projects/:id/tool-servers', (c) => {
    here(c);
    return c.json(servers.list(project(c)));
  });
  app.post('/projects/:id/tool-servers', async (c) => {
    here(c);
    return c.json(await servers.save(project(c), null, body.parse(await c.req.json())), 201);
  });
  app.put('/projects/:id/tool-servers/:server', async (c) => {
    here(c);
    const input = body.parse(await c.req.json());
    return c.json(await servers.save(project(c), id(c, 'server'), input));
  });
  app.put('/projects/:id/tool-servers/:server/projects', async (c) => {
    here(c);
    const primary = project(c);
    const { projects: wanted, allProjects } = projectsBody.parse(await c.req.json());
    const unique = [...new Set(wanted)];
    for (const pid of unique)
      if (!getProjectRow(db, pid)) throw new TeamError(404, 'Project not found');
    return c.json({
      projects: servers.setProjects(primary, id(c, 'server'), unique, allProjects),
    });
  });
  app.put('/projects/:id/tool-servers/:server/subagents/:subagent', async (c) => {
    here(c);
    const { tools } = subagentBody.parse(await c.req.json());
    return c.json(subagents.set(project(c), id(c, 'server'), id(c, 'subagent'), tools));
  });
  app.post('/projects/:id/tool-sign-in', async (c) => {
    here(c);
    const primary = project(c);
    const parsed = signInBody.parse(await c.req.json());
    const alsoProjects = parsed.alsoProjects
      ? [...new Set(parsed.alsoProjects.filter((pid) => pid !== primary))]
      : undefined;
    if (alsoProjects)
      for (const pid of alsoProjects)
        if (!getProjectRow(db, pid)) throw new TeamError(404, 'Project not found');
    return c.json(await signIns.start(primary, null, { ...parsed, alsoProjects }));
  });
  app.post('/projects/:id/tool-sign-in/:server', async (c) => {
    here(c);
    const input = signInBody.parse(await c.req.json());
    return c.json(await signIns.start(project(c), id(c, 'server'), input));
  });
  app.get('/tool-sign-in/setups', async (c) => {
    here(c);
    return c.json(await signIns.setups());
  });
  app.get('/tool-sign-in/back', async (c) => {
    here(c);
    const worked = await signIns.back(c.req.query());
    c.header('Cache-Control', 'no-store');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
    return c.html(page(worked ? 'You are signed in' : 'The sign-in did not work'));
  });
  app.get('/tool-sign-in/state/:sign', (c) => {
    here(c);
    return c.json(signIns.state(c.req.param('sign')));
  });
  app.delete('/tool-sign-in/state/:sign', (c) => {
    here(c);
    signIns.cancel(c.req.param('sign'));
    return c.body(null, 204);
  });
  app.get('/projects/:id/tool-suggestions', (c) => {
    here(c);
    return c.json(suggestions.list(project(c)));
  });
  app.delete('/tool-suggestions/:id', (c) => {
    here(c);
    suggestions.dismiss(id(c));
    return c.body(null, 204);
  });
  app.delete('/tool-servers/:id', (c) => {
    here(c);
    servers.remove(id(c));
    return c.body(null, 204);
  });
}
