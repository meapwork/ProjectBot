import { z } from 'zod';
import type { ToolContent } from '../browser/tools.js';
import {
  DesktopError,
  MAX_STEPS,
  type BatchStep,
  type BotDesktops,
  type Click,
  type DesktopProgress,
  type Step,
} from './service.js';

// The apps of this computer as tools for a bot's CLI (server/boardMcp.ts).

const schema = (properties: object, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});
const CLICKS = ['click', 'double', 'right', 'middle', 'hover'] as const;
const pixel = { type: 'integer', minimum: 0 };
const app = { type: 'string', maxLength: 100 };
const KEY = {
  type: 'string',
  maxLength: 40,
  description: 'Such as Enter, Tab, Down, F5, Ctrl+C, Ctrl+Shift+T, Alt+Tab or Win+E',
};
const by = {
  n: {
    type: 'integer',
    description:
      'The number in [ ] before it, from the newest answer. Only where the words fit several things',
  },
  name: { type: 'string', maxLength: 200, description: 'The words on it. The surest way' },
};
const typing = {
  text: { type: 'string', maxLength: 10_000 },
  add: { type: 'boolean', description: 'Add to what is there, in place of replacing it' },
  enter: { type: 'boolean', description: 'Press Enter afterwards' },
};
/** What most work starts with: Claude Code has these from the start and need not look them up first. */
const first = { _meta: { 'anthropic/alwaysLoad': true } };

export const DESKTOP_TOOLS = [
  {
    name: 'desktop_open',
    description:
      'Use an app on the owner’s computer, such as Calculator: opens it, or goes to its window, and says what is in it. Words from the title of an open window work too. If it says that the owner is asked, end your turn. It tells you when an app is not for you.',
    inputSchema: schema({ app }, ['app']),
    ...first,
  },
  {
    name: 'desktop_read',
    description:
      'Read the window again, or the one in front if you have opened none: its text, and numbers such as [12] before what can be used. `find` returns only the lines with those words.',
    inputSchema: schema({ find: { type: 'string', minLength: 1, maxLength: 200 } }),
    ...first,
  },
  {
    name: 'desktop_press',
    description:
      'Press a button, or choose an entry, by its number or its words. It works while the owner uses another app. When it sends, pays, deletes or loses something, the owner may be asked first: then end your turn.',
    inputSchema: schema(by),
    ...first,
  },
  {
    name: 'desktop_type',
    description:
      'Type into a field, in place of what it has. In a drop-down list (combobox) it chooses the entry with exactly these words. Without `n` and `name` it types where the cursor is, such as after a click in a picture.',
    inputSchema: schema({ ...by, ...typing }, ['text']),
    ...first,
  },
  {
    name: 'desktop_steps',
    description: `Do up to ${MAX_STEPS} things in one call. When you know the exact names, start with {"do":"open","app":"Calculator"} followed only by named press or type steps, such as {"do":"press","name":"Four"}. Omit open for the current window. Click uses x and y from your picture and to for a drag. Stops on a mismatch or a question for the owner. Check how many steps ran before continuing.`,
    inputSchema: schema(
      {
        steps: {
          type: 'array',
          minItems: 1,
          maxItems: MAX_STEPS,
          items: schema(
            {
              do: { type: 'string', enum: ['open', 'press', 'type', 'key', 'click'] },
              app,
              ...by,
              ...typing,
              key: KEY,
              x: pixel,
              y: pixel,
              how: { type: 'string', enum: [...CLICKS] },
              to: schema({ x: pixel, y: pixel }, ['x', 'y']),
            },
            ['do'],
          ),
        },
      },
      ['steps'],
    ),
    ...first,
  },
  {
    name: 'desktop_key',
    description:
      'Press a key or several together, in the window or on the screen: to copy and paste, to change windows, in menus.',
    inputSchema: schema({ key: KEY }, ['key']),
    ...first,
  },
  {
    name: 'desktop_scroll',
    description:
      'Scroll in the window, in the list with this number, or at a place in the picture of the screen.',
    inputSchema: schema(
      {
        direction: { type: 'string', enum: ['down', 'up'] },
        n: { type: 'integer' },
        x: pixel,
        y: pixel,
      },
      ['direction'],
    ),
    ...first,
  },
  {
    name: 'desktop_look',
    description:
      'A picture of the window, for layout, images and drawings. For words desktop_read is better and faster. With `screen` it shows the whole screen with everything on it, such as the taskbar and several windows; with `part` it shows a part of that picture larger.',
    inputSchema: schema({
      screen: { type: 'boolean' },
      number: { type: 'integer', minimum: 1, description: 'Which screen, when there are several' },
      part: schema({ x: pixel, y: pixel, width: pixel, height: pixel }, [
        'x',
        'y',
        'width',
        'height',
      ]),
    }),
    ...first,
  },
  {
    name: 'desktop_click_at',
    description:
      'Click at a position in the picture desktop_look just gave you, in pixels of that picture, and get the next one. For what desktop_read does not list. With `to` it drags from there to that place. After anything else you did, look again first.',
    inputSchema: schema(
      {
        x: pixel,
        y: pixel,
        how: { type: 'string', enum: [...CLICKS] },
        to: schema({ x: pixel, y: pixel }, ['x', 'y']),
      },
      ['x', 'y'],
    ),
    ...first,
  },
  {
    name: 'desktop_apps',
    description: 'Which apps are open on the owner’s computer, and which you may use.',
    inputSchema: schema({}),
  },
];
export const DESKTOP_TOOL_NAMES = new Set(DESKTOP_TOOLS.map((t) => t.name));

