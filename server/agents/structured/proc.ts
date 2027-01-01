// A CLI process with a structured connection, in the shape of the supervisor's other processes: it
// starts, stops, restarts and is logged like a terminal session. Text typed at it becomes a message.

import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { agyInHome } from '../../accounts/antigravityHome.js';
import { API_KEYS, KEY_LOGIN } from '../../accounts/apiKeys.js';
import type { AgentProc, SpawnOptions } from '../proc.js';
import { Channel } from './channel.js';
import { AcpProtocol, type AcpSettings } from './acp.js';
import { CLAUDE_ARGS, ClaudeProtocol } from './claude.js';
import { CodexProtocol, type CodexThread } from './codex.js';

/** CLIs a bot talks to without a terminal. The others run in one. */
export const STRUCTURED_PROVIDERS: readonly string[] = [
  'claude',
  'codex',
  'antigravity',
  'grok',
  'opencode',
  'muse',
  'copilot',
  'cline',
  'devin',
  'mistral',
];
/** Of those, the ones that speak the Agent Client Protocol. */
const ACP_PROVIDERS: readonly string[] = [
  'antigravity',
  'grok',
  'opencode',
  'muse',
  'copilot',
  'cline',
  'devin',
  'mistral',
];
export const speaksAcp = (providerId: string): boolean => ACP_PROVIDERS.includes(providerId);

/** What the command line said about a conversation, for the protocol to say instead. */
type AcpCommand = Pick<AcpSettings, 'resume' | 'model' | 'effort'>;

/**
 * Without the hooks and the status line that ProjectBot gives a session in a terminal (server/boardMcp.ts). Here the
 * connection itself says which conversation it is and when a turn begins and ends. Claude Code waits for a hook, and
 * on Windows each is a PowerShell and a Node: half a second before every answer. The owner's own hooks stay.
 */
function withoutHooks(args: string[]): string[] {
  const at = args.indexOf('--settings');
  if (at < 0 || !args[at + 1]?.startsWith('{')) return args;
  const settings = JSON.parse(args[at + 1]!) as Record<string, unknown>;
  delete settings.hooks;
  delete settings.statusLine;
  const kept = Object.keys(settings).length ? ['--settings', JSON.stringify(settings)] : [];
  return [...args.slice(0, at), ...kept, ...args.slice(at + 2)];
}

/** Turns the command line of a terminal session into the one for a structured connection. */
export function structuredCommand(
  providerId: string,
  command: string[],
  /** The folder of an added login. */
  home?: string,
): {
  argv: string[];
  codex: Omit<CodexThread, 'cwd'> | null;
  acp?: AcpCommand;
} {
  if (speaksAcp(providerId)) return acpCommand(providerId, command, home);
  if (providerId === 'claude')
    return { argv: [command[0]!, ...CLAUDE_ARGS, ...withoutHooks(command.slice(1))], codex: null };
  // Codex takes the thread's settings in the protocol, and only `-c` settings on the command line.
  const config: string[] = [];
  const codex: Omit<CodexThread, 'cwd'> = {
    resume: null,
    model: null,
    effort: null,
    sandbox: null,
    approval: null,
  };
  let resuming = false;
  for (let i = 1; i < command.length; i++) {
    const value = command[i + 1] ?? '';
    switch (command[i]) {
      case '-c':
      case '--config': {
        const effort = /^model_reasoning_effort="?(\w+)"?$/.exec(value)?.[1];
        if (effort) codex.effort = effort;
        config.push('-c', value);
        break;
      }
      case '-m':
      case '--model':
        codex.model = value;
        break;
      case '--sandbox':
        codex.sandbox = value;
        break;
      case '--ask-for-approval':
        codex.approval = value;
        break;
      case 'resume':
        resuming = true;
        continue;
      default:
        // The id may follow options: `codex resume --no-alt-screen <id>`.
        if (resuming && !codex.resume && !command[i]!.startsWith('-')) codex.resume = command[i]!;
        continue;
    }
    i++;
  }
  return { argv: [command[0]!, ...config, 'app-server'], codex };
}

/** Only what the connection needs is taken over. "Continue the last one" never is: bots share a folder, and
 *  one would get another's conversation. */
function acpCommand(
  providerId: string,
  command: string[],
  home?: string,
): { argv: string[]; codex: null; acp: AcpCommand } {
  const after = (...names: string[]) => {
    const at = command.findIndex((a) => names.includes(a));
    return at < 0 ? null : (command[at + 1] ?? null);
  };
  const resume = after('--resume', '--conversation', '--session');
  const model = after('--model', '-m');
  const effort = after('--reasoning-effort');
  if (providerId !== 'grok') {
    const subcommand =
      providerId === 'antigravity' && home
        ? agyInHome(home, ['acp'])
        : providerId === 'copilot'
          ? ['--acp', '--no-auto-update']
          : providerId === 'cline'
            ? ['--acp']
            : providerId === 'mistral'
              ? []
              : ['acp'];
    return {
      argv: [
        command[0]!,
        ...subcommand,
        // Muse builds the ACP session's model selector from its startup choice.
        ...(providerId === 'muse' && model ? ['--model', model] : []),
        // Only there does it say that its provider refuses it.
        ...(providerId === 'opencode' ? ['--print-logs', '--log-level', 'ERROR'] : []),
      ],
      codex: null,
      acp: { resume, model, effort },
    };
  }
  const mode = after('--permission-mode');
  return {
    argv: [
      command[0]!,
      // Without this Grok's own settings may allow everything before it asks.
      ...(mode
        ? ['--permission-mode', mode === 'bypassPermissions' ? 'bypassPermissions' : 'default']
        : []),
      'agent',
      '--no-leader',
      ...(model ? ['-m', model] : []),
      ...(effort ? ['--reasoning-effort', effort] : []),
      'stdio',
    ],
    codex: null,
    acp: { resume, model: null, effort: null },
  };
}

