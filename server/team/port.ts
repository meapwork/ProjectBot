import os from 'node:os';
import type { ChatItem } from '../../shared/types.js';
import type { AccountService } from '../accounts/service.js';
import type { Db } from '../db.js';
import { recentAutomaticInput } from '../agents/inputGate.js';
import { getProvider } from '../agents/providers.js';
import { effectiveLevel, getPermissions } from '../agents/permissions.js';
import { readSessionTranscript } from '../agents/sessionTranscript.js';
import { STRUCTURED_PROVIDERS } from '../agents/structured/proc.js';
import { AgentError, type AgentSupervisor } from '../agents/supervisor.js';
import { findTranscript, transcriptSource } from '../agents/transcript.js';
import { claudeContext, codexContext } from './context.js';
import type { ToolServers } from '../toolServers/service.js';
import type { VaultKeys } from '../vault/keys.js';
import { FULL, type SessionPort } from './service.js';

/** Sessions of a project's agents running at once. Stopped ones do not count. */
const MAX_RUNNING = 12;
/**
 * A longer first message is typed once the CLI is up: on Windows a command line through a .cmd shim
 * ends at 8,191 characters, and createSession cuts prompts at 20,000.
 */
const LAUNCH_PROMPT_CHARS = 5_000;
/** Enough of a conversation to find a turn and to write a handoff. */
const KEPT_ITEMS = 2_000;

/**
 * Little enough memory to put idle bots to sleep for it: under 2 GB, or under 15% on a small server, which would
 * always be low otherwise. macOS counts what it can free at once as used, so there it says nothing.
 */
export const littleLeft = (free: number, total: number, platform = process.platform): boolean =>
  platform !== 'darwin' && free < Math.min(2 * 1024 ** 3, total * 0.15);

/** The service's view of the real CLI sessions. */
export function supervisorPort(
  db: Db,
  supervisor: AgentSupervisor,
  dataDir: string | null,
  accounts?: AccountService,
  keys?: VaultKeys,
  tools?: ToolServers,
  variables?: { mark(providerId: string): string },
): SessionPort {
  /** What a CLI got at its start. When it is another now, the CLI starts anew before the next message. */
  const markOf = (projectId: number, bot: number, providerId: string, accountId: number | null) =>
    [
      keys?.mark(projectId, bot),
      tools?.mark(projectId, bot),
      variables?.mark(providerId),
      accounts?.mark(accountId),
      effectiveLevel(getPermissions(db), providerId),
    ]
      .filter(Boolean)
      .join(' ');
  const read = new Map<number, { items: ChatItem[]; next: number }>();
  const running = (projectId: number) =>
    (
      db
        .prepare(
          `SELECT COUNT(*) AS n FROM agent_sessions
           WHERE project_id = ? AND status = 'running' AND id IN (SELECT session_id FROM team_sessions)`,
        )
        .get(projectId) as { n: number }
    ).n;
  return {
    get: (id) => supervisor.getSession(id),
    full: (projectId) => running(projectId) >= MAX_RUNNING,
    lowMemory: () => littleLeft(os.freemem(), os.totalmem()),

    async create({ projectId, agentId, target, name, prompt, work }) {
      if (running(projectId) >= MAX_RUNNING) throw new AgentError(409, FULL);
      // Not a 409 of the project being full: this login cannot run, so a backup should.
      if (target.accountId !== null)
        try {
          accounts?.env(target.accountId);
        } catch (e) {
          throw new Error((e as Error).message, { cause: e });
        }
      // Told who it is with its first message, once the connection is open.
      const structured = STRUCTURED_PROVIDERS.includes(target.providerId);
      const delivered =
        !structured &&
        prompt !== null &&
        prompt.length <= LAUNCH_PROMPT_CHARS &&
        getProvider(target.providerId)?.interactivePromptArgs !== undefined;
      const session = await supervisor.createSession(projectId, {
        providerId: target.providerId,
        name: name.slice(0, 80),
        team: true,
        structured,
        work,
        bot: { id: agentId, keys: markOf(projectId, agentId, target.providerId, target.accountId) },
        accountId: target.accountId,
        ...(target.model ? { model: target.model } : {}),
        ...(target.reasoningEffort ? { reasoningEffort: target.reasoningEffort } : {}),
        ...(delivered ? { prompt } : {}),
      });
      supervisor.setSessionModel(session.id, target.model, target.reasoningEffort);
      return { session, delivered };
    },

    work: (id) => supervisor.sessionWork(id),
    refreshPermissions: (id, work) => supervisor.refreshSessionPermissions(id, work),
    keys: (id, bot) => {
      const providerId = supervisor.getSession(id)?.providerId;
      const now = providerId
        ? markOf(bot.projectId, bot.id, providerId, supervisor.sessionTarget(id).accountId)
        : null;
      return {
        changed: now !== null && now !== supervisor.sessionKeys(id),
        names: keys?.names(bot.projectId, bot.id) ?? [],
        tools: tools?.names(bot.projectId, bot.id) ?? [],
      };
    },
    async resumeOn(id, target, work, bot) {
      supervisor.setSessionWork(id, work, {
        id: bot.id,
        keys: markOf(bot.projectId, bot.id, target.providerId, target.accountId),
      });
      supervisor.setSessionModel(id, target.model, target.reasoningEffort);
      await supervisor.restartSession(id);
    },

    async stop(id) {
      read.delete(id);
      await supervisor.stopSession(id);
    },

    forgetLogs: (projectId, words) => supervisor.forgetLogs(projectId, words),

    type: (id, text) => void supervisor.sendInput(id, `\x1b[200~${text}\x1b[201~\r`, false),

    async transcript(id) {
      const before = read.get(id);
      const page = await readSessionTranscript(supervisor, id, before?.next);
      if (!page.supported || page.unavailable) return null;
      const items = page.reset || !before ? page.items : [...before.items, ...page.items];
      read.set(id, { items: items.slice(-KEPT_ITEMS), next: page.next });
      return read.get(id)!.items;
    },

    loginRefused: (accountId) => accounts?.refused(accountId),
    leaving: (accountId) => accounts?.leaving(accountId) ?? false,
    structured: (id) => supervisor.isStructured(id),
    channel: (id) => supervisor.lastChannel(id),
    setStructured: (id, structured) => supervisor.setStructured(id, structured),
    loopingTools: async (projectId, bot) => tools?.looping(projectId, bot) ?? [],
    restartWithoutTools: (id, names) => supervisor.restartWithoutTools(id, names),
    targetOf: (id) => supervisor.sessionTarget(id),
    intoBot: (id, target, work, bot) =>
      supervisor.intoBot(
        id,
        work,
        { id: bot.id, keys: markOf(bot.projectId, bot.id, target.providerId, target.accountId) },
        target.model,
        target.reasoningEffort,
      ),

    async context(id) {
      const live = supervisor.lastChannel(id)?.context;
      if (live) return live;
      const resume = supervisor.sessionResume(id);
      const source =
        resume && transcriptSource(resume.providerId, resume.resumeJson, resume.codexHome);
      if (!source) return null;
      if (source.providerId === 'claude')
        return dataDir ? claudeContext(dataDir, source.conversationId) : null;
      const file = await findTranscript(source);
      return file ? codexContext(file) : null;
    },

    usage: (providerId, accountId) => accounts?.usage.get(providerId, accountId) ?? null,
    plans: () => accounts?.plans() ?? [],
    logins: (providerId, turn) => accounts?.inTurn(providerId, turn) ?? [null],
    prepareModels: (targets) => accounts?.prepareModels(targets),

    recentInput: (id) => recentAutomaticInput(id),
  };
}