const number = z.number().int().min(1);
const words = z.string().trim().min(1).max(200);
const which = <T extends z.ZodRawShape>(shape: T) =>
  z.union([
    z.strictObject({ ...shape, n: number }),
    z.strictObject({ ...shape, name: words }),
    z.strictObject({ ...shape, n: number, name: words }),
  ]);
const typed = {
  text: z.string().max(10_000),
  add: z.boolean().default(false),
  enter: z.boolean().default(false),
};
const keyShape = z.string().trim().min(1).max(40);
const at = z.number().int().min(0);
const size = z.number().int().min(1);
const spot = z.strictObject({ x: at, y: at });
const typeShape = <T extends z.ZodRawShape>(shape: T) =>
  z.union([
    which({ ...shape, ...typed }),
    z.strictObject({ ...shape, ...typed }).transform((t) => ({ ...t, here: true as const })),
  ]);
const open = z.strictObject({ app: z.string().trim().min(1).max(100) });
const shapes = {
  open,
  read: z.strictObject({ find: words.optional() }),
  press: which({}),
  type: typeShape({}),
  key: z.strictObject({ key: keyShape }),
  scroll: z.strictObject({
    direction: z.enum(['up', 'down']),
    n: number.optional(),
    x: at.optional(),
    y: at.optional(),
  }),
  look: z.strictObject({
    screen: z.boolean().optional(),
    number: number.optional(),
    part: z.strictObject({ x: at, y: at, width: size, height: size }).optional(),
  }),
  clickAt: z.strictObject({
    x: at,
    y: at,
    how: z.enum(CLICKS).default('click'),
    to: spot.optional(),
  }),
  steps: z.strictObject({
    steps: z
      .array(
        z.union([
          open.extend({ do: z.literal('open') }),
          which({ do: z.literal('press') }),
          typeShape({ do: z.literal('type') }),
          z.strictObject({ do: z.literal('key'), key: keyShape }),
          z.strictObject({
            do: z.literal('click'),
            x: at,
            y: at,
            how: z.enum(CLICKS).default('click'),
            to: spot.optional(),
          }),
        ]),
      )
      .min(1)
      .max(MAX_STEPS),
  }),
};

/** A step that does not fit is told in words. The bot would have to guess from the list of what each kind of step misses. */
function stepsOf(args: Record<string, unknown>): BatchStep[] {
  const read = shapes.steps.safeParse(args);
  if (read.success) return read.data.steps as BatchStep[];
  const at = read.error.issues[0]?.path[1];
  throw new DesktopError(
    `${typeof at === 'number' ? `Step ${at + 1} does not fit, and nothing was done.` : `Give 1 to ${MAX_STEPS} steps. Nothing was done.`} Use {do:"press", n or name}, {do:"type", text, n or name}, {do:"key", key}, or {do:"click", x, y, how, to:{x, y}}. After an initial {do:"open", app}, only named press and type steps work.`,
  );
}

export async function callDesktopTool(
  desktops: BotDesktops,
  threadId: number,
  name: string,
  args: Record<string, unknown>,
  progress?: DesktopProgress,
): Promise<ToolContent[]> {
  const said = await (async (): Promise<string | { text: string; image?: string }> => {
    switch (name) {
      case 'desktop_apps':
        return desktops.apps(threadId);
      case 'desktop_open': {
        const reading = await desktops.open(threadId, shapes.open.parse(args).app);
        if (progress) {
          progress.completed = 1;
          progress.reading = reading;
        }
        return reading;
      }
      case 'desktop_read':
        return desktops.read(threadId, shapes.read.parse(args).find);
      case 'desktop_press':
        return desktops.act(
          threadId,
          { do: 'press', ...shapes.press.parse(args) } as Step,
          progress,
        );
      case 'desktop_type':
        return desktops.act(threadId, { do: 'type', ...shapes.type.parse(args) } as Step, progress);
      case 'desktop_key':
        return desktops.act(threadId, { do: 'key', ...shapes.key.parse(args) }, progress);
      case 'desktop_steps':
        return desktops.steps(threadId, stepsOf(args), progress);
      case 'desktop_scroll': {
        const { direction, n, x, y } = shapes.scroll.parse(args);
        const spot = x !== undefined && y !== undefined ? { x, y } : undefined;
        return desktops.scroll(threadId, direction, n, spot);
      }
      case 'desktop_look': {
        const { screen, number: which, part } = shapes.look.parse(args);
        return desktops.look(threadId, { screen: which ?? (screen || undefined), part });
      }
      case 'desktop_click_at': {
        const { x, y, how, to } = shapes.clickAt.parse(args);
        return desktops.clickAt(threadId, x, y, how as Click, to, progress);
      }
      default:
        throw new Error(`Unknown tool ${name}`);
    }
  })();
  if (typeof said === 'string') return [{ type: 'text', text: said }];
  if (!said.image) return [{ type: 'text', text: said.text }];
  return [
    { type: 'text', text: said.text },
    { type: 'image', mimeType: 'image/jpeg', data: said.image },
  ];
}