/** What the provider said, from a line of OpenCode's log. Not for the title it makes on the side. */
export function streamError(line: string): string | null {
  if (!line.includes('message="stream error"') || !line.includes(' small=false ')) return null;
  const said = / error\.error="((?:[^"\\]|\\.)*)"/.exec(line)?.[1];
  return said
    ? said
        .replace(/\\(.)/g, '$1')
        .replace(/^AI_\w+: /, '')
        .slice(0, 500)
    : null;
}

export interface StructuredProc extends AgentProc {
  readonly channel: Channel;
}

const STDERR_KEPT = 4000;
/** As withCodexCredentialStore says it. */
const STORED = 'cli_auth_credentials_store="file"';

export function spawnStructured(
  providerId: string,
  argv: string[],
  options: SpawnOptions,
  codex: Omit<CodexThread, 'cwd'> | null,
  events: { changed(): void; conversation(id: string): void },
  acp: Omit<AcpSettings, 'cwd'> | null = null,
): StructuredProc {
  // An account that is an API key signs in over the connection where the tool asks for that.
  const { [KEY_LOGIN]: variable, ...env } = options.env ?? {};
  let apiKey: string | null = null;
  if (variable && codex) {
    // Handed over once it runs, so that the commands of the bot do not inherit it.
    apiKey = env[variable] ?? null;
    delete env[variable];
    argv = argv.map((a) => (a === STORED ? 'cli_auth_credentials_store="ephemeral"' : a));
  }
  const child = spawn(argv[0]!, argv.slice(1), {
    cwd: options.cwd,
    env: options.env && env,
    stdio: ['pipe', 'pipe', 'pipe'],
    // Its own process group, which stopping a session ends (as the pipe sessions do).
    detached: process.platform !== 'win32',
    windowsHide: true,
  });
  let output: ((text: string) => void) | null = null;
  const early: string[] = [];
  const print = (text: string) => (output ? output(text) : void early.push(text));
  const write = (message: object) => {
    if (child.stdin.writable) child.stdin.write(`${JSON.stringify(message)}\n`);
  };
  child.stdin.on('error', () => undefined); // It closed first; its exit says why.

  let stderr = '';
  const channel = new Channel(events.changed, print, (id) => {
    // Grok and Antigravity log there as they start. That is no reason for what fails later.
    if (acp) stderr = '';
    events.conversation(id);
  });
  createInterface({ input: child.stdout }).on('line', (line) => {
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      return print(`${line}\r\n`);
    }
    if (!message || typeof message !== 'object') return;
    try {
      channel.receive(message as Record<string, unknown>);
    } catch (e) {
      console.error('[bots] could not read a message from the CLI:', (e as Error).message);
    }
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (text: string) => {
    stderr = (stderr + text).slice(-STDERR_KEPT);
    print(text.replace(/\r?\n/g, '\r\n'));
  });
  const protocol = acp
    ? new AcpProtocol(channel, write, {
        ...acp,
        providerId,
        cwd: options.cwd,
        signIn: variable ? API_KEYS[providerId]?.method : undefined,
      })
    : codex
      ? new CodexProtocol(channel, write, { ...codex, cwd: options.cwd, apiKey })
      : new ClaudeProtocol(channel, write, argv.includes('bypassPermissions'));
  if (providerId === 'opencode' && protocol instanceof AcpProtocol)
    createInterface({ input: child.stderr }).on('line', (line) => {
      const said = streamError(line);
      if (said) protocol.troubled(said);
    });
  child.on('close', () => {
    const open = channel.open();
    if (open && !open.error && stderr.trim()) channel.failed('', stderr.trim());
    channel.close();
  });
  channel.attach(protocol);

  return {
    pid: child.pid,
    terminal: 'pipe',
    channel,
    write(data) {
      if (child.exitCode !== null || channel.ended) return false;
      if (data === '\x1b' || data === '\x03') {
        channel.interrupt();
        return true;
      }
      // eslint-disable-next-line no-control-regex
      const text = data.replace(/\x1b\[20[01]~/g, '').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '\n');
      // A name is given at launch; /rename is only for the terminal.
      if (!text.trim() || /^\s*\/rename\b/.test(text)) return true;
      channel.send(`typed-${randomUUID()}`, text.trim());
      return true;
    },
    resize: () => undefined,
    onData(listener) {
      output = listener;
      for (const text of early.splice(0)) listener(text);
    },
    onExit: (listener) => void child.on('exit', listener),
    onError: (listener) => void child.on('error', listener),
  };
}
