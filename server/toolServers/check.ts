import { spawn } from 'node:child_process';
import { stripVTControlCharacters } from 'node:util';
import { killTree } from '../agents/supervisor.js';
import { TeamError } from '../team/service.js';
import { type Challenge, challengeIn } from './oauth.js';

type Json = Record<string, unknown>;
export type Reach =
  | { argv: string[]; cwd: string; env: Record<string, string> }
  /** `header`: where the key goes, when not in `Authorization` as a bearer token. */
  | { url: string; key: string | null; header?: string | null };

const HELLO = {
  protocolVersion: '2025-06-18',
  capabilities: {},
  clientInfo: { name: 'ProjectBot', version: '1' },
};
const MOST = 2_000_000;
const PAGES = 10;
/** It wants a sign-in, and says where. */
export class WantsSignIn extends TeamError {
  constructor(readonly challenge: Challenge) {
    super(400, 'It asks for a sign-in. Sign in on its web page, or choose a key for it');
  }
}
const wrong = (why: string) => new TeamError(400, why);

/** Starts or calls a tool server the way a bot's CLI does, and gives the names of its tools. */
export async function toolsOf(reach: Reach, ms = 60_000): Promise<string[]> {
  return listing(reach, ms);
}

interface ListedTool {
  name?: unknown;
  inputSchema?: unknown;
}

/** Gives the tools of a server whose input schema refers back to itself (Meta Muse refuses those). */
export async function loopingToolsOf(reach: Reach, ms = 60_000): Promise<string[]> {
  const looping: string[] = [];
  await listing(reach, ms, (tool) => {
    if (typeof tool.name === 'string' && schemaLoops(tool.inputSchema))
      looping.push(tool.name.slice(0, 100));
  });
  return looping;
}

async function listing(
  reach: Reach,
  ms: number,
  each?: (tool: ListedTool) => void,
): Promise<string[]> {
  const line = 'argv' in reach ? program(reach) : web(reach);
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(wrong(`It did not answer within ${Math.round(ms / 1000)} seconds`)),
      ms,
    );
  });
  try {
    return await Promise.race([talk(line, each), late]);
  } finally {
    clearTimeout(timer);
    await line.end();
  }
}

interface Line {
  ask(method: string, params: Json): Promise<Json>;
  tell(method: string): Promise<void>;
  end(): Promise<void>;
}

async function talk(line: Line, each?: (tool: ListedTool) => void): Promise<string[]> {
  await line.ask('initialize', HELLO);
  await line.tell('notifications/initialized');
  const names: string[] = [];
  let cursor: unknown;
  for (let page = 0; page < PAGES; page++) {
    const said = await line.ask('tools/list', cursor ? { cursor } : {});
    for (const tool of Array.isArray(said.tools) ? (said.tools as ListedTool[]) : [])
      if (typeof tool?.name === 'string') {
        names.push(tool.name.slice(0, 100));
        each?.(tool);
      }
    cursor = said.nextCursor;
    if (!cursor) break;
  }
  if (!names.length) throw wrong('It answered, but it has no tools');
  return names.slice(0, 200);
}

/**
 * Whether a JSON Schema refers back to itself anywhere, by `$ref` or `$dynamicRef` (JSON pointers,
 * `$anchor`, `$id` addresses). Some models refuse the whole request when a tool schema does.
 */
