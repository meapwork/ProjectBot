import { existsSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { ToolSuggestion } from '../../shared/toolServers.js';
import type { Db } from '../db.js';
import { TeamError, type TeamService } from '../team/service.js';
import { isCraftCommand } from '../../shared/craftAnything.js';
import { readCommand, writeCommand } from './command.js';
import { addressOf, type ToolServers } from './service.js';
import { serverName, visibleLine } from './shapes.js';

/*
 * A bot may say which tool server would help. That is a note for the owner: nothing is started, called or
 * downloaded for it, and connecting one still goes through the owner's own form (docs/TOOL-SERVERS.md).
 */

const MAX_OPEN = 5;

export const SUGGEST_TOOL = {
  name: 'suggest_tool_server',
  description:
    'Suggest an MCP server to the owner when they ask for something your tools cannot do. Give either `command` or `url`, taken from the documentation of the service, never made up. Nothing runs until the owner looks at it under Connected tools and connects it. In `why`, say what it is for, where the command comes from and which key it needs, if any. Never put a key or password in it.',
  inputSchema: {
    type: 'object',
    properties: {
      name: { type: 'string', maxLength: 30, description: 'Small letters, digits and -' },
      command: { type: 'string', maxLength: 500 },
      url: { type: 'string', maxLength: 500 },
      why: { type: 'string', maxLength: 400 },
    },
    required: ['name', 'why'],
    additionalProperties: false,
  },
};

const args = z
  .object({
    name: serverName,
    command: visibleLine(500).optional(),
    url: visibleLine(500).optional(),
    why: visibleLine(400),
  })
  .strict();

interface Row {
  id: number;
  project_id: number;
  agent_id: number;
  name: string;
  command_json: string | null;
  url: string | null;
  why: string;
}

export class ToolSuggestions {
  constructor(
    private readonly db: Db,
    private readonly servers: ToolServers,
    private readonly team: TeamService,
    private readonly folderOf: (projectId: number) => string | null,
  ) {}

  list(projectId: number): ToolSuggestion[] {
    const folder = this.folderOf(projectId) ?? '';
    return this.rows(projectId).map((r) => {
      const argv = r.command_json ? (JSON.parse(r.command_json) as string[]) : null;
      return {
        id: r.id,
        agentId: r.agent_id,
        name: r.name,
        command: argv && writeCommand(argv),
        url: r.url,
        why: r.why,
        folder,
        ownFile: !!argv?.some((word) => isIn(folder, word)),
      };
    });
  }

  dismiss(id: number): void {
    this.db.prepare('DELETE FROM tool_suggestions WHERE id = ?').run(id);
  }

  /** Who suggests comes from the session, as with messages. */
  suggest(sessionId: number, input: Record<string, unknown>) {
    const { agent, thread } = this.team.callerThread(sessionId);
    const work = this.team.workOf(thread.id);
    if (work && work.from_name !== null)
      throw new TeamError(
        409,
        'Only when the owner asked you. Say in your answer what would help.',
      );
    if (this.team.readsOnly(sessionId))
      throw new TeamError(409, 'You may only read, so you cannot get such tools. Tell the owner.');
    const parsed = args.safeParse(input);
    if (!parsed.success) throw new TeamError(400, parsed.error.issues[0]!.message);
    const { name, command, url, why } = parsed.data;
    if (!command === !url) throw new TeamError(400, 'Give either a command or a url');
    const argv = command ? readCommand(command) : null;
    const open = this.rows(agent.project_id);
    if (this.servers.list(agent.project_id).some((s) => s.name === name))
      throw new TeamError(409, `“${name}” is connected already`);
    if (open.some((r) => r.name === name))
      throw new TeamError(409, `“${name}” is suggested already. The owner has not decided yet.`);
    if (open.length >= MAX_OPEN)
      throw new TeamError(409, `${MAX_OPEN} suggestions wait for the owner already`);
    this.db
      .prepare(
        `INSERT INTO tool_suggestions (project_id, agent_id, name, command_json, url, why, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        agent.project_id,
        agent.id,
        name,
        argv && JSON.stringify(argv),
        url ? addressOf(url) : null,
        why,
        new Date().toISOString(),
      );
    const craft = !!argv && isCraftCommand(writeCommand(argv));
    return {
      suggested: true,
      note: craft
        ? 'Nothing is connected yet. Install and connect is in this chat and fetches the official build. Do not download it yourself.'
        : 'Nothing is connected yet. Tell the owner to look under Connected tools, in the ⋮ menu.',
    };
  }

  private rows(projectId: number): Row[] {
    return this.db
      .prepare('SELECT * FROM tool_suggestions WHERE project_id = ? ORDER BY id')
      .all(projectId) as unknown as Row[];
  }
}

/** A file of the project: a bot that may change files could change what it does later. */
function isIn(folder: string, word: string): boolean {
  if (!folder || word.startsWith('-')) return false;
  const file = path.resolve(folder, word);
  const inside = path.relative(folder, file);
  return !!inside && !inside.startsWith('..') && !path.isAbsolute(inside) && existsSync(file);
}
