import { z } from 'zod';
import type { ToolContent } from '../browser/tools.js';
import type { BotBrowsers, BrowserThread } from '../browser/service.js';
import type { BotDesktops } from '../desktop/service.js';
import type { VaultService } from '../vault/service.js';
import type { RealtimeService } from './service.js';

const schema = (properties: object, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});

export const REALTIME_BROWSER_TOOL = {
  name: 'browser_drive',
  description:
    'Run a short multi-step browser goal with the owner’s opt-in fast control model (text and JSON actions only, no voice output). Every step still checks site rules, Stop, takeover, passwords and serious-action confirmation.',
  inputSchema: schema(
    {
      goal: { type: 'string', minLength: 1, maxLength: 1000 },
      maxSteps: { type: 'integer', minimum: 1, maximum: 20 },
    },
    ['goal'],
  ),
};

export const REALTIME_DESKTOP_TOOL = {
  name: 'desktop_drive',
  description:
    'Run a short multi-step task in an allowed Windows app with the owner’s opt-in fast control model (text and JSON actions only, no voice output). Every step still checks app allowlist, Stop/Esc twice, password blocking and serious-action confirmation.',
  inputSchema: schema(
    {
      goal: { type: 'string', minLength: 1, maxLength: 1000 },
      maxSteps: { type: 'integer', minimum: 1, maximum: 20 },
    },
    ['goal'],
  ),
};

export const REALTIME_TOOLS = [REALTIME_BROWSER_TOOL, REALTIME_DESKTOP_TOOL];
export const REALTIME_TOOL_NAMES = new Set(REALTIME_TOOLS.map((t) => t.name));

const driveShape = z.strictObject({
  goal: z.string().trim().min(1).max(1000),
  maxSteps: z.number().int().min(1).max(20).optional(),
});

export async function callRealtimeBrowserTool(
  realtime: RealtimeService,
  browsers: BotBrowsers,
  thread: BrowserThread,
  args: Record<string, unknown>,
  vault?: VaultService,
): Promise<ToolContent[]> {
  const { goal, maxSteps } = driveShape.parse(args);
  const text = await realtime.driveBrowser(browsers, thread, vault, goal, maxSteps);
  return [{ type: 'text', text }];
}

export async function callRealtimeDesktopTool(
  realtime: RealtimeService,
  desktops: BotDesktops,
  threadId: number,
  args: Record<string, unknown>,
): Promise<ToolContent[]> {
  const { goal, maxSteps } = driveShape.parse(args);
  const text = await realtime.driveDesktop(desktops, threadId, goal, maxSteps);
  return [{ type: 'text', text }];
}