export function schemaLoops(schema: unknown): boolean {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return false;
  const nodes = new Map<string, unknown>();
  const bases = new Map<string, string>();
  const anchors = new Map<string, string>();
  const ids = new Map<string, string>();
  const escape = (token: string) => token.replace(/~/g, '~0').replace(/\//g, '~1');
  const clean = (href: string) => href.replace(/#[^#]*$/, '');
  const visit = (value: unknown, pointer: string, base: string): void => {
    nodes.set(pointer, value);
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      value.forEach((child, index) => visit(child, `${pointer}/${index}`, base));
      return;
    }
    const node = value as Record<string, unknown>;
    let here = base;
    if (typeof node.$id === 'string' && node.$id) {
      if (node.$id.startsWith('#')) anchors.set(decodeURIComponent(node.$id.slice(1)), pointer);
      else {
        try {
          here = clean(new URL(node.$id, base || undefined).href);
        } catch {
          here = clean(node.$id);
        }
        ids.set(node.$id, pointer);
        ids.set(here, pointer);
      }
    }
    if (typeof node.$anchor === 'string') anchors.set(node.$anchor, pointer);
    if (typeof node.$dynamicAnchor === 'string') anchors.set(node.$dynamicAnchor, pointer);
    bases.set(pointer, here);
    for (const [key, child] of Object.entries(node)) {
      if (key === '$ref' || key === '$dynamicRef') continue;
      visit(child, `${pointer}/${escape(key)}`, here);
    }
  };
  visit(schema, '', '');

  const resolve = (ref: string, from: string): string | null => {
    const hash = ref.indexOf('#');
    const docPart = hash < 0 ? ref : ref.slice(0, hash);
    const fragment = hash < 0 ? '' : ref.slice(hash + 1);
    const base = bases.get(from) ?? '';
    let basePointer: string | null;
    if (docPart) {
      let doc = docPart;
      if (base) {
        try {
          doc = clean(new URL(docPart, base).href);
        } catch {
          doc = clean(docPart);
        }
      }
      basePointer = ids.get(doc) ?? ids.get(docPart) ?? null;
      if (basePointer === null) return null;
    } else {
      basePointer = ids.get(base) ?? '';
    }
    if (!fragment) return basePointer;
    if (fragment.startsWith('/')) {
      let tokens: string[];
      try {
        tokens = fragment
          .slice(1)
          .split('/')
          .map((part) => decodeURIComponent(part).replace(/~1/g, '/').replace(/~0/g, '~'));
      } catch {
        return null;
      }
      return `${basePointer}/${tokens.map(escape).join('/')}`;
    }
    try {
      return anchors.get(decodeURIComponent(fragment)) ?? null;
    } catch {
      return null;
    }
  };

  const refsIn = (pointer: string, collected: string[] = []): string[] => {
    const root = nodes.get(pointer);
    const walk = (value: unknown, at: string): void => {
      if (!value || typeof value !== 'object') return;
      if (Array.isArray(value)) {
        value.forEach((child, index) => walk(child, `${at}/${index}`));
        return;
      }
      const node = value as Record<string, unknown>;
      for (const key of ['$ref', '$dynamicRef']) {
        if (typeof node[key] !== 'string') continue;
        const target = resolve(node[key] as string, at);
        if (target !== null) collected.push(target);
      }
      for (const [key, child] of Object.entries(node)) {
        if (key === '$ref' || key === '$dynamicRef') continue;
        walk(child, `${at}/${escape(key)}`);
      }
    };
    walk(root, pointer);
    return collected;
  };

  const edges = new Map<string, string[]>();
  const visiting = new Set<string>();
  const done = new Set<string>();
  const cycles = (pointer: string): boolean => {
    if (visiting.has(pointer)) return true;
    if (done.has(pointer)) return false;
    visiting.add(pointer);
    let out = edges.get(pointer);
    if (!out) {
      out = refsIn(pointer);
      edges.set(pointer, out);
    }
    for (const next of out) if (cycles(next)) return true;
    visiting.delete(pointer);
    done.add(pointer);
    return false;
  };
  return cycles('');
}

/** The answer to a request, or its error. Null for any other message. */
function answerTo(id: number, message: Json): Json | null {
  if (message.id !== id || 'method' in message) return null;
  const error = message.error as Json | undefined;
  if (error) throw wrong(`It refused: ${String(error.message ?? 'no reason given').slice(0, 300)}`);
  return (message.result ?? {}) as Json;
}

/** The line of a program's output that says what went wrong. */
function reasonIn(output: string): string {
  const lines = stripVTControlCharacters(output)
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const line =
    lines.find((l) => /^(\w*Error|error|npm error|fatal)\b.*\w/i.test(l)) ?? lines.at(-1);
  return line ? `: ${line.slice(0, 300)}` : '';
}

function program({
  argv,
  cwd,
  env,
}: {
  argv: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
}): Line {
  const child = spawn(argv[0]!, argv.slice(1), {
    cwd,
    env,
    windowsHide: true,
    detached: process.platform !== 'win32',
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let next = 1;
  let read = 0;
  let rest = '';
  let last = '';
  let over: Error | null = null;
  const waiting = new Map<number, { yes: (v: Json) => void; no: (e: Error) => void }>();
  const fail = (e: Error) => {
    over ??= e;
    for (const w of waiting.values()) w.no(over);
    waiting.clear();
  };
  child.on('error', (e) => fail(wrong(`It could not be started: ${e.message}`)));
  // After the last output, so that its reason is in there.
  child.on('close', (code) => fail(wrong(`It ended at once (code ${code})${reasonIn(last)}`)));
  child.stdin.on('error', () => {});
  child.stderr.setEncoding('utf8').on('data', (d: string) => (last = (last + d).slice(-8000)));
  child.stdout.setEncoding('utf8').on('data', (d: string) => {
    read += d.length;
    if (read > MOST) return fail(wrong('It sent far too much'));
    const lines = (rest + d).split('\n');
    rest = lines.pop()!;
    for (const text of lines) {
      let message: Json;
      try {
        message = JSON.parse(text) as Json;
      } catch {
        continue; // Some print a greeting first.
      }
      const w = waiting.get(message?.id as number);
      if (!w) continue;
      try {
        const answer = answerTo(message.id as number, message);
        if (answer) {
          waiting.delete(message.id as number);
          w.yes(answer);
        }
      } catch (e) {
        waiting.delete(message.id as number);
        w.no(e as Error);
      }
    }
  });
  const send = (message: Json) => {
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  };
  return {
    ask: (method, params) =>
      new Promise((yes, no) => {
        if (over) return no(over);
        const id = next++;
        waiting.set(id, { yes, no });
        send({ id, method, params });
      }),
    tell: async (method) => send({ method }),
    end: async () => {
      if (child.pid && child.exitCode === null && child.signalCode === null)
        await killTree(child.pid);
    },
  };
}

function web({ url, key, header }: Extract<Reach, { url: string }>): Line {
  let next = 1;
  let session: string | null = null;
  const stop = new AbortController();
  const post = async (message: Json): Promise<Response> => {
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        // The key must not follow to another address.
        redirect: 'manual',
        signal: stop.signal,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          ...(key ? (header ? { [header]: key } : { Authorization: `Bearer ${key}` }) : {}),
          ...(session ? { 'Mcp-Session-Id': session } : {}),
          ...(message.method === 'initialize'
            ? {}
            : { 'MCP-Protocol-Version': HELLO.protocolVersion }),
        },
        body: JSON.stringify({ jsonrpc: '2.0', ...message }),
      });
    } catch {
      throw wrong('Nothing answers at this address');
    }
    if (res.status === 401 || res.status === 403) {
      await res.body?.cancel();
      if (key) throw wrong('It does not accept this key');
      throw new WantsSignIn(challengeIn(res.headers.get('www-authenticate')));
    }
    if (res.status >= 300 && res.status < 400)
      throw wrong('It sends on to another address. Use that one');
    if (!res.ok) throw wrong(`It answered with an error (${res.status})`);
    session = res.headers.get('mcp-session-id') ?? session;
    return res;
  };
  return {
    ask: async (method, params) => {
      const id = next++;
      const res = await post({ id, method, params });
      const events = (res.headers.get('content-type') ?? '').includes('text/event-stream');
      const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
      let text = '';
      for (;;) {
        const { done, value } = await reader.read();
        text += value ?? '';
        if (text.length > MOST) throw wrong('It sent far too much');
        // A stream of events may stay open after the answer.
        const parts = events ? eventsIn(text, done) : done ? [text] : [];
        for (const part of parts) {
          let message: Json;
          try {
            message = JSON.parse(part) as Json;
          } catch {
            throw wrong('This address is not an MCP server');
          }
          const answer = message && answerTo(id, message);
          if (answer) {
            void reader.cancel().catch(() => {});
            return answer;
          }
        }
        if (done) throw wrong('This address is not an MCP server');
      }
    },
    tell: async (method) => {
      const res = await post({ method });
      await res.body?.cancel();
    },
    end: async () => stop.abort(),
  };
}

/** The data of each whole event. */
function eventsIn(text: string, done: boolean): string[] {
  const blocks = text.replace(/\r\n?/g, '\n').split('\n\n');
  if (!done) blocks.pop();
  return blocks
    .map((b) =>
      b
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trimStart())
        .join('\n'),
    )
    .filter(Boolean);
}
