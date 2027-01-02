import type { Context, Hono } from 'hono';
import { z } from 'zod';
import { BROWSER_MAX_TABS } from '../../shared/browser.js';
import { CLOSE_TAB_GROUPS } from '../../shared/browserTabs.js';
import { BROWSER_MODES } from '../../shared/team.js';
import { LAN_HEADER, REMOTE_HEADER } from '../fromOutside.js';
import { parseInput } from './input.js';
import { TeamError, type TeamService } from '../team/service.js';
import type { BotBrowsers } from './service.js';
import { BrowserError } from './window.js';

const viewerShape = z.string().regex(/^[\w-]{8,64}$/);
const inputBody = z.object({ view: viewerShape, events: z.unknown() }).strict();
const profile = z.union([z.enum(BROWSER_MODES), z.number().int().positive()]);
const changeBody = z
  .object({
    current: profile,
    projectDefault: profile,
    source: z.enum(['project', 'override', 'custom']),
    choice: profile.nullable(),
  })
  .strict();
const clamp = (lo: number, hi: number) =>
  z.number().transform((n) => Math.round(Math.min(hi, Math.max(lo, n))));
const controlBody = z
  .object({
    control: z.enum(['bot', 'owner']),
    size: z
      .object({
        width: clamp(320, 1600),
        height: clamp(320, 1200),
        scale: z.number().transform((n) => Math.min(2, Math.max(1, n))),
      })
      .strict()
      .optional(),
  })
  .strict();
const tabId = z.string().min(1).max(100);
const move = z.union([
  z.object({ action: z.literal('go'), url: z.string().trim().min(1).max(4000) }).strict(),
  z.object({ action: z.enum(['back', 'forward']) }).strict(),
  z.object({ action: z.literal('new'), after: tabId.optional() }).strict(),
  z.object({ action: z.literal('reload'), tab: tabId.optional() }).strict(),
  z.object({ action: z.enum(['show', 'close', 'duplicate', 'reopen']), tab: tabId }).strict(),
  z
    .object({
      action: z.enum(CLOSE_TAB_GROUPS),
      tab: tabId,
      targets: z
        .array(tabId)
        .min(1)
        .max(BROWSER_MAX_TABS - 1),
    })
    .strict(),
  z
    .object({
      action: z.literal('clear'),
      tab: tabId,
      origin: z.string().min(1).max(4000),
    })
    .strict(),
  z.object({ action: z.literal('pin'), tab: tabId, pinned: z.boolean() }).strict(),
  z
    .object({
      action: z.literal('move'),
      tab: tabId,
      to: z
        .number()
        .int()
        .min(0)
        .max(BROWSER_MAX_TABS - 1),
    })
    .strict(),
]);
const goBody = z.object({ view: viewerShape, move }).strict();
const HEARTBEAT_MS = 15_000;

/** The owner's side of a bot's browser: watch it, take it over, give it back. */
export function registerBrowserRoutes(app: Hono, browsers: BotBrowsers, team: TeamService): void {
  // It may be signed in to things, so a device that only paired over the network does not get it.
  app.use('/team/threads/:id/browser/*', async (c, next) => {
    // A remote sign-in carries both marks.
    if (c.req.header(LAN_HEADER) && !c.req.header(REMOTE_HEADER))
      throw new TeamError(403, 'A bot’s browser opens on the computer that runs ProjectBot');
    await next();
  });
  const thread = (c: Context) => team.browserThread(Number(c.req.param('id')));
  const window = (c: Context) => browsers.window(thread(c));
  const body = async <T>(c: Context, shape: z.ZodType<T>): Promise<T> =>
    shape.parse(await c.req.json().catch(() => null));
  const told = async <T>(what: () => Promise<T> | T): Promise<T> => {
    try {
      return await what();
    } catch (e) {
      throw e instanceof BrowserError ? new TeamError(409, e.message) : e;
    }
  };

  app.get('/team/threads/:id/browser/feed', (c) => {
    const viewer = viewerShape.parse(c.req.query('viewer'));
    const at = thread(c);
    const shown = browsers.window(at);
    const profile = team.browserChoice(at.threadId);
    const encoder = new TextEncoder();
    let stop = () => {};
    let beat: ReturnType<typeof setInterval>;
    const stream = new ReadableStream<Uint8Array>({
      start(out) {
        const write = (text: string) => {
          try {
            out.enqueue(encoder.encode(text));
          } catch {
            stop();
          }
        };
        const end = () => {
          clearInterval(beat);
          try {
            out.close();
          } catch {
            // The viewer left first.
          }
        };
        beat = setInterval(() => write(': here\n\n'), HEARTBEAT_MS);
        let first = true;
        const leave = shown.watch(
          viewer,
          (f) => {
            write(`data: ${JSON.stringify(first ? { ...f, profile } : f)}\n\n`);
            first = false;
          },
          end,
        );
        stop = () => {
          clearInterval(beat);
          leave();
        };
        c.req.raw.signal.addEventListener('abort', stop, { once: true });
      },
      cancel: () => stop(),
    });
    return c.body(stream, 200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      'x-accel-buffering': 'no',
    });
  });
  app.get('/team/threads/:id/browser/profile', (c) =>
    c.json(team.browserChoice(Number(c.req.param('id')))),
  );
  app.put('/team/threads/:id/browser/profile', async (c) => {
    const input = await body(c, changeBody);
    return c.json(team.changeBrowser(Number(c.req.param('id')), input, input.choice));
  });
  app.post('/team/threads/:id/browser/shown', async (c) => {
    const { viewer } = await body(c, z.object({ viewer: viewerShape }));
    browsers.find(thread(c).threadId)?.shown(viewer);
    return c.body(null, 204);
  });
  app.post('/team/threads/:id/browser/control', async (c) => {
    const { control, size } = await body(c, controlBody);
    const at = window(c);
    await told(() => at.take(control, size));
    return c.json(at.state());
  });
  app.post('/team/threads/:id/browser/allow', async (c) => {
    const { id, allow } = await body(
      c,
      z.object({ id: z.string().max(60), allow: z.boolean() }).strict(),
    );
    await told(() => window(c).allow(id, allow));
    return c.body(null, 204);
  });
  // The bot asked for a sign-in, and the owner saved it in the vault instead of typing it into the page.
  app.post('/team/threads/:id/browser/saved', async (c) => {
    const { name } = await body(c, z.object({ name: z.string().trim().min(1).max(60) }).strict());
    await told(() =>
      window(c).take(
        'bot',
        undefined,
        `I saved the sign-in for this website in the vault: “${name}”. Please sign in with it and go on.`,
      ),
    );
    return c.body(null, 204);
  });
  app.post('/team/threads/:id/browser/go', async (c) => {
    const { move, view } = await body(c, goBody);
    const at = window(c);
    await told(() => at.byOwner(move, view));
    return c.json(at.state());
  });
  app.post('/team/threads/:id/browser/input', async (c) => {
    const input = await body(c, inputBody);
    return c.json(await told(() => window(c).input(parseInput(input), input.view)));
  });
  // A click or a key while the bot still has the page. Take over stays for longer work.
  app.post('/team/threads/:id/browser/yield', async (c) => {
    const input = await body(c, inputBody);
    return c.json(await told(() => window(c).yieldTo(parseInput(input), input.view)));
  });
  app.post('/team/threads/:id/browser/go-on', (c) => {
    const at = window(c);
    at.goOn();
    return c.json(at.state());
  });
  app.post('/team/threads/:id/browser/close', async (c) => {
    await browsers.closeThread(thread(c).threadId);
    return c.body(null, 204);
  });
}
