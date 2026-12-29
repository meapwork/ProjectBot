// What a bot on an Agent Client Protocol CLI may do. The CLI asks before it acts; the owner's rules for the
// bot answer here, and what they leave open goes to the owner (docs/TEAM.md).

import { realpathSync } from 'node:fs';
import path from 'node:path';
import type { AskFile } from '../../../shared/team.js';
import type { PermissionLevel } from '../../../shared/types.js';
import { list, record, str } from './channel.js';

export type Verdict = 'allow' | 'reject' | 'ask';

export interface AcpRules {
  level: PermissionLevel;
  cwd: string;
  /** This app's own tools that need no question. */
  ownTools: ReadonlySet<string>;
  /** "server/tool" of connected servers that the owner allowed ahead, for a subagent. */
  mayCall?: ReadonlySet<string>;
}

/** The server and tool of an MCP call, from the fields the CLI fills in. A title is only words. */
export function mcpCall(call: Record<string, unknown>): { server: string; tool: string } | null {
  const raw = record(call.rawInput);
  // Grok.
  if (raw.variant === 'UseTool') {
    const [server, ...tool] = str(raw.tool_name).split('__');
    return { server: server!, tool: tool.join('__') };
  }
  // Antigravity.
  if (call.name === 'call_mcp_tool')
    return { server: str(raw.ServerName), tool: str(raw.ToolName) };
  return null;
}

/** Every file it names. Grok's question has it only among the arguments. */
export function filesOf(call: Record<string, unknown>): string[] {
  const raw = record(call.rawInput);
  const own = str(raw.file_path) || str(raw.Path) || str(raw.filepath) || str(raw.filePath);
  const files = list(call.locations).map((l) => str(l.path));
  return own && !files.includes(own) ? [own, ...files] : files;
}

/** What git and the CLIs run or obey: a change there could widen what the bot may do. */
const GUARDED =
  /^(\.git|\.claude|\.codex|\.gemini|\.agents?|\.grok|\.opencode|opencode\.jsonc?|\.mcp\.json)$/i;

/** Names Windows reads as another one: `opencode.json.` or `opencode.json::$DATA`. */
const ODD = /[. ]$|:/;

/** The folders and name of a file in the project, also through links. Null: it is outside. */
function partsIn(cwd: string, file: string): string[] | null {
  if (!path.isAbsolute(file) || /^[\\/][a-z]:/i.test(file)) return null;
  try {
    const root = realpathSync.native(cwd);
    let at = path.resolve(file);
    const rest: string[] = [];
    for (;;) {
      try {
        at = realpathSync.native(at);
        break;
      } catch {
        // Not there yet: look at the folder it would be made in.
        const up = path.dirname(at);
        if (up === at) return null;
        rest.unshift(path.basename(at));
        at = up;
      }
    }
    const inside = path.relative(root, path.join(at, ...rest));
    if (!inside || path.isAbsolute(inside)) return null;
    const parts = inside.split(path.sep);
    return parts[0] === '..' ? null : parts;
  } catch {
    return null;
  }
}
const isGuarded = (parts: string[]) => parts.some((p) => GUARDED.test(p) || ODD.test(p));
const inProject = (cwd: string, file: string): boolean => {
  const parts = partsIn(cwd, file);
  return !!parts && !isGuarded(parts);
};

/** The files of a request as the owner knows them, with a word where one is not an ordinary file of the project. */
export const placed = (cwd: string, files: AskFile[]): AskFile[] =>
  files.map((f) => {
    const full = path.resolve(cwd, f.path);
    const parts = partsIn(cwd, full);
    if (!parts) return { ...f, path: full.replaceAll('\\', '/'), place: 'outside' };
    return {
      ...f,
      path: path.relative(cwd, full).replaceAll('\\', '/'),
      ...(isGuarded(parts) ? { place: 'guarded' as const } : {}),
    };
  });

/** OpenCode asks about the folder of a file outside the project, in a question that has no kind of its own. Neither has
 *  one about a connected tool, so it has to be that question to the letter. */
function fileOutside(call: Record<string, unknown>): string | null {
  const { filepath, parentDir, ...more } = record(call.rawInput);
  const file = str(filepath);
  const folder = str(parentDir);
  return !mcpCall(call) &&
    str(call.kind) === 'other' &&
    !Object.keys(more).length &&
    !!folder &&
    path.isAbsolute(folder) &&
    folder === path.dirname(file) &&
    str(call.title) === folder
    ? file
    : null;
}

/** Only opens files that the owner handed it. */
export function opensGiven(
  call: Record<string, unknown>,
  wasGiven: (file: string) => boolean,
): boolean {
  if (mcpCall(call)) return false;
  if (str(call.kind) === 'read') {
    const files = filesOf(call);
    return !str(record(call.rawInput).command) && files.length > 0 && files.every(wasGiven);
  }
  const outside = fileOutside(call);
  return outside !== null && wasGiven(outside);
}

export function decide(call: Record<string, unknown>, rules: AcpRules): Verdict {
  const mcp = mcpCall(call);
  if (mcp?.server === 'projectbot' && rules.ownTools.has(mcp.tool)) return 'allow';
  if (mcp && rules.mayCall?.has(`${mcp.server}/${mcp.tool}`)) return 'allow';
  const kind = str(call.kind);
  switch (rules.level) {
    case 'full':
      return 'allow';
    case 'read':
      return !mcp && ['read', 'search', 'fetch'].includes(kind) ? 'ask' : 'reject';
    case 'edit':
    case 'auto': {
      const files = filesOf(call);
      return !mcp && kind === 'edit' && files.length && files.every((f) => inProject(rules.cwd, f))
        ? 'allow'
        : 'ask';
    }
    default:
      return 'ask';
  }
}

/** The question in the owner's words: what it wants, and exactly on what. */
export function describe(
  call: Record<string, unknown>,
  servers: string[] = [],
): { title: string; detail: string } {
  const raw = record(call.rawInput);
  const mcp = mcpCall(call);
  if (mcp)
    return {
      title: `${mcp.tool} of ${mcp.server}`,
      detail: JSON.stringify(raw.tool_input ?? raw.Arguments ?? {}, null, 1),
    };
  const outside = fileOutside(call);
  if (outside)
    return {
      title: 'Reach outside the project',
      detail: `${outside}\n\nIt did not say whether it wants to read or to change it.`,
    };
  // OpenCode has one word for both.
  const server =
    str(call.kind) === 'other' && servers.find((s) => str(call.title).startsWith(`${s}_`));
  if (server)
    return {
      title: `${str(call.title).slice(server.length + 1, 200)} of ${server}`,
      detail: call.rawInput
        ? JSON.stringify(raw, null, 1)
        : 'It did not say what it would call it with.',
    };
  const command = str(raw.command) || str(raw.CommandLine);
  if (command) return { title: 'Run a command', detail: command };
  const files = filesOf(call);
  if (str(call.kind) === 'edit') {
    const now = list(call.content)
      .filter((c) => c.type === 'diff')
      .map((c) => str(c.newText));
    const written = now.length ? now : [str(raw.content) || str(raw.new_string)].filter(Boolean);
    return { title: 'Change files', detail: [...files, ...written].join('\n\n') };
  }
  return { title: str(call.title).slice(0, 200) || 'a tool', detail: JSON.stringify(raw, null, 1) };
}
