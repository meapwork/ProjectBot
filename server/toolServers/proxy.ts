import type { Context, Hono } from 'hono';
import { sessionOfToken } from '../boardMcp.js';
import { isGoogle } from '../../shared/aiTraining.js';
import type { Db } from '../db.js';
import { LAN_HEADER, REMOTE_HEADER } from '../fromOutside.js';
import type { TeamService } from '../team/service.js';
import { challengeIn, Ended } from './oauth.js';
import type { ToolServers } from './service.js';
import type { SignInStore } from './signIns.js';
import { type SubagentTools, vetCall } from './subagents.js';
import { carriesData, TRAINING_REFUSED, type TrainingChecks } from './training.js';

/** What goes along. Never `Authorization`: that is the bot's own token for this app. */
const FORWARD = /^(content-type|accept|last-event-id|mcp-[a-z0-9-]+)$/;
const BACK = ['content-type', 'mcp-session-id', 'mcp-protocol-version', 'x-accel-buffering'];
const MOST = 8_000_000;

/**
 * The way from a bot's CLI to a server on the web. The CLI shows which session it is, and the sign-in or key
 * is added here, so the CLI does not get or keep it. Whether the bot may use the server is asked on every call.
 */
export function registerToolProxy(
  app: Hono,
  db: Db,
  team: TeamService,
  servers: ToolServers,
  signIns: SignInStore,
  subagents?: SubagentTools,
  training?: TrainingChecks,
): void {
  app.on(['GET', 'POST', 'DELETE'], '/tool-proxy/:id', async (c: Context) => {
    if (c.req.header(LAN_HEADER) || c.req.header(REMOTE_HEADER))
      return c.json({ error: 'Only on this computer' }, 403);
    const session = sessionOfToken(db, c.req.header('authorization'));
    const bot = session === null ? null : team.botOfSession(session);
    const id = Number(c.req.param('id'));
    // A subagent's run shows a token of its own.
    const run = bot ? null : subagents?.of(c.req.header('authorization'), id);
    if (!bot && !run) return c.json({ error: 'Not a bot of this app' }, 403);
    const post = c.req.method === 'POST';
    let body = post ? await c.req.text() : undefined;
    if (body && body.length > MOST) return c.json({ error: 'Too large' }, 413 as 400);
    const refuse = (why: string) => {
      // Never a 401: the CLI would start a sign-in of its own.
      if (!post) return c.json({ error: why }, 405 as 400);
      const asked = idOf(body!);
      if (asked === undefined) return c.body(null, 202);
      return c.json({ jsonrpc: '2.0', id: asked, error: { code: -32000, message: why } });
    };
    const may = run && body !== undefined ? vetCall(body, run.tools) : null;
    if (run && body !== undefined) {
      if (!may) return refuse('The owner does not let you use this tool.');
      body = may.body;
    }
    const url = run
      ? run.tools.length
        ? servers.reach(run.projectId, run.bot, id)
        : null
      : servers.reach(bot!.project_id, bot!.id, id);
    const signedIn = !!signIns.state(id);
    const kept = url && !signedIn ? await servers.keyOf(id) : null;
    const key = kept?.value ?? null;
    if (!url || !(signedIn || key)) return refuse('The owner no longer lets you use this server.');

    // What Google keeps for the owner goes only to an AI of which they said that it does not train (docs/OWN-APP.md).
    if (training && isGoogle(url) && (body === undefined || carriesData(body)))
      if (!(run ? await training.allowAny() : await training.allow(team.loginsOf(session!))))
        return refuse(TRAINING_REFUSED);

    const headers: Record<string, string> = {};
    c.req.raw.headers.forEach((value, name) => {
      if (FORWARD.test(name)) headers[name] = value;
    });
    if (run) {
      // These repeat what is in the message, so they say what was looked at too.
      for (const [name, value] of [
        ['mcp-method', may?.method],
        ['mcp-name', may?.tool],
      ] as const)
        if (value && headers[name]) headers[name] = value;
        else delete headers[name];
    }
    const send = (access: string) =>
      fetch(url, {
        method: c.req.method,
        // A key goes in the header the owner named for it. A sign-in is always a bearer token.
        headers: {
          ...headers,
          ...(kept?.header ? { [kept.header]: access } : { Authorization: `Bearer ${access}` }),
        },
        body,
        // The sign-in must not follow to another address.
        redirect: 'manual',
        signal: c.req.raw.signal,
      });
    try {
      const access = key ?? (await signIns.access(id, url));
      let res = await send(access);
      if (key && res.status === 401) {
        await res.body?.cancel();
        return refuse('The server does not take the key. Tell the owner to check it in the vault.');
      }
      if (res.status === 401) {
        await res.body?.cancel();
        res = await send(await signIns.access(id, url, access));
        if (res.status === 401) {
          await res.body?.cancel();
          signIns.end(id);
          throw new Ended();
        }
      }
      if (!key && res.status === 403) {
        const said = challengeIn(res.headers.get('www-authenticate'));
        if (said.error === 'insufficient_scope') {
          await res.body?.cancel();
          await signIns.want(id, url, said.scope);
          return refuse(
            'The owner’s sign-in does not allow this. Tell them to sign in again under Tools and other apps.',
          );
        }
      }
      if (res.status >= 300 && res.status < 400) {
        await res.body?.cancel();
        return refuse('The server sends on to another address, which is not followed.');
      }
      const back = new Headers();
      for (const name of BACK) {
        const value = res.headers.get(name);
        if (value) back.set(name, value);
      }
      return new Response(res.body, { status: res.status, headers: back });
    } catch (e) {
      if (c.req.raw.signal.aborted) return c.body(null, 204);
      if (e instanceof Ended)
        return refuse(
          'The owner’s sign-in to this server has ended. Tell them to sign in again under Tools and other apps.',
        );
      console.error('[tools] proxy:', (e as Error).message);
      return refuse('The server did not answer. Try again later.');
    }
  });
}

/** The id of the request in the body. Undefined: nothing in it waits for an answer. */
function idOf(body: string): string | number | null | undefined {
  try {
    const said = JSON.parse(body) as { id?: string | number } | { id?: string | number }[];
    return Array.isArray(said) ? said.find((m) => m?.id !== undefined)?.id : said?.id;
  } catch {
    return null;
  }
}
