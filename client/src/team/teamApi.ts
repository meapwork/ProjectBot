import type { TrainingLogin } from '../../../shared/aiTraining';
import type { Library } from '../../../shared/library';
import { ask, isNoAnswer } from '../lib/ask';
import type { FileUpload } from '../../../shared/messageFiles';
import type {
  ToolServer,
  ToolServerInput,
  ToolSuggestion,
  ToolSignIn,
  ToolSetups,
  ToolSignInInput,
  ToolSignInState,
} from '../../../shared/toolServers';
import type { AppConnection, ConnectedApp } from '../../../shared/apps';
import type { LendableSite, LendRequest, LentSignIn, LentText } from '../../../shared/lending';
import type { Skill, SkillCopied, SkillDraft, SkillInput } from '../../../shared/skills';
import type { BrowserChoice, BrowserMove, BrowserState } from '../../../shared/browser';
import type { VaultEntry, VaultInput, VaultKeyEntry, VaultKeyInput } from '../../../shared/vault';
import type { LookBack, Memory } from '../../../shared/memory';
import type { Routine, RoutineHook, RoutineInput } from '../../../shared/routines';
import type {
  Past,
  MessagePart,
  ChatReference,
  Reaction,
  MessagePins,
  DidStep,
  SaidMatch,
  BotCopied,
  BotDraft,
  BotRules,
  BrowserProfile,
  CommandScope,
  CompactAt,
  ModelTarget,
  ModelDefaultsPatch,
  ProjectDefaultsView,
  ProjectTeam,
  TeamDefaultsView,
  BotPlace,
  TeamAgent,
  TeamAgentInput,
  TeamDelivery,
  TeamThread,
  WaitingList,
  FilePatch,
} from '../../../shared/team';
import type { CraftProgram } from '../../../shared/craftAnything';
import type { FollowUpList } from '../../../shared/followUps';
import type { Room, RoomInput, RoomPost } from '../../../shared/rooms';
import type { LinkChanges, LinkChoices } from '../../../shared/teamLinks';

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await ask(`/api${url}`, {
    method,
    // Always JSON: the server rejects non-JSON writes as a CSRF guard.
    headers: method === 'GET' ? undefined : { 'Content-Type': 'application/json' },
    body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(data?.error ?? `Request failed (${res.status})`);
  }
  // A deletion answers with nothing.
  return (res.status === 204 ? undefined : await res.json()) as T;
}

const thread = (id: number) => `/team/threads/${id}`;

const some = (files?: FileUpload[]) => (files?.length ? files : undefined);
const pastQuery = (past?: Past | null) => (past ? `?from=${past.from}&more=${past.more}` : '');

