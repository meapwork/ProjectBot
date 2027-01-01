/** An MCP server: tools of another program or online service that chosen bots can use. */
export interface ToolServer {
  id: number;
  projectId: number;
  /** Includes projects added after the owner saved the choice. */
  allProjects?: boolean;
  /** Small letters, digits and "-": it is part of each tool's name. */
  name: string;
  /** A program on this computer, as the owner typed it, or null for one on the web. */
  command: string | null;
  url: string | null;
  /** Keys of the vault it gets, by id. */
  keys: number[];
  /** The header a server on the web wants its key in, or null for `Authorization: Bearer`. */
  keyHeader: string | null;
  usedBy: 'all' | number[];
  /** The owner's sign-in on its web page: it works, has ended, or lacks a right that a tool wanted. */
  signIn: 'ok' | 'ended' | 'lacks' | null;
  /** The names of its tools when it was last checked. */
  tools: string[];
  /** Subagents that may use some of them, without asking. */
  subagents: { id: number; tools: string[] }[];
  /** Chosen bots that do not get it now, and why. */
  without: { agentId: number; why: string }[];
}

export interface ToolServerInput {
  name: string;
  /** Only when connecting from All projects, before the first save. */
  allProjects?: boolean;
  command: string | null;
  url: string | null;
  keys: number[];
  keyHeader?: string | null;
  /** The owner's sign-in on its web page is used, and stays when nothing else changed. */
  signIn: boolean;
  usedBy: 'all' | number[];
}

/** A sign-in on a server's web page. The server is saved when it is done. */
export interface ToolSignIn {
  id: string;
  /** The page to open, and whose it is. */
  page: string;
  host: string;
}
export interface ToolSignInInput extends ToolServerInput {
  /** For services that let in only apps registered there by hand. */
  client: { id: string; secret: string | null } | null;
  /** Additional projects to save the same sign-in to once OAuth finishes. */
  alsoProjects?: number[];
}
/** What the form needs for services that let in only apps registered by hand. */
export interface ToolSetups {
  /** Where such a service sends the owner back to. */
  address: string;
  /** Keys of the setups (shared/toolCatalog.ts) that were made before. */
  ready: string[];
  /** Those that need none, because ProjectBot has an app of its own there (shared/ownApp.ts). */
  ours: string[];
}
export type ToolSignInState =
  { state: 'waiting' } | { state: 'done' } | { state: 'failed'; why: string };

/** What a bot would like to have. Nothing has been started for it. */
export interface ToolSuggestion {
  id: number;
  agentId: number;
  name: string;
  /** Exactly what would run, or null for one on the web. */
  command: string | null;
  url: string | null;
  why: string;
  /** Where the command would run. */
  folder: string;
  /** The command uses a file of the project, which bots can change later. */
  ownFile: boolean;
}

/** A header's name as the owner may choose it for a key. */
export const KEY_HEADER = /^[A-Za-z][A-Za-z0-9-]{0,63}$/;
/** Headers this app or the connection sets itself, which a key must not replace. */
export const OWN_HEADERS =
  /^(authorization|cookie|set-cookie|host|origin|referer|user-agent|connection|keep-alive|upgrade|expect|te|trailer|via|forwarded|last-event-id|(accept|content|transfer|proxy|mcp|sec|cf|x-forwarded|x-pb)(-.*)?)$/i;

/** What a CLI makes of a tool's name. */
export const cliName = (tool: string): string => tool.replace(/[^A-Za-z0-9_-]/g, '_');
/** Tools a subagent can be held to: a CLI keeps their names, and no other tool becomes one of them. */
export const tickable = (tools: string[]): string[] =>
  tools.filter(
    (t) =>
      cliName(t) === t &&
      t.length <= 100 &&
      !tools.some((other) => other !== t && cliName(other) === t),
  );