export const teamApi = {
  commandSettings: (patch?: {
    project?: number;
    bot?: number;
    rule: import('../../../shared/team').CommandRule;
  }) =>
    request<import('../../../shared/team').CommandSettings>(
      patch ? 'PUT' : 'GET',
      '/team/command-settings',
      patch,
    ),
  followUps: (projectId: number, threadId?: number) =>
    request<FollowUpList>(
      'GET',
      `/projects/${projectId}/team/follow-ups${threadId ? `?thread=${threadId}` : ''}`,
    ),
  hideFollowUp: (projectId: number, key: string) =>
    request<void>('POST', `/projects/${projectId}/team/follow-ups/hide`, { key }),
  teams: () => request<ProjectTeam[]>('GET', '/team'),
  team: (projectId: number) => request<TeamAgent[]>('GET', `/projects/${projectId}/team`),
  exchanges: (projectId: number) =>
    request<TeamDelivery[]>('GET', `/projects/${projectId}/team/exchanges`),
  rules: (projectId: number) => request<BotRules>('GET', `/projects/${projectId}/team/rules`),
  setRules: (projectId: number, rules: BotRules) =>
    request<BotRules>('PUT', `/projects/${projectId}/team/rules`, rules),
  projectLinks: (projectId: number) =>
    request<LinkChoices>('GET', `/projects/${projectId}/team/links`),
  setProjectLinks: (projectId: number, rules: BotRules, changes: LinkChanges) =>
    request<LinkChoices>('PUT', `/projects/${projectId}/team/links`, { ...changes, rules }),
  /** Lets a message between bots go out, or not. */
  release: (messageId: number, allow: boolean) =>
    request<TeamDelivery>('POST', `/team/messages/${messageId}/release`, { allow }),
  copyAgent: (id: number, projects: number[]) =>
    request<BotCopied>('POST', `/team/agents/${id}/copy`, { projects }),
  createAgent: (projectId: number, input: TeamAgentInput) =>
    request<TeamAgent>('POST', `/projects/${projectId}/team/agents`, input),
  move: (id: number, by: 'up' | 'down') =>
    request<TeamAgent>('POST', `/team/agents/${id}/move`, { by }),
  setPlace: (id: number, place: BotPlace) =>
    request<TeamAgent>('PUT', `/team/agents/${id}/place`, { place }),
  setFolder: (id: number, folder: string) =>
    request<TeamAgent>('PUT', `/team/agents/${id}/folder`, { folder }),
  updateAgent: (id: number, input: TeamAgentInput) =>
    request<TeamAgent>('PUT', `/team/agents/${id}`, input),
  deleteAgent: (id: number) => request<unknown>('DELETE', `/team/agents/${id}`),
  /** It is named after its first message. */
  createThread: (agentId: number) => request<TeamThread>('POST', `/team/agents/${agentId}/threads`),
  renameThread: (id: number, title: string) => request<unknown>('PATCH', thread(id), { title }),
  archive: (id: number, archived: boolean) => request<unknown>('PATCH', thread(id), { archived }),
  rooms: (projectId: number) => request<Room[]>('GET', `/projects/${projectId}/rooms`),
  saveRoom: (projectId: number, id: number | null, input: RoomInput) =>
    id === null
      ? request<Room>('POST', `/projects/${projectId}/rooms`, input)
      : request<Room>('PUT', `/team/rooms/${id}`, input),
  deleteRoom: (id: number) => request<unknown>('DELETE', `/team/rooms/${id}`),
  posts: (id: number, past?: Past | null) =>
    request<RoomPost[]>('GET', `/team/rooms/${id}/posts${pastQuery(past)}`),
  post: (id: number, text: string, to?: number[], files?: FileUpload[]) =>
    request<unknown>('POST', `/team/rooms/${id}/posts`, { text, to, files: some(files) }),
  readRoom: (id: number) => request<unknown>('POST', `/team/rooms/${id}/read`),
  stopRoom: (id: number) => request<unknown>('POST', `/team/rooms/${id}/stop`),
  search: (words: string) =>
    request<SaidMatch[]>('GET', `/team/search?q=${encodeURIComponent(words)}`),
  messages: (id: number, past?: Past | null) =>
    request<TeamDelivery[]>('GET', `${thread(id)}/messages${pastQuery(past)}`),
  /** `now`: instead of what the bot is doing. */
  send: async (
    id: number,
    text: string,
    files?: FileUpload[],
    now = false,
    requestId: string = crypto.randomUUID(),
    quote?: ChatReference,
  ) => {
    const post = () =>
      request<TeamDelivery>('POST', `${thread(id)}/messages`, {
        requestId,
        text,
        files: some(files),
        ...(now ? { now } : {}),
        ...(quote && { quote }),
      });
    try {
      return await post();
    } catch (error) {
      // The server may have accepted this send. Only retry a lost response, with the same receipt.
      if (!isNoAnswer(error) && !(error instanceof TypeError)) throw error;
      return post();
    }
  },
  now: (messageId: number) => request<unknown>('POST', `/team/messages/${messageId}/now`),
  react: (threadId: number, ref: ChatReference, reaction: Reaction | null) =>
    request<void>('PUT', `${thread(threadId)}/reaction`, { ...ref, reaction }),
  markUnread: (threadId: number, messageId: number) =>
    request<void>('POST', `${thread(threadId)}/unread`, { messageId }),
  /** What waits for the owner, in every project. */
  /** The browser saves it: an address that sends a file leaves the page as it is. */
  save: (kind: 'threads' | 'rooms', id: number) => {
    const link = document.createElement('a');
    link.href = `/api/team/${kind}/${id}/save`;
    link.download = '';
    document.body.append(link);
    link.click();
    link.remove();
  },
  waiting: () => request<WaitingList>('GET', '/team/waiting'),
  /** A new thread that goes on from this answer. */
  branch: (message: number) => request<TeamThread>('POST', `/team/messages/${message}/branch`),
  /** A new thread with what came before this message. */
  edit: (message: number) => request<TeamThread>('POST', `/team/messages/${message}/edit`),
  removeMessage: (message: number) => request<unknown>('DELETE', `/team/messages/${message}`),
  steps: (message: number) => request<DidStep[]>('GET', `/team/messages/${message}/steps`),
  changes: (message: number) => request<FilePatch[]>('GET', `/team/messages/${message}/changes`),
  markRead: (id: number) => request<unknown>('POST', `${thread(id)}/read`),
  start: (id: number) => request<TeamThread>('POST', `${thread(id)}/start`),
  compact: (id: number) => request<TeamThread>('POST', `${thread(id)}/compact`),
  browserFeed: (id: number, viewer: string) => `/api${thread(id)}/browser/feed?viewer=${viewer}`,
  browserProfile: (id: number) => request<BrowserChoice>('GET', `${thread(id)}/browser/profile`),
  changeBrowser: (
    id: number,
    { current, source, projectDefault }: BrowserChoice,
    choice: BotRules['signIns'] | null,
  ) =>
    request<BrowserChoice>('PUT', `${thread(id)}/browser/profile`, {
      current,
      source,
      projectDefault,
      choice,
    }),
  browserShown: (id: number, viewer: string) =>
    request<unknown>('POST', `${thread(id)}/browser/shown`, { viewer }),
  browserControl: (
    id: number,
    control: 'bot' | 'owner',
    size?: { width: number; height: number; scale: number },
  ) => request<BrowserState>('POST', `${thread(id)}/browser/control`, { control, size }),
  browserGo: (id: number, move: BrowserMove, view: string) =>
    request<BrowserState>('POST', `${thread(id)}/browser/go`, { view, move }),
  browserInput: (id: number, events: unknown[], view: string) =>
    request<{ editable: boolean | null }>('POST', `${thread(id)}/browser/input`, { events, view }),
  /** A click or a key while the bot still has the page. It pauses, and looks again after a quiet. */
  browserYield: (id: number, events: unknown[], view: string) =>
    request<{ editable: boolean | null }>('POST', `${thread(id)}/browser/yield`, { events, view }),
  /** The owner is done with the page, sooner than the quiet. */
  browserGoOn: (id: number) => request<BrowserState>('POST', `${thread(id)}/browser/go-on`),
  /** The owner's answer when a bot wants to use a saved sign-in. */
  browserAllow: (id: number, question: string, allow: boolean) =>
    request<unknown>('POST', `${thread(id)}/browser/allow`, { id: question, allow }),
  /** The apps of this computer: whether bots can use them here, and whether this is that computer. */
  desktop: () => request<{ available: boolean; here: boolean }>('GET', '/desktop'),
  desktopAllow: (id: number, question: string, allow: boolean) =>
    request<unknown>('POST', `${thread(id)}/desktop/allow`, { id: question, allow }),
  browserSaved: (id: number, name: string) =>
    request<unknown>('POST', `${thread(id)}/browser/saved`, { name }),
  vault: (projectId: number) => request<VaultEntry[]>('GET', `/projects/${projectId}/vault`),
  saveVault: (projectId: number, id: number | null, input: VaultInput) =>
    id === null
      ? request<VaultEntry>('POST', `/projects/${projectId}/vault`, input)
      : request<VaultEntry>('PUT', `/projects/${projectId}/vault/${id}`, input),
  skills: (projectId: number) => request<Skill[]>('GET', `/projects/${projectId}/skills`),
  saveSkill: (projectId: number, id: number | null, input: SkillInput) =>
    request<Skill>(
      id === null ? 'POST' : 'PUT',
      `/projects/${projectId}/skills${id === null ? '' : `/${id}`}`,
      input,
    ),
  askSkill: (id: number) => request<unknown>('POST', `${thread(id)}/skill-draft`, {}),
  skillDraft: (id: number) => request<SkillDraft>('GET', `${thread(id)}/skill-draft`),
  dropSkillDraft: (id: number) => request<unknown>('DELETE', `${thread(id)}/skill-draft`),
  botDraft: (id: number) => request<BotDraft>('GET', `${thread(id)}/bot-draft`),
  dropKeyAsk: (id: number) => request<unknown>('DELETE', `${thread(id)}/key-ask`),
  keyAskSaved: (id: number) => request<unknown>('POST', `${thread(id)}/key-ask/saved`),
  dropBotDraft: (id: number) => request<unknown>('DELETE', `${thread(id)}/bot-draft`),
  /** What a new bot starts with. Null: no AI tool is installed. */
  newBotModel: () => request<ModelTarget | null>('GET', '/team/new-bot-model'),
  setNewBotModel: (target: ModelTarget) =>
    request<ModelTarget | null>('PUT', '/team/new-bot-model', target),
  defaults: () => request<TeamDefaultsView>('GET', '/team/defaults'),
  setDefaults: (patch: ModelDefaultsPatch & { applyToAll?: boolean }) =>
    request<TeamDefaultsView>('PUT', '/team/defaults', patch),
  projectDefaults: (projectId: number) =>
    request<ProjectDefaultsView>('GET', `/projects/${projectId}/team/defaults`),
  setProjectDefaults: (projectId: number, patch: ModelDefaultsPatch) =>
    request<ProjectDefaultsView>('PUT', `/projects/${projectId}/team/defaults`, patch),
  compactAt: (providerId: string) => request<CompactAt>('GET', `/team/tools/${providerId}/compact`),
  setCompactAt: (providerId: string, at: number | null) =>
    request<CompactAt>('PUT', `/team/tools/${providerId}/compact`, { at }),
  restartTool: (providerId: string) =>
    request<{ restarted: number; left: number }>('POST', `/team/tools/${providerId}/restart`),
  library: (agentId: number) => request<Library>('GET', `/team/agents/${agentId}/library`),
  pins: (agentId: number, before: number | null = null) =>
    request<MessagePins>('GET', `/team/agents/${agentId}/pins${before ? `?before=${before}` : ''}`),
  setPin: (agentId: number, messageId: number, part: MessagePart, pinned: boolean) =>
    request<void>('PUT', `/team/agents/${agentId}/pins`, { messageId, part, pinned }),
  memories: (agentId: number) => request<Memory[]>('GET', `/team/agents/${agentId}/memories`),
  lookBack: (agentId: number) => request<LookBack>('GET', `/team/agents/${agentId}/look-back`),
  setLookBack: (agentId: number, every: number | null) =>
    request<LookBack>('PUT', `/team/agents/${agentId}/look-back`, { every }),
  addMemory: (agentId: number, text: string) =>
    request<Memory[]>('POST', `/team/agents/${agentId}/memories`, { text }),
  changeMemory: (id: number, text: string) =>
    request<unknown>('PUT', `/team/memories/${id}`, { text }),
  forgetMemory: (id: number) => request<unknown>('DELETE', `/team/memories/${id}`),
  /** From now on every bot in its project knows it. */
  shareMemory: (id: number) => request<unknown>('POST', `/team/memories/${id}/share`, {}),
  projectMemories: (projectId: number) =>
    request<Memory[]>('GET', `/projects/${projectId}/team/memories`),
  addProjectMemory: (projectId: number, text: string) =>
    request<Memory[]>('POST', `/projects/${projectId}/team/memories`, { text }),
  changeProjectMemory: (id: number, text: string) =>
    request<unknown>('PUT', `/team/project-memories/${id}`, { text }),
  forgetProjectMemory: (id: number) => request<unknown>('DELETE', `/team/project-memories/${id}`),
  threadModel: (id: number, model: ModelTarget | null) =>
    request<unknown>('PATCH', `/team/threads/${id}`, { model }),
  copySkill: (projectId: number, id: number, projects: number[]) =>
    request<SkillCopied>('POST', `/projects/${projectId}/skills/${id}/copy`, { projects }),
  deleteSkill: (projectId: number, id: number) =>
    request<unknown>('DELETE', `/projects/${projectId}/skills/${id}`),
  vaultKeys: (projectId: number) =>
    request<VaultKeyEntry[]>('GET', `/projects/${projectId}/vault/keys`),
  saveVaultKey: (projectId: number, id: number | null, input: VaultKeyInput) =>
    id === null
      ? request<VaultKeyEntry>('POST', `/projects/${projectId}/vault/keys`, input)
      : request<VaultKeyEntry>('PUT', `/projects/${projectId}/vault/keys/${id}`, input),
  deleteVaultKey: (id: number) => request<unknown>('DELETE', `/vault/keys/${id}`),
  deleteVault: (id: number) => request<unknown>('DELETE', `/vault/${id}`),
  toolSignIn: (projectId: number, id: number | null, input: ToolSignInInput) =>
    request<ToolSignIn>(
      'POST',
      `/projects/${projectId}/tool-sign-in${id === null ? '' : `/${id}`}`,
      input,
    ),
  toolSetups: () => request<ToolSetups>('GET', '/tool-sign-in/setups'),
  toolSignInState: (id: string) => request<ToolSignInState>('GET', `/tool-sign-in/state/${id}`),
  cancelToolSignIn: (id: string) => request<unknown>('DELETE', `/tool-sign-in/state/${id}`),
  browsers: (projectId: number) =>
    request<BrowserProfile[]>('GET', `/projects/${projectId}/browser-profiles`),
  addBrowserProfile: (projectId: number, name: string) =>
    request<BrowserProfile>('POST', `/projects/${projectId}/browser-profiles`, { name }),
  removeBrowserProfile: (projectId: number, id: number) =>
    request<unknown>('DELETE', `/projects/${projectId}/browser-profiles/${id}`),
  toolServers: (projectId: number) =>
    request<ToolServer[]>('GET', `/projects/${projectId}/tool-servers`),
  aiTraining: () => request<TrainingLogin[]>('GET', '/ai-training'),
  setAiTraining: (login: Pick<TrainingLogin, 'providerId' | 'accountId' | 'off'>) =>
    request<TrainingLogin[]>('PUT', '/ai-training', login),
  craftProgram: () => request<CraftProgram>('GET', '/tool-programs/craft-anything'),
  installCraft: () => request<CraftProgram>('POST', '/tool-programs/craft-anything', {}),
  saveToolServer: (projectId: number, id: number | null, input: ToolServerInput) =>
    id === null
      ? request<ToolServer>('POST', `/projects/${projectId}/tool-servers`, input)
      : request<ToolServer>('PUT', `/projects/${projectId}/tool-servers/${id}`, input),
  setToolServerProjects: (
    projectId: number,
    server: number,
    projects: number[],
    allProjects?: boolean,
  ) =>
    request<{ projects: number[] }>(
      'PUT',
      `/projects/${projectId}/tool-servers/${server}/projects`,
      {
        projects,
        ...(allProjects !== undefined ? { allProjects } : {}),
      },
    ),
  saveSubagentTools: (projectId: number, server: number, subagent: number, tools: string[]) =>
    request<ToolServer>(
      'PUT',
      `/projects/${projectId}/tool-servers/${server}/subagents/${subagent}`,
      { tools },
    ),
  lent: (projectId: number) => request<LentSignIn[]>('GET', `/projects/${projectId}/lent-sign-ins`),
  lendable: (projectId: number) =>
    request<LendableSite[]>('GET', `/projects/${projectId}/lent-sign-ins/sites`),
  askForSignIn: (projectId: number) =>
    request<LendRequest>('POST', `/projects/${projectId}/lent-sign-ins/ask`, {}),
  sendSignIn: (
    projectId: number,
    input: { code: string; site: string; days: number; profile: number | null },
  ) => request<LentText>('POST', `/projects/${projectId}/lent-sign-ins/send`, input),
  receiveSignIn: (
    projectId: number,
    input: { text: string; replace: boolean; profile: number | null },
  ) =>
    request<{ replaces: string } | { received: LentSignIn; leftOut: boolean }>(
      'POST',
      `/projects/${projectId}/lent-sign-ins/receive`,
      input,
    ),
  removeLent: (id: number) => request<unknown>('DELETE', `/lent-sign-ins/${id}`),
  apps: (projectId: number) => request<ConnectedApp[]>('GET', `/projects/${projectId}/apps`),
  addApp: (projectId: number, input: { name: string; bots: number[] }) =>
    request<{ app: ConnectedApp; connection: AppConnection }>(
      'POST',
      `/projects/${projectId}/apps`,
      input,
    ),
  saveApp: (id: number, input: { name: string; bots: number[] }) =>
    request<ConnectedApp>('PUT', `/apps/${id}`, input),
  newAppKey: (id: number) =>
    request<{ app: ConnectedApp; connection: AppConnection }>('POST', `/apps/${id}/key`, {}),
  deleteApp: (id: number) => request<unknown>('DELETE', `/apps/${id}`),
  toolSuggestions: (projectId: number) =>
    request<ToolSuggestion[]>('GET', `/projects/${projectId}/tool-suggestions`),
  dismissToolSuggestion: (id: number) => request<unknown>('DELETE', `/tool-suggestions/${id}`),
  deleteToolServer: (id: number) => request<unknown>('DELETE', `/tool-servers/${id}`),
  browserClose: (id: number) => request<unknown>('POST', `${thread(id)}/browser/close`, {}),
  commandApproval: (id: number, token: string, allow: boolean, remember?: CommandScope) =>
    request<TeamThread>('POST', `${thread(id)}/command-approval`, { token, allow, remember }),
  answerAsk: (id: number, ask: string, allow: boolean, answers?: Record<string, string>) =>
    request<TeamThread>('POST', `${thread(id)}/asks`, {
      ask,
      allow,
      ...(answers ? { answers } : {}),
    }),
  /** The owner started to write: its CLI can start meanwhile. */
  getReady: (id: number) => request<void>('POST', `${thread(id)}/ready`),
  stop: (id: number) => request<TeamThread>('POST', `${thread(id)}/stop`),
  botFromSession: (projectId: number, sessionId: number, name: string) =>
    request<TeamAgent>('POST', `/projects/${projectId}/team/from-session`, { sessionId, name }),
  terminal: (id: number, on: boolean) =>
    request<TeamThread>('POST', `${thread(id)}/terminal`, { on }),
  fresh: (id: number) => request<TeamThread>('POST', `${thread(id)}/fresh`),
  cancel: (messageId: number) => request<unknown>('POST', `/team/messages/${messageId}/cancel`),
  retry: (messageId: number, together?: number) =>
    request<unknown>('POST', `/team/messages/${messageId}/retry`, { together }),
  routines: (projectId: number) => request<Routine[]>('GET', `/projects/${projectId}/routines`),
  routineScripts: (projectId: number) =>
    request<string[]>('GET', `/projects/${projectId}/routine-scripts`),
  createRoutine: (input: RoutineInput) => request<Routine>('POST', '/routines', input),
  updateRoutine: (id: number, patch: Partial<RoutineInput>) =>
    request<Routine>('PATCH', `/routines/${id}`, patch),
  deleteRoutine: (id: number) => request<unknown>('DELETE', `/routines/${id}`),
  routineHook: (id: number) => request<RoutineHook>('GET', `/routines/${id}/hook`),
  newRoutineSecret: (id: number) =>
    request<RoutineHook & { secret: string }>('POST', `/routines/${id}/hook`, {}),
  saveRoutineHook: (id: number, input: { internet?: boolean; filters?: string[] }) =>
    request<RoutineHook>('PUT', `/routines/${id}/hook`, input),
  runRoutine: (id: number) => request<Routine>('POST', `/routines/${id}/run`),
  decideStep: (id: number, run: number, after: number, proceed: boolean, skip?: number) =>
    request<Routine>('POST', `/routines/${id}/step`, { run, after, proceed, skip }),
};
