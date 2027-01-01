import { useKeepEnd } from './useKeepEnd';
import { usePhone } from './usePhone';
import { isNoAnswer } from '../lib/ask';
import { welcome } from '../../../shared/marketplace';
import type { FileUpload } from '../../../shared/messageFiles';
import { droppedFiles } from '../sessionImages';
import { bringFiles, AddFiles, FileDrafts, SentFiles, useFiles } from './files';
import { hasEarlier, pastOf, usePast } from './usePast';
import { useKept } from './useKept';
import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import type { SpecialistRun } from '../../../shared/specialists';
import {
  botsBeside,
  OWN_LOGIN,
  quoteText,
  restartNotice,
  sameTarget,
  type ChatReference,
  type ModelTarget,
  type TeamAgent,
  type TeamDelivery,
  type TeamThread,
} from '../../../shared/team';
import { useComposerPrefs } from '../composerPrefs';
import { ConfirmDelete } from '../components/ConfirmDelete';
import { ContextMenu, type ContextMenuItem } from '../components/ContextMenu';
import {
  ActivityIcon,
  ArchiveIcon,
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowUpIcon,
  BookmarkIcon,
  ChevronRightIcon,
  ClockIcon,
  CloseIcon,
  CopyIcon,
  DownloadIcon,
  EyeIcon,
  EyeOffIcon,
  FolderIcon,
  FoldersIcon,
  GlobeIcon,
  KeyIcon,
  MessageIcon,
  MoreVerticalIcon,
  PencilIcon,
  PinIcon,
  PlayIcon,
  PlugIcon,
  ProviderIcon,
  RefreshIcon,
  ReplyIcon,
  SkillIcon,
  SparklesIcon,
  StopIcon,
  SubagentIcon,
  TerminalIcon,
  TrashIcon,
} from '../components/icons';
import { ScreenUseButton } from '../components/ScreenUseButton';
import { Answer, renderText } from '../components/SessionChat';
import { specialistsApi } from '../components/specialistsApi';
import { targetText } from '../components/TargetList';
import { formatRelative } from '../format';
import { serialPoll } from '../lib/serialPoll';
import { useSteady } from '../lib/keepSame';
import { LibraryDialog } from './LibraryDialog';
import { PinnedMessages } from './PinnedMessages';
import { MessageActions, messageText } from './MessageActions';
import { MemoryDialog, Remembered } from './MemoryDialog';
import { CopyDialog } from './CopyDialog';
import { BotFolderDialog } from './BotFolderDialog';
import { FollowUps, useFollowUps } from './FollowUps';
import { Changes } from './Changes';
import { Did } from './Did';
import { LiveSteps, TaskList } from './LiveSteps';
import { AgentAvatar, botAccent, TeamAvatar } from './AgentAvatar';
import { AskCard } from './AskCard';
import { mergeSpoken, VoiceButton } from './VoiceInput';
import {
  clock,
  contextWords,
  dayOf,
  dayWords,
  maySaveSignIn,
  plainLine,
  stateWords,
} from './words';
import { PageAnswer } from './PageAnswer';
import { isRemoteClient } from '../remote';
import { teamApi } from './teamApi';
import { BrowserPanel } from './BrowserPanel';
import { ModelMenu } from './ModelMenu';
import { BotDraftCard } from './AgentDialog';
import { SkillDraftCard } from './SkillsPanel';
import { KeyAskCard } from './VaultPanel';
import { CraftSuggestCard } from './ToolsPanel';
import { useSkillPicker } from './SkillPicker';
import { RenameThread, ThreadTabs } from './ThreadTabs';

const ENDED = ['completed', 'failed', 'interrupted'];
const POLL_MS = 1500;
/** Within this distance of the end the reader is following the conversation. */
const FOLLOW_PX = 80;

type Command =
  | 'start'
  | 'browser'
  | 'vault'
  | 'tools'
  | 'terminal'
  | 'chat'
  | 'chat-menu'
  | 'tools-menu'
  | 'compact'
  | 'skill'
  | 'save'
  | 'fresh'
  | 'edit'
  | 'place'
  | 'back'
  | 'pin'
  | 'up'
  | 'down'
  | 'folder'
  | 'hide'
  | 'copy'
  | 'memory'
  | 'pins'
  | 'library'
  | 'routines'
  | 'rename'
  | 'archive'
  | 'delete';

/** One thread: its messages, what the agent is doing, and the box to write to it. */
export function Conversation({
  agent,
  thread,
  visible,
  leftUnread,
  onLeaveUnread,
  onSelectThread,
  onEdit,
  onRoutines,
  onVault,
  onSaveSignIn,
  onTools,
  onBack,
  onChanged,
  showList,
  find = null,
  agents,
}: {
  agent: TeamAgent;
  /** All bots of its project. */
  agents: TeamAgent[];
  thread: TeamThread;
  visible: boolean;
  leftUnread: boolean;
  onLeaveUnread: (thread: number | null) => void;
  /** A message to show, from the search. */
  find?: number | null;
  onSelectThread: (id: number) => void;
  onEdit: () => void;
  onRoutines: () => void;
  onVault: () => void;
  onSaveSignIn: (agentId: number, threadId: number, url: string) => void;
  onTools: () => void;
  onBack: () => void;
  onChanged: () => Promise<void>;
  /** Desktop button to reopen the collapsed bot list. */
  showList?: React.ReactNode;
}) {
  const [messages, setMessages] = useKept<TeamDelivery[]>(`thread ${thread.id}`);
  const [called, setCalls] = useKept<SpecialistRun[]>(`calls ${thread.id}`);
  const calls = called ?? NO_CALLS;
  const [error, setError] = useState('');
  const [menu, setMenu] = useState<{ x: number; y: number; anchor: HTMLElement } | null>(null);
  const [subMenu, setSubMenu] = useState<'main' | 'chat' | 'place' | 'tools'>('main');
  const waits = useFollowUps(agent.projectId, visible, thread);
  const [asking, setAsking] = useState<
    'fresh' | 'delete' | 'rename' | 'copy' | 'memory' | 'pins' | 'library' | 'folder' | null
  >(null);
  const [browsing, setBrowsing] = useState(false);
  // A running session keeps its old settings until the next turn. Show a change
  // made here only while the same session and the saved edit still agree.
  const [backupEdit, setBackupEdit] = useState<{
    threadId: number;
    sessionId: number | null;
    running: ModelTarget;
    previous: ModelTarget;
    saved: ModelTarget;
    display: ModelTarget;
  }>();
  const navigate = useNavigate();
  const scroller = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const [away, setAway] = useState(false);
  const [hasNew, setHasNew] = useState(false);
  const lastSeen = useRef<string>('');
  useKeepEnd(scroller, following);

  const past = usePast(find, thread.id);
  const { from, more: before, place } = past;
  const oldest = messages?.length ? Math.min(...messages.map((m) => m.id)) : null;

  const load = useCallback(async () => {
    try {
      const [said, runs] = await Promise.all([
        teamApi.messages(thread.id, pastOf(from, before)),
        specialistsApi.runsOfThread(thread.id),
      ]);
      setMessages(said);
      setCalls(runs);
      setError('');
    } catch (e) {
      // The bar at the top says that already.
      if (!isNoAnswer(e)) setError((e as Error).message);
    }
  }, [thread.id, from, before, setMessages, setCalls]);
  useEffect(() => {
    if (!visible) return;
    return serialPoll(load, POLL_MS, { pauseWhenHidden: true });
  }, [visible, load]);

  // An answer is on the screen before the count of the unread knows it, and the owner may leave in between.
  const ended = messages?.filter((m) => ENDED.includes(m.status)).length ?? null;
  const read = useRef<number | null>(null);
  useEffect(() => {
    const more = ended !== null && read.current !== null && ended > read.current;
    if (visible) read.current = ended;
    if (visible && !leftUnread && (more || thread.unread > 0))
      void teamApi.markRead(thread.id).catch(() => undefined);
  }, [visible, thread.id, thread.unread, ended, leftUnread]);

  // Another thread starts at its end, however far up the owner was in the last one.
  const scrolled = useRef(thread.id);
  const progress = thread.state === 'working' && !thread.compacting ? thread.progress : undefined;
  const latest = progress?.recent.at(-1);
  const lastReply = messages?.at(-1)?.replies?.at(-1);
  const sig = `${thread.id}:${messages?.length ?? 0}:${messages?.at(-1)?.answer?.length ?? 0}:${lastReply?.id ?? ''}:${thread.live.length}:${thread.commandApproval ?? ''}:${progress?.count ?? 0}:${latest?.status ?? ''}:${latest?.detail?.length ?? 0}`;
  useLayoutEffect(() => {
    const el = scroller.current;
    if (scrolled.current !== thread.id) {
      following.current = true;
      setAway(false);
      setHasNew(false);
      lastSeen.current = sig;
    } else if (lastSeen.current && lastSeen.current !== sig && !following.current) {
      setHasNew(true);
    }
    lastSeen.current = sig;
    scrolled.current = thread.id;
    if (place(el, oldest)) following.current = false;
    else if (el && following.current) {
      el.scrollTop = el.scrollHeight;
      setAway(false);
      setHasNew(false);
    }
  }, [
    messages,
    thread.id,
    thread.state,
    thread.live,
    thread.asks.length,
    progress?.tasks,
    place,
    oldest,
    sig,
  ]);

  const act = async (action: () => Promise<unknown>) => {
    try {
      await action();
      await Promise.all([load(), onChanged()]);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const context = contextWords(thread.context);
  const busy = thread.state === 'working' || thread.compacting;
  const beside = botsBeside(agents, agent);
  const at = beside.findIndex((a) => a.id === agent.id);
  const mainItems: ContextMenuItem<Command>[] = [
    { command: 'edit', label: `Edit ${agent.name}`, icon: <PencilIcon /> },
    { command: 'pins', label: 'Pinned messages', icon: <PinIcon /> },
    { command: 'memory', label: 'What it remembers', icon: <BookmarkIcon /> },
    { command: 'library', label: 'Files and links', icon: <FoldersIcon /> },
    { command: 'browser', label: 'Its browser', icon: <GlobeIcon /> },
    {
      command: 'chat-menu',
      label: 'This chat',
      icon: <MessageIcon />,
      end: <ChevronRightIcon />,
      stays: true,
      divider: true,
    },
    {
      command: 'place',
      label: 'Place and copy',
      icon: <FolderIcon />,
      end: <ChevronRightIcon />,
      stays: true,
    },
    {
      command: 'tools-menu',
      label: 'Project tools',
      icon: <PlugIcon />,
      end: <ChevronRightIcon />,
      stays: true,
    },
    {
      command: 'delete',
      label: `Delete ${agent.name}`,
      icon: <TrashIcon />,
      danger: true,
      divider: true,
    },
  ];
  const chatItems: ContextMenuItem<Command>[] = [
    { command: 'back', label: 'Back', icon: <ArrowLeftIcon />, stays: true },
    ...(thread.sessionId
      ? [
          {
            command: 'compact' as const,
            label: context
              ? `Make room in this chat (${context.percent}% full)`
              : 'Make room in this chat',
            icon: <SparklesIcon />,
            disabled: busy,
            divider: true,
          },
          {
            command: 'fresh' as const,
            label: 'Start over',
            icon: <RefreshIcon />,
            disabled: busy,
          },
          thread.terminal
            ? {
                command: 'chat' as const,
                label: 'Close its terminal',
                icon: <TerminalIcon />,
                disabled: busy,
              }
            : {
                command: 'terminal' as const,
                label: 'Continue in a terminal',
                icon: <TerminalIcon />,
                disabled: busy,
              },
        ]
      : [
          {
            command: 'start' as const,
            label: 'Start it now',
            icon: <PlayIcon />,
            divider: true,
          },
        ]),
    ...(thread.terminal
      ? []
      : [
          {
            command: 'skill' as const,
            label: 'Make a skill of this',
            icon: <SkillIcon />,
            disabled: busy || !messages?.some((m) => m.answer),
          },
        ]),
    {
      command: 'save',
      label: 'Save as a file',
      icon: <DownloadIcon />,
      disabled: !messages?.length,
    },
    ...(thread.main
      ? []
      : [
          {
            command: 'rename' as const,
            label: 'Rename this thread',
            icon: <PencilIcon />,
            divider: true,
          },
          {
            command: 'archive' as const,
            label: 'Archive this thread',
            icon: <ArchiveIcon />,
            disabled: busy,
          },
        ]),
  ];
  const placeItems: ContextMenuItem<Command>[] = [
    { command: 'back', label: 'Back', icon: <ArrowLeftIcon />, stays: true },
    {
      command: 'pin',
      label: agent.place === 'pinned' ? 'Unpin' : 'Pin to the top',
      icon: <PinIcon />,
      divider: true,
    },
    { command: 'folder', label: 'Move to folder', icon: <FolderIcon /> },
    {
      command: 'up',
      label: 'Move up',
      icon: <ArrowUpIcon />,
      disabled: at <= 0,
      stays: true,
    },
    {
      command: 'down',
      label: 'Move down',
      icon: <ArrowDownIcon />,
      disabled: at === beside.length - 1,
      stays: true,
    },
    {
      command: 'hide',
      label: agent.place === 'hidden' ? 'Show in the list' : 'Hide from the list',
      icon: agent.place === 'hidden' ? <EyeIcon /> : <EyeOffIcon />,
    },
    {
      command: 'copy',
      label: 'Copy to another project',
      icon: <CopyIcon />,
      divider: true,
    },
  ];
  const toolsItems: ContextMenuItem<Command>[] = [
    { command: 'back', label: 'Back', icon: <ArrowLeftIcon />, stays: true },
    {
      command: 'routines',
      label: 'Routines',
      sub: 'Work that starts by itself',
      icon: <ClockIcon />,
      divider: true,
    },
    {
      command: 'vault',
      label: 'Vault: sign-ins and keys',
      sub: isRemoteClient() ? 'Manage on your computer' : 'Website sign-ins and keys',
      icon: <KeyIcon />,
    },
    {
      command: 'tools',
      label: 'Tools and other apps',
      sub: isRemoteClient() ? 'Manage on your computer' : 'Connect programs and services',
      icon: <PlugIcon />,
    },
  ];
  const menuItems =
    subMenu === 'chat'
      ? chatItems
      : subMenu === 'place'
        ? placeItems
        : subMenu === 'tools'
          ? toolsItems
          : mainItems;
  const pick = (command: Command) => {
    if (command === 'back') return setSubMenu('main');
    if (command === 'chat-menu') return setSubMenu('chat');
    if (command === 'place') return setSubMenu('place');
    if (command === 'tools-menu') return setSubMenu('tools');
    if (command === 'up' || command === 'down')
      return void act(() => teamApi.move(agent.id, command));
    setMenu(null);
    if (command === 'start') void act(() => teamApi.start(thread.id));
    else if (command === 'terminal')
      void act(async () => {
        const { sessionId } = await teamApi.terminal(thread.id, true);
        void navigate(`/workspace?open=${sessionId}`);
      });
    else if (command === 'chat') void act(() => teamApi.terminal(thread.id, false));
    else if (command === 'skill')
      void act(async () => {
        following.current = true;
        await teamApi.askSkill(thread.id);
      });
    else if (command === 'compact') void act(() => teamApi.compact(thread.id));
    else if (command === 'save') teamApi.save('threads', thread.id);
    else if (command === 'edit') onEdit();
    else if (command === 'routines') onRoutines();
    else if (command === 'vault') onVault();
    else if (command === 'tools') onTools();
    else if (command === 'browser') setBrowsing(true);
    else if (command === 'pin' || command === 'hide') {
      const place = command === 'pin' ? 'pinned' : 'hidden';
      void act(() => teamApi.setPlace(agent.id, agent.place === place ? null : place));
    } else if (command === 'archive')
      void act(async () => {
        onSelectThread(agent.threads.find((t) => t.main)!.id);
        await teamApi.archive(thread.id, true);
      });
    else setAsking(command);
  };
  const closeMenu = useCallback(() => setMenu(null), []);

  const words = stateWords(thread);
  const waiting =
    messages?.filter((m) => m.status === 'queued' && m.behind && !m.reason).length ?? 0;
  const activeTask = progress?.tasks?.find((task) => task.state === 'active');
  const phone = usePhone();
  const activity = progress && latest && (
    <LiveSteps
      key={`${thread.id}-${progress.startedAt ?? ''}`}
      agentId={agent.id}
      progress={progress}
      overrideAction={thread.desktop?.app && words ? words : undefined}
      onToggle={() => {
        const el = scroller.current;
        if (el && following.current) el.scrollTop = el.scrollHeight;
      }}
    />
  );
  const callsByTurn = useMemo(
    () => groupCalls(messages ?? [], calls, thread.id),
    [messages, calls, thread.id],
  );
  const actNow = useSteady(act);
  const openThread = useSteady(onSelectThread);
  const markUnread = useSteady((messageId: number) => {
    onLeaveUnread(thread.id);
    void act(async () => {
      try {
        await teamApi.markUnread(thread.id, messageId);
      } catch (e) {
        onLeaveUnread(null);
        throw e;
      }
    });
  });
  const reply = useRef<(ref: ChatReference) => void>(null);
  const replyTo = useSteady((ref: ChatReference) => reply.current?.(ref));
  const page = thread.browser;
  const hello = welcome(agent);
  // In a session null means this computer. In a saved choice it means automatic.
  const active = thread.onBackup && thread.target;
  const running = active && { ...active, accountId: active.accountId ?? OWN_LOGIN };
  const backups = agent.targets.slice(1);
  const edited =
    running &&
    !thread.ownModel &&
    backupEdit &&
    backupEdit.threadId === thread.id &&
    backupEdit.sessionId === thread.sessionId &&
    sameTarget(backupEdit.running, running) &&
    backups.find((t) => t === backupEdit.previous || sameTarget(t, backupEdit.saved));
  // A thread with its own choice can fall back to the bot's first model too.
  const savedBackup =
    edited ||
    (running
      ? (thread.ownModel ? agent.targets : backups).find((t) =>
          sameTarget(t, t.accountId === null ? { ...running, accountId: null } : running),
        )
      : undefined);
  const saveModels = (targets: ModelTarget[]) =>
    teamApi.updateAgent(agent.id, {
      name: agent.name,
      title: agent.title,
      instructions: agent.instructions,
      targets,
      inheritModels: false,
      switchAtPercent: agent.switchAtPercent,
      rules: agent.rules,
    });
  const chooseModel = (next: ModelTarget, setting?: 'effort' | 'login') => {
    if (setting) {
      if (!running || !savedBackup || thread.ownModel) return;
      const saved =
        setting === 'login'
          ? { ...savedBackup, accountId: next.accountId }
          : { ...next, accountId: savedBackup.accountId };
      if (sameTarget(saved, savedBackup)) return;
      return act(async () => {
        await saveModels(agent.targets.map((t) => (t === savedBackup ? saved : t)));
        setBackupEdit({
          threadId: thread.id,
          sessionId: thread.sessionId,
          running,
          previous: savedBackup,
          saved,
          display: next,
        });
      });
    }
    // Keep this choice's pin across model changes. A login assigned by the pool
    // belongs to the running session, and a bot backup's pin isn't a thread pin.
    const choice = thread.ownModel ?? agent.targets[0]!;
    const previous =
      choice.providerId === next.providerId ? choice : !thread.ownModel && savedBackup;
    const target =
      running && next.providerId === running.providerId
        ? { ...next, accountId: previous ? previous.accountId : null }
        : next;
    if (thread.ownModel) return act(() => teamApi.threadModel(thread.id, target));
    if (agent.inheritModels && sameTarget(target, agent.targets[0]!)) return;
    // Promoting a backup keeps the old first choice available once.
    const promoting = backups.some((t) => sameTarget(t, target));
    const rest = promoting ? agent.targets.filter((t) => !sameTarget(t, target)) : backups;
    return act(() => saveModels([target, ...rest]));
  };
  /** An archived one is opened again for it. */
  const showThread = (id: number) => {
    const closed = agent.threads.find((t) => t.id === id)?.archived;
    if (!closed) return onSelectThread(id);
    void act(async () => {
      await teamApi.archive(id, false);
      await onChanged();
      onSelectThread(id);
    });
  };
  return (
    <>
      <section
        className={`team-chat${agent.color ? ' has-bot-accent' : ''}`}
        style={botAccent(agent.color)}
        aria-label={`Conversation with ${agent.name}`}
      >
        <header className="team-chat-head">
          <button
            type="button"
            className="icon-round team-back"
            aria-label="Back to bots"
            // Beside a browser the list has no room: closing that brings it back.
            onClick={() => (browsing ? setBrowsing(false) : onBack())}
          >
            <ArrowLeftIcon />
          </button>
          {showList}
          <h2 className="sr-only">{agent.name}</h2>
          <ThreadTabs
            agent={agent}
            current={thread.id}
            onOpen={showThread}
            onNew={() =>
              void act(async () => {
                const { id } = await teamApi.createThread(agent.id);
                await onChanged();
                onSelectThread(id);
              })
            }
            onArchive={(threads) =>
              void act(async () => {
                if (threads.some((t) => t.id === thread.id))
                  onSelectThread(agent.threads.find((t) => t.main)!.id);
                await Promise.all(threads.map((t) => teamApi.archive(t.id, true)));
              })
            }
            onRenamed={onChanged}
          />
          <ModelMenu
            key={thread.id}
            name={agent.name}
            target={thread.ownModel ?? agent.targets[0]!}
            backup={
              thread.onBackup && running
                ? {
                    ...thread.onBackup,
                    target: running,
                    saved: savedBackup,
                    pending: edited ? backupEdit.display : undefined,
                  }
                : undefined
            }
            only={
              thread.main
                ? undefined
                : {
                    on: !!thread.ownModel,
                    set: (on) =>
                      act(() => teamApi.threadModel(thread.id, on ? agent.targets[0]! : null)),
                  }
            }
            onChoose={chooseModel}
            onMore={onEdit}
          />
          <ScreenUseButton bot={agent} onError={setError} />
          {(page || browsing) && (
            <button
              type="button"
              className="icon-round"
              aria-label={`Browser of ${agent.name}`}
              title={page?.title || 'Its browser'}
              aria-pressed={browsing}
              onClick={() => setBrowsing(!browsing)}
            >
              <GlobeIcon />
            </button>
          )}
          {thread.sessionId && thread.terminal && (
            <Link
              className="btn btn-sm"
              to={`/workspace?open=${thread.sessionId}`}
              title="Watch it work, or type to it directly"
              aria-label="Open its terminal"
            >
              <TerminalIcon /> <span className="team-wide">Terminal</span>
            </Link>
          )}
          <button
            type="button"
            className="icon-round"
            aria-label={`More actions for ${agent.name}`}
            aria-haspopup="menu"
            aria-expanded={menu !== null}
            onClick={(e) => {
              const box = e.currentTarget.getBoundingClientRect();
              setSubMenu('main');
              setMenu(menu ? null : { x: box.right, y: box.bottom + 4, anchor: e.currentTarget });
            }}
          >
            <MoreVerticalIcon />
          </button>
          {menu && (
            <ContextMenu
              x={menu.x}
              y={menu.y}
              items={menuItems}
              label={`Actions for ${agent.name}`}
              onPick={pick}
              onClose={closeMenu}
              anchor={menu.anchor}
            />
          )}
        </header>

        {thread.madeRoom && (
          <p className="team-notice" role="status">
            {agent.name} had as many threads as fit, so the finished one “{thread.madeRoom.title}”
            is in the archive now.{' '}
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => showThread(thread.madeRoom!.id)}
            >
              Open it again
            </button>
          </p>
        )}
        {error && (
          <div className="error-banner" role="alert">
            {error}
          </div>
        )}

        <div className="team-scroll-wrap">
          <div
            className="team-scroll"
            ref={scroller}
            tabIndex={0}
            role="log"
            aria-label="Messages"
            onScroll={(e) => {
              const el = e.currentTarget;
              const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
              following.current = gap < FOLLOW_PX;
              if (following.current) {
                setAway(false);
                setHasNew(false);
              } else if (gap > 240) {
                setAway(true);
              }
            }}
          >
            <div className="team-column">
              {messages?.length === 0 && (
                <div className="team-hello">
                  <AgentAvatar
                    id={agent.id}
                    size={96}
                    avatar={agent.avatar}
                    image={agent.avatarImage}
                    color={agent.color}
                  />
                  <h3>
                    {thread.main ? `This is ${agent.name}` : `A new thread with ${agent.name}`}
                  </h3>
                  <p className="team-about">{hello.about}</p>
                  <div className="team-ideas">
                    {hello.first.map((idea) => (
                      <button
                        key={idea}
                        type="button"
                        className="team-chip"
                        onClick={() => waits.setIdea({ text: idea })}
                      >
                        {idea.endsWith(' ') ? `${idea.trimEnd().replace(/[.:]$/, '')}…` : idea}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {!messages?.[0]?.separate &&
                hasEarlier(oldest, thread.first, messages?.length ?? 0) && (
                  <button
                    type="button"
                    className="btn btn-sm team-earlier"
                    onClick={() => {
                      following.current = false;
                      past.earlier(oldest, scroller.current?.scrollHeight ?? 0);
                    }}
                  >
                    Earlier messages
                  </button>
                )}
              {buildTimeline(messages ?? []).map((item, idx, list) => {
                if (item.kind === 'message') {
                  const m = item.message;
                  const prevMsg = list
                    .slice(0, idx)
                    .findLast((entry) => entry.kind === 'message')?.message;
                  return (
                    <Fragment key={`m-${m.id}`}>
                      {dayOf(m.createdAt) !== dayOf(prevMsg?.createdAt) && (
                        <p className="team-day">{dayWords(m.createdAt)}</p>
                      )}
                      <div className="team-said" data-message={m.id}>
                        <Message
                          message={m}
                          calls={callsByTurn.get(m.id) ?? NO_CALLS}
                          agentId={agent.id}
                          agentAvatar={agent.avatar}
                          agentImage={agent.avatarImage}
                          agentColor={agent.color}
                          name={agent.name}
                          threadId={thread.id}
                          act={actNow}
                          onBranch={openThread}
                          onReply={replyTo}
                          onUnread={markUnread}
                          deferReplies={item.deferReplies}
                          deferWriting={item.deferWriting}
                          deferAnswer={item.deferAnswer}
                        />
                      </div>
                      {m.separate && (
                        <p className="team-day">Recent messages follow this older message.</p>
                      )}
                    </Fragment>
                  );
                }
                const m = item.message;
                if (item.kind === 'reply')
                  return (
                    <div
                      key={`r-${m.id}-${item.reply.id}`}
                      className="team-said"
                      data-message={m.id}
                    >
                      <BotUpdate
                        agentId={agent.id}
                        avatar={agent.avatar}
                        image={agent.avatarImage}
                        color={agent.color}
                        name={agent.name}
                        text={item.reply.text}
                        at={item.reply.at}
                        replyId={item.reply.id}
                        actions={
                          <MessageActions
                            message={m}
                            part={item.reply.id}
                            act={actNow}
                            onReply={replyTo}
                          />
                        }
                      />
                    </div>
                  );
                if (item.kind === 'writing')
                  return (
                    <div key={`w-${m.id}`} className="team-said" data-message={m.id}>
                      <BotUpdate
                        agentId={agent.id}
                        avatar={agent.avatar}
                        image={agent.avatarImage}
                        color={agent.color}
                        name={agent.name}
                        text={m.writing!}
                      />
                    </div>
                  );
                return (
                  <div key={`a-${m.id}`} className="team-said" data-message={m.id}>
                    <BotAnswer
                      message={m}
                      agentId={agent.id}
                      avatar={agent.avatar}
                      image={agent.avatarImage}
                      color={agent.color}
                      name={agent.name}
                      act={actNow}
                      onBranch={openThread}
                      onReply={replyTo}
                      onUnread={markUnread}
                    />
                  </div>
                );
              })}
              {progress?.tasks && <TaskList key={progress.startedAt} tasks={progress.tasks} />}
              {phone &&
                !thread.liveFor &&
                progress?.updates?.map(
                  ({ text }, i) =>
                    (i !== progress.updates!.length - 1 || text !== thread.live) && (
                      <div key={i} className="phone-progress-message" dir="auto">
                        {renderText(text)}
                      </div>
                    ),
                )}
              {thread.live && !thread.liveFor && (
                <BotUpdate
                  agentId={agent.id}
                  avatar={agent.avatar}
                  image={agent.avatarImage}
                  color={agent.color}
                  name={agent.name}
                  text={thread.live}
                />
              )}
              {page && (
                <PageCard
                  threadId={thread.id}
                  name={agent.name}
                  page={page}
                  browsing={browsing}
                  onOpen={() => setBrowsing(true)}
                  onSaveSignIn={(url) => onSaveSignIn(agent.id, thread.id, url)}
                  act={act}
                />
              )}
              {thread.desktop?.asked && (
                <DesktopCard
                  threadId={thread.id}
                  name={agent.name}
                  desktop={thread.desktop}
                  act={act}
                />
              )}
              {thread.commandApproval && (
                <div className="team-now" role="status">
                  <span>Commands allowed this turn</span>
                  {!isRemoteClient() && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() =>
                        void act(() =>
                          teamApi.commandApproval(thread.id, thread.commandApproval!, false),
                        )
                      }
                    >
                      Ask again
                    </button>
                  )}
                </div>
              )}
              {thread.asks.map((ask) => (
                <AskCard key={ask.id} threadId={thread.id} ask={ask} name={agent.name} act={act} />
              ))}
              {waiting > 0 && (
                <div className="team-now" role="status">
                  <ClockIcon size={14} />
                  {waiting === 1 ? '1 follow-up waiting' : `${waiting} follow-ups waiting`}
                </div>
              )}
              {/* A card above says it already. */}
              {words &&
                !(phone && activity) &&
                (thread.state === 'working' ||
                  ((browsing || !(page?.signIn || page?.press)) && !thread.desktop?.asked)) && (
                  <div className={`team-now is-${thread.state}`} role="status">
                    {(thread.state === 'working' || thread.compacting) && (
                      <span className="team-dots" aria-hidden="true">
                        <i />
                        <i />
                        <i />
                      </span>
                    )}
                    {activity || (
                      <span>
                        {words === 'Working'
                          ? thread.live
                            ? 'Writing a reply'
                            : (activeTask?.text ?? words)
                          : words}
                      </span>
                    )}
                    {thread.state === 'needs-you' &&
                      !thread.asks.length &&
                      !thread.browser?.asked &&
                      thread.sessionId && (
                        <Link className="btn btn-sm" to={`/workspace?open=${thread.sessionId}`}>
                          Answer it
                        </Link>
                      )}
                  </div>
                )}
            </div>
          </div>
          {away && (
            <JumpToBottom
              hasNew={hasNew}
              onClick={() => {
                const el = scroller.current;
                if (el) el.scrollTop = el.scrollHeight;
                following.current = true;
                setAway(false);
                setHasNew(false);
              }}
            />
          )}
        </div>

        {/* Not in the message box: that is a form, and this opens one. */}
        {!isRemoteClient() && (
          <CraftSuggestCard agent={agent} agents={agents} visible={visible} onVault={onVault} />
        )}
        <SkillDraftCard thread={thread} agent={agent} agents={agents} act={act} />
        <KeyAskCard thread={thread} agent={agent} agents={agents} act={act} />
        <BotDraftCard thread={thread} agent={agent} agents={agents} act={act} />
        {phone && activity && <div className="phone-current">{activity}</div>}
        <Composer
          key={thread.id}
          replyRef={reply}
          messages={messages}
          threadId={thread.id}
          name={agent.name}
          projectId={agent.projectId}
          bots={[agent.id]}
          idea={waits.idea}
          onWriting={() => void teamApi.getReady(thread.id).catch(() => undefined)}
          onStop={
            thread.state === 'working' && !thread.compacting
              ? () => void act(() => teamApi.stop(thread.id))
              : undefined
          }
          above={['new', 'idle', 'stopped'].includes(thread.state) && <FollowUps {...waits} />}
          onSend={async (text, files, requestId, quote) => {
            following.current = true;
            await teamApi.send(thread.id, text, files, false, requestId, quote);
            if (leftUnread) onLeaveUnread(null);
            waits.sent(text);
            void Promise.all([load(), onChanged()]).catch((e: Error) => setError(e.message));
          }}
        />

        {asking === 'folder' && (
          <BotFolderDialog
            agent={agent}
            agents={agents}
            onChanged={onChanged}
            onClose={() => setAsking(null)}
          />
        )}
        {asking === 'memory' && (
          <MemoryDialog
            agent={agent}
            onClose={() => {
              setAsking(null);
              void load();
            }}
          />
        )}
        {asking === 'library' && <LibraryDialog agent={agent} onClose={() => setAsking(null)} />}
        {asking === 'pins' && (
          <PinnedMessages agent={agent} onClose={() => setAsking(null)} onChanged={load} />
        )}
        {asking === 'copy' && (
          <CopyDialog
            name={agent.name}
            projectId={agent.projectId}
            note={`Its role, instructions, models and permissions go along. Its chats, what it remembers, sign-ins, tools and skills stay here, and later changes here do not reach the copy.${
              Array.isArray(agent.rules?.talksTo)
                ? ' It may not write to other bots there until you allow it.'
                : ''
            }`}
            copy={async (picked) =>
              (await teamApi.copyAgent(agent.id, picked)).map(({ project, name }) =>
                name === agent.name
                  ? `${name} is in ${project} now.`
                  : `${project} has a bot of that name, so the copy is called ${name}.`,
              )
            }
            onClose={() => {
              setAsking(null);
              void onChanged();
            }}
          />
        )}
        {asking === 'rename' && (
          <RenameThread thread={thread} onClose={() => setAsking(null)} onRenamed={onChanged} />
        )}
        <ConfirmDelete
          hideTrigger
          open={asking === 'fresh'}
          onDismiss={() => setAsking(null)}
          label="Start over"
          heading={`Start over with ${agent.name}?`}
          message="It forgets the details but gets a summary of the last part. The messages here stay."
          confirmLabel="Start over"
          tone="primary"
          icon={null}
          onConfirm={() => act(() => teamApi.fresh(thread.id))}
        />
        <ConfirmDelete
          hideTrigger
          open={asking === 'delete'}
          onDismiss={() => setAsking(null)}
          label={`Delete ${agent.name}`}
          heading={`Delete ${agent.name}?`}
          message="Its conversations are deleted and open work is cancelled. Files it changed stay as they are."
          onConfirm={() => act(() => teamApi.deleteAgent(agent.id))}
        />
      </section>
      {browsing && (
        <BrowserPanel
          key={thread.id}
          threadId={thread.id}
          name={agent.name}
          color={agent.color}
          working={thread.state === 'working'}
          onSay={async (text, now, requestId) => {
            following.current = true;
            await teamApi.send(thread.id, text, undefined, now, requestId);
            void Promise.all([load(), onChanged()]).catch((e: Error) => setError(e.message));
          }}
          onVault={onVault}
          onSaveSignIn={(url) => onSaveSignIn(agent.id, thread.id, url)}
          onClose={() => setBrowsing(false)}
        />
      )}
    </>
  );
}

/** A bot asks for an app of this computer, or before it presses something serious there. */
export function DesktopCard({
  threadId,
  name,
  desktop,
  act,
}: {
  threadId: number;
  name: string;
  desktop: NonNullable<TeamThread['desktop']>;
  act: (action: () => Promise<unknown>) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const { asked } = desktop;
  if (!asked) return null;
  const answer = async (allow: boolean) => {
    setBusy(true);
    await act(() => teamApi.desktopAllow(threadId, asked.id, allow));
    setBusy(false);
  };
  return (
    <section className="team-ask" aria-label={`${name} asks`}>
      <h3>{asked.text}</h3>
      <p className="muted">
        {asked.kind === 'app'
          ? `${name} can then read and use everything in ${asked.about}, until this task is done. Its AI tool sends what it reads to its provider. Stop, or Esc twice, ends it at once.`
          : 'Look at the window first if you are not sure what it does.'}
      </p>
      {isRemoteClient() ? (
        <p className="muted">Answer this on the computer that runs ProjectBot.</p>
      ) : (
        <div className="team-ask-actions">
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() => void answer(true)}
          >
            {asked.kind === 'app' ? 'Allow for this task' : 'Allow once'}
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => void answer(false)}>
            Do not allow
          </button>
        </div>
      )}
    </section>
  );
}

/** What a bot has open in its browser, and what it asks there. */
export function PageCard({
  threadId,
  name,
  page,
  browsing,
  onOpen,
  onSaveSignIn,
  act,
}: {
  threadId: number;
  name: string;
  page: NonNullable<TeamThread['browser']>;
  browsing: boolean;
  onOpen: () => void;
  onSaveSignIn: (url: string) => void;
  act: (action: () => Promise<unknown>) => Promise<void>;
}) {
  // Beside or over the chat, the browser asks it.
  if (browsing) return null;
  const question = page.signIn ?? page.press;
  if (question)
    return (
      <section className="team-ask" aria-label={`${name} asks`}>
        <h3>{page.asked}</h3>
        <p className="muted">
          On {page.url.slice(0, 200)}.{' '}
          {page.signIn
            ? `${name} does not see the password.`
            : 'Look at the page first if you are not sure what it does.'}
        </p>
        <div className="team-ask-actions">
          <PageAnswer threadId={threadId} question={question} act={act} />
          {page.press && (
            <button type="button" className="btn" onClick={onOpen}>
              See the page
            </button>
          )}
        </div>
      </section>
    );
  if (page.control === 'bot' && maySaveSignIn(page))
    return (
      <section className="team-ask" aria-label={`${name} asks`}>
        <h3>{page.asked}</h3>
        <p className="muted">
          On {page.url.slice(0, 200)}. Save the sign-in and {name} uses it now and next time,
          without being shown the password. Or open the browser and sign in yourself.
        </p>
        <div className="team-ask-actions">
          <button type="button" className="btn btn-primary" onClick={() => onSaveSignIn(page.url)}>
            Save the sign-in
          </button>
          <button type="button" className="btn" onClick={onOpen}>
            Open the browser
          </button>
        </div>
      </section>
    );
  return (
    <button type="button" className="team-page" onClick={onOpen}>
      <GlobeIcon />
      <span>
        <strong className="truncate">{page.asked ?? (page.title || page.url || 'Browser')}</strong>
        <small className="truncate">
          {page.control === 'owner'
            ? `You have the browser. ${name} waits until you give it back`
            : page.asked
              ? `${name} needs you in its browser`
              : page.mark
                ? `Marked: ${page.mark}`
                : page.url || 'Opening a page…'}
        </small>
      </span>
      <span className="btn btn-sm">
        {page.asked || page.control === 'owner' ? 'Open' : page.mark ? 'See it' : 'Watch'}
      </span>
    </button>
  );
}

type TimelineItem =
  | {
      kind: 'message';
      message: TeamDelivery;
      deferReplies: ReadonlySet<string>;
      deferWriting: boolean;
      deferAnswer: boolean;
    }
  | { kind: 'reply'; message: TeamDelivery; reply: NonNullable<TeamDelivery['replies']>[number] }
  | { kind: 'writing'; message: TeamDelivery }
  | { kind: 'answer'; message: TeamDelivery };

const EMPTY_SET: ReadonlySet<string> = new Set();

/** Keep bot replies, streaming text and final answers in chronological order around pending messages. */
function buildTimeline(messages: TeamDelivery[]): TimelineItem[] {
  if (messages.length <= 1)
    return messages.map((message) => ({
      kind: 'message',
      message,
      deferReplies: EMPTY_SET,
      deferWriting: false,
      deferAnswer: false,
    }));
  const after = new Map<number, { at: string; order: number; item: TimelineItem }[]>();
  const pushAfter = (index: number, at: string, order: number, item: TimelineItem) => {
    const list = after.get(index) ?? [];
    list.push({ at, order, item });
    after.set(index, list);
  };
  const lastBefore = (fromIndex: number, timestamp: string) => {
    let target = -1;
    for (let j = fromIndex + 1; j < messages.length; j++) {
      if (messages[j]!.createdAt < timestamp) target = j;
    }
    return target;
  };

  const heads: TimelineItem[] = messages.map((m, i) => {
    let deferReplies: Set<string> | null = null;
    let deferWriting = false;
    let deferAnswer = false;
    if (i < messages.length - 1) {
      for (const reply of m.replies ?? []) {
        const target = lastBefore(i, reply.at);
        if (target > i) {
          (deferReplies ??= new Set()).add(reply.id);
          pushAfter(target, reply.at, 0, { kind: 'reply', message: m, reply });
        }
      }
      if (m.answer && m.endedAt) {
        const target = lastBefore(i, m.endedAt);
        if (target > i) {
          deferAnswer = true;
          pushAfter(target, m.endedAt, 1, { kind: 'answer', message: m });
        }
      }
      if (m.writing) {
        deferWriting = true;
        pushAfter(messages.length - 1, '\uffff', 2, { kind: 'writing', message: m });
      }
    }
    return {
      kind: 'message',
      message: m,
      deferReplies: deferReplies ?? EMPTY_SET,
      deferWriting,
      deferAnswer,
    };
  });

  const out: TimelineItem[] = [];
  for (let i = 0; i < heads.length; i++) {
    out.push(heads[i]!);
    const deferred = after.get(i);
    if (deferred) {
      deferred.sort((a, b) => a.at.localeCompare(b.at) || a.order - b.order);
      for (const entry of deferred) out.push(entry.item);
    }
  }
  return out;
}

function BotUpdate({
  agentId,
  avatar,
  image,
  color,
  name,
  text,
  at,
  replyId,
  actions,
}: {
  agentId: number;
  avatar?: number | null;
  image?: string | null;
  color?: string | null;
  name: string;
  text: string;
  at?: string;
  replyId?: string;
  actions?: ReactNode;
}) {
  return (
    <article
      className={at ? 'team-answer' : 'team-answer is-live'}
      data-reply={replyId}
      aria-hidden={at ? undefined : true}
    >
      <AgentAvatar id={agentId} size={32} avatar={avatar} image={image} color={color} />
      <div>
        <div className="team-answer-bubble">
          <div className="team-answer-head">
            <strong>{name}</strong>
            {at && <time dateTime={at}>{clock(at)}</time>}
            {actions}
          </div>
          <div className="team-text" dir="auto">
            {at ? <Answer text={text} /> : renderText(text)}
          </div>
        </div>
      </div>
    </article>
  );
}

function BotAnswer({
  message: m,
  agentId,
  avatar,
  image,
  color,
  name,
  act,
  onBranch,
  onReply,
  onUnread,
}: {
  message: TeamDelivery;
  agentId: number;
  avatar?: number | null;
  image?: string | null;
  color?: string | null;
  name: string;
  act: (action: () => Promise<unknown>) => Promise<void>;
  onBranch: (threadId: number) => void;
  onReply: (ref: ChatReference) => void;
  onUnread: (messageId: number) => void;
}) {
  if (!m.answer) return null;
  return (
    <article className="team-answer" data-reply={m.answerId ?? 'answer'}>
      <AgentAvatar id={agentId} size={32} avatar={avatar} image={image} color={color} />
      <div>
        <div className="team-answer-bubble">
          <div className="team-answer-head">
            <strong>{name}</strong>
            <time dateTime={m.endedAt ?? m.createdAt}>{clock(m.endedAt ?? m.createdAt)}</time>
            {m.endedAt && (
              <MessageActions
                message={m}
                part="answer"
                act={act}
                onReply={onReply}
                onBranch={onBranch}
                onUnread={m.from.kind === 'owner' || m.kind === 'routine' ? onUnread : undefined}
              />
            )}
          </div>
          <div className="team-text">
            <Answer text={m.answer} />
          </div>
        </div>
        {(m.work || m.did) && (
          <div className="team-meta-row">
            <Changes work={m.work} />
            <Did did={m.did} />
          </div>
        )}
        <Remembered notes={m.noted} act={act} />
      </div>
    </article>
  );
}

const NO_CALLS: SpecialistRun[] = [];
function QuotedMessage({
  quote,
  name,
  threadId,
}: {
  quote: TeamDelivery['quote'];
  name: string;
  threadId: number;
}) {
  const [params] = useSearchParams();
  if (!quote) return <span className="message-quote">Original message unavailable</span>;
  const search = new URLSearchParams(params);
  search.set('chat', String(threadId));
  search.set('message', String(quote.messageId));
  return (
    <Link
      className="message-quote"
      to={{ search: search.toString() }}
      state={{ jump: true, part: quote.part }}
    >
      <strong>{quote.part === 'body' ? 'You' : name}</strong>
      <span>{quote.text}</span>
    </Link>
  );
}

/** Drawn again only when it changed: a long chat has hundreds. */
const Message = memo(function Message({
  message: m,
  calls,
  agentId,
  agentAvatar,
  agentImage,
  agentColor,
  name,
  threadId,
  act,
  onBranch,
  onReply,
  onUnread,
  deferReplies = EMPTY_SET,
  deferWriting = false,
  deferAnswer = false,
}: {
  message: TeamDelivery;
  calls: SpecialistRun[];
  agentId: number;
  agentAvatar?: number | null;
  agentImage?: string | null;
  agentColor?: string | null;
  name: string;
  threadId: number;
  act: (action: () => Promise<unknown>) => Promise<void>;
  onBranch: (threadId: number) => void;
  onReply: (ref: ChatReference) => void;
  onUnread: (messageId: number) => void;
  deferReplies?: ReadonlySet<string>;
  deferWriting?: boolean;
  deferAnswer?: boolean;
}) {
  const sent = m.from.kind === 'agent' && m.from.threadId === threadId;
  const status = <Status message={m} act={act} />;
  const [deleting, setDeleting] = useState(false);
  const edit = async () => {
    const thread = await teamApi.edit(m.id);
    keepDraft(thread.id, m.body);
    bringFiles(thread.id, m.files ?? []);
    focusNext = thread.id;
    onBranch(thread.id);
  };
  // Its answer comes back as a message of its own, further down.
  if (sent)
    return (
      <Relay
        id={m.to.agentId}
        label={`${m.kind === 'update' ? 'Told' : 'Asked'} ${m.to.name}`}
        at={m.createdAt}
        text={m.body}
        context={m.context}
        open={m.held}
      >
        {status}
      </Relay>
    );
  // A pin needs its original target even when a retry replaces an otherwise empty turn.
  if (
    m.from.kind === 'owner' &&
    m.again &&
    !m.pinned?.length &&
    !m.reactions &&
    !m.quoted &&
    !m.answer &&
    !m.replies?.length &&
    !m.work &&
    !m.did &&
    calls.length === 0
  )
    return null;
  // A line from the app itself: a routine that keeps failing, or why the bot speaks up now.
  const notice = m.from.kind === 'agent' && m.from.agentId === null && m.kind === 'update';
  if (notice && m.quiet) return null;
  if (notice && !m.answer && !m.reason)
    return <p className="team-notice is-inline">{m.body.split('\n')[0]}</p>;
  // A routine with nothing to tell stays one quiet line.
  if (m.quiet)
    return (
      <p className="team-day">
        {m.from.kind === 'agent' ? m.from.name : ''}: nothing new, {clock(m.endedAt ?? m.createdAt)}
      </p>
    );
  return (
    <div className="team-turn">
      {m.from.kind === 'owner' ? (
        <div className="team-owner">
          <SentFiles files={m.files} />
          <div className="team-bubble-row">
            <MessageActions
              message={m}
              part="body"
              act={act}
              onReply={onReply}
              onEdit={m.endedAt ? edit : undefined}
              onDelete={m.endedAt ? () => setDeleting(true) : undefined}
            />
            {(m.body || m.quote !== undefined) && (
              <div className="team-bubble" dir="auto">
                {m.quote !== undefined && (
                  <QuotedMessage quote={m.quote} name={name} threadId={threadId} />
                )}
                {renderText(m.body)}
              </div>
            )}
          </div>
          {deleting && (
            <ConfirmDelete
              hideTrigger
              open
              onDismiss={() => setDeleting(false)}
              label="Delete this message"
              heading="Delete this message and its answer?"
              message="Copies in other threads go too, and what bots asked each other for it, also in their own chats. They go on from a summary of the rest. This cannot be undone. The AI tool’s own history and notes on this computer and the service behind it may still have it, so change a password that was in it."
              onConfirm={async () => {
                await teamApi.removeMessage(m.id);
                await act(async () => undefined);
              }}
            />
          )}
        </div>
      ) : notice ? (
        <p className="team-day">{m.body.split('\n')[0]}</p>
      ) : (
        <Relay
          id={m.kind === 'routine' ? agentId : (m.from.agentId ?? 0)}
          label={
            m.kind === 'routine'
              ? `Routine: ${m.from.name}`
              : `${m.from.name} ${m.kind === 'result' ? 'answered' : m.kind === 'update' ? 'wrote' : 'asked'}`
          }
          at={m.createdAt}
          text={m.body}
          context={m.context}
        />
      )}
      {calls.map((run) => (
        <SubagentCall key={run.id} run={run} act={act} />
      ))}
      {m.replies
        ?.filter((reply) => !deferReplies.has(reply.id))
        .map((reply) => (
          <BotUpdate
            key={reply.id}
            agentId={agentId}
            avatar={agentAvatar}
            image={agentImage}
            color={agentColor}
            name={name}
            text={reply.text}
            at={reply.at}
            replyId={reply.id}
            actions={<MessageActions message={m} part={reply.id} act={act} onReply={onReply} />}
          />
        ))}
      {m.writing && !deferWriting && (
        <BotUpdate
          agentId={agentId}
          avatar={agentAvatar}
          image={agentImage}
          color={agentColor}
          name={name}
          text={m.writing}
        />
      )}
      {m.answer && !deferAnswer && (
        <BotAnswer
          message={m}
          agentId={agentId}
          avatar={agentAvatar}
          image={agentImage}
          color={agentColor}
          name={name}
          act={act}
          onBranch={onBranch}
          onReply={onReply}
          onUnread={onUnread}
        />
      )}
      {!m.answer && (m.work || m.did) && (
        <div className="team-meta-row">
          <Changes work={m.work} />
          <Did did={m.did} />
        </div>
      )}
      {status}
    </div>
  );
});

/** Each call belongs to the turn it was made in: the last one that had begun by then. */
function groupCalls(messages: TeamDelivery[], calls: SpecialistRun[], threadId: number) {
  const turns = messages.filter(
    (m) => m.startedAt && !(m.from.kind === 'agent' && m.from.threadId === threadId),
  );
  const groups = new Map<number, SpecialistRun[]>();
  for (const run of [...calls].sort((a, b) => a.id - b.id)) {
    const turn = turns.filter((m) => m.startedAt! <= run.createdAt).at(-1);
    if (turn) groups.set(turn.id, [...(groups.get(turn.id) ?? []), run]);
  }
  return groups;
}

const CALL_WORDS: Record<SpecialistRun['status'], string> = {
  queued: 'Waiting',
  running: 'Working',
  completed: 'Done',
  failed: 'Failed',
  cancelled: 'Stopped',
};

/** One job given to a subagent: who did it, on which model, and what came back. */
export function SubagentCall({
  run,
  act,
}: {
  run: SpecialistRun;
  act: (action: () => Promise<unknown>) => Promise<void>;
}) {
  const on = (i: number) => {
    const { providerId, model, reasoningEffort } = run.attempts[i]!.target;
    return targetText({ providerId, model, reasoningEffort, accountId: null });
  };
  const last = run.attempts.length - 1;
  const open = run.status === 'queued' || run.status === 'running';
  return (
    <div className="team-relay">
      <details>
        <summary>
          <ChevronRightIcon size={14} className="changes-chevron" />
          <SubagentIcon size={20} />
          <strong>
            {run.by ? `${run.by} called ${run.specialistName}` : `Subagent ${run.specialistName}`}
          </strong>
          {last >= 0 && <ProviderIcon id={run.attempts[last]!.target.providerId} />}
          <span className="team-relay-text">
            {last >= 0 ? `${on(last)}${last > 0 ? ', a backup' : ''} · ` : ''}
            {plainLine(run.task)}
          </span>
          <span className={`team-call-state is-${run.status}`}>
            {run.status === 'running' && (
              <span className="team-live is-pulsing" aria-hidden="true" />
            )}
            {CALL_WORDS[run.status]}
          </span>
        </summary>
        <div className="team-text">
          {renderText(run.task)}
          {run.attempts.map((a, i) =>
            a.reason && a.outcome !== 'completed' ? (
              <p key={i} className="muted team-attempt">
                <ProviderIcon id={a.target.providerId} size={14} />
                <span>
                  {on(i)} could not do it: {a.reason}
                </span>
              </p>
            ) : null,
          )}
          {run.answer && (
            <>
              <h4>Answer</h4>
              <Answer text={run.answer} />
            </>
          )}
          {run.error && <p className="team-call-error">{run.error}</p>}
          {run.files.length > 0 && <p className="muted">Files: {run.files.join(', ')}</p>}
        </div>
      </details>
      {open && (
        <div className="team-status">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => void act(() => specialistsApi.cancel(run.id))}
          >
            <StopIcon />
            Stop {run.specialistName}
          </button>
        </div>
      )}
    </div>
  );
}

/** Something said between bots: one line, with the words a click away. */
export function Relay({
  id,
  label,
  at,
  text,
  context,
  open,
  children,
}: {
  id: number;
  label: string;
  at: string;
  text: string;
  context: string | null;
  /** Shown in full from the start. */
  open?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <div className="team-relay">
      <details open={open}>
        <summary>
          <ChevronRightIcon size={14} className="changes-chevron" />
          <TeamAvatar id={id} size={24} />
          <strong>{label}</strong>
          <span className="team-relay-text">{plainLine(text)}</span>
          <time dateTime={at}>{clock(at)}</time>
        </summary>
        <div className="team-text" dir="auto">
          {renderText(text)}
          {context && (
            <>
              <h4>Went along from the conversation</h4>
              {renderText(context)}
            </>
          )}
        </div>
      </details>
      {children}
    </div>
  );
}

const STATUS_WORDS: Partial<Record<TeamDelivery['status'], string>> = {
  queued: 'Queued',
  failed: 'Failed',
  interrupted: 'Stopped',
  cancelled: 'Cancelled',
  unconfirmed: 'Not confirmed',
};

/** Nothing while all is well: the line under the messages says what the agent is doing. */
export function Status({
  message: m,
  act,
  named,
}: {
  message: TeamDelivery;
  /** One of several with the same words: say whose it is. */
  named?: boolean;
  act: (action: () => Promise<unknown>) => Promise<void>;
}) {
  if (m.held)
    return (
      <div className="team-status is-held">
        <span>Waits for your OK</span>
        <button
          type="button"
          className="btn btn-sm btn-primary"
          onClick={() => void act(() => teamApi.release(m.id, true))}
        >
          Send to {m.to.name}
        </button>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => void act(() => teamApi.release(m.id, false))}
        >
          Don’t send
        </button>
      </div>
    );
  const words = STATUS_WORDS[m.status];
  if (!words || (m.retryGroup && m.retryGroup.lastId !== m.id)) return null;
  const byOwner = m.status === 'interrupted' && m.reason === 'You stopped it';
  const restart = m.status === 'interrupted' && !m.again ? restartNotice(m.reason) : null;
  const retryable =
    !m.again && (m.status === 'failed' || m.status === 'interrupted' || m.status === 'unconfirmed');
  const bad = retryable && !byOwner && !restart;
  const label = m.again ? 'Retried' : (restart ?? words);
  const action = restart ? 'Resume' : 'Retry';
  return (
    <div className={`team-status${bad ? ' is-bad' : ''}`}>
      {(!m.behind || named || m.reason) && (
        <span>
          {named && `${m.to.name}: `}
          {label}
          {!m.again && m.reason && !byOwner && !restart ? `: ${m.reason}` : ''}
        </span>
      )}
      {m.status === 'queued' && (
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => void act(() => teamApi.cancel(m.id))}
        >
          <CloseIcon size={14} />
          Cancel
        </button>
      )}
      {retryable && m.kind !== 'result' && (
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => void act(() => teamApi.retry(m.id, m.retryGroup?.count))}
        >
          {m.retryGroup ? `${action} ${m.retryGroup.count} messages` : action}
        </button>
      )}
    </div>
  );
}

const draftKey = (id: number | string) => `pb-team-draft-${id}`;
const quoteKey = (id: number | string) => `pb-team-quote-${id}`;
const receiptKey = (id: number | string) => `pb-team-send-${id}`;
// File drafts keep the same array across tab switches. Replacing a file produces a new array.
const pendingSends = new WeakMap<FileUpload[], { text: string; id: string; quote?: string }>();
/** Leave the quoted words with their source, even while a draft is saved. */
function quoteOf(id: number | string): ChatReference | undefined {
  if (typeof id !== 'number') return;
  try {
    const ref = JSON.parse(localStorage.getItem(quoteKey(id)) ?? 'null') as ChatReference | null;
    if (
      ref &&
      Number.isSafeInteger(ref.messageId) &&
      ref.messageId > 0 &&
      typeof ref.part === 'string'
    )
      return { messageId: ref.messageId, part: ref.part };
  } catch {
    // Storage may be disabled.
  }
}
/** A message not sent yet. It is still there after the browser was closed. */
const draftOf = (id: number | string) => {
  try {
    return localStorage.getItem(draftKey(id)) ?? '';
  } catch {
    return '';
  }
};
const keepDraft = (id: number | string, text: string, quote?: ChatReference) => {
  try {
    const ref = JSON.stringify(quote);
    if (!text || draftOf(id) !== text || JSON.stringify(quoteOf(id)) !== ref)
      localStorage.removeItem(receiptKey(id));
    if (ref) localStorage.setItem(quoteKey(id), ref);
    else localStorage.removeItem(quoteKey(id));
    if (text) localStorage.setItem(draftKey(id), text);
    else localStorage.removeItem(draftKey(id));
  } catch {
    // Storage full or off: it lasts as long as the page.
  }
};
/** Only text and the reply reference survive a reload. */
function draftReceipt(id: number, text: string, hasFiles: boolean): string {
  const fresh = crypto.randomUUID();
  try {
    if (hasFiles || !text || draftOf(id) !== text) {
      localStorage.removeItem(receiptKey(id));
      return fresh;
    }
    const pending = localStorage.getItem(receiptKey(id));
    if (pending) return pending;
    localStorage.setItem(receiptKey(id), fresh);
  } catch {
    // The mounted composer also remembers the last attempt.
  }
  return fresh;
}
/** The conversation whose box the owner goes on typing in, once it shows. */
let focusNext: number | null = null;

/** Floating pill to scroll back to the latest message after reading earlier ones. */
export function JumpToBottom({ hasNew, onClick }: { hasNew: boolean; onClick: () => void }) {
  return (
    <button type="button" className="team-jump-bottom" onClick={onClick}>
      {hasNew && <span className="team-live is-pulsing" aria-hidden="true" />}
      <ArrowDownIcon size={14} />
      <span>{hasNew ? 'New messages' : 'Jump to latest'}</span>
    </button>
  );
}

export function Composer({
  threadId,
  messages,
  replyRef,
  name,
  idea,
  onSend,
  onWriting,
  onStop,
  stopLabel,
  mentions,
  onMention,
  above,
  projectId,
  bots,
}: {
  threadId: number | string;
  messages?: TeamDelivery[] | null;
  replyRef?: Ref<(ref: ChatReference) => void>;
  name: string;
  projectId: number;
  /** Who gets the message. */
  bots: number[];
  /** Over the box, such as whom the message is for. */
  above?: React.ReactNode;
  /** A suggestion the owner picked: put in the box, not sent. */
  idea: { text: string } | null;
  onSend: (
    text: string,
    files: FileUpload[],
    requestId?: string,
    quote?: ChatReference,
  ) => Promise<void>;
  /** With the first letter of a message. */
  onWriting?: () => void;
  /** Keep Stop available alongside a draft without duplicating it in the activity row. */
  onStop?: () => void;
  stopLabel?: string;
  /** Optional `@` member picker entries for channels. */
  mentions?: { id: number; name: string; sub?: string; icon?: ReactNode }[];
  onMention?: (id: number) => void;
}) {
  const [text, setText] = useState(() => draftOf(threadId));
  const [quote, setQuote] = useState(() => quoteOf(threadId));
  const source = quote && messages?.find((m) => m.id === quote.messageId);
  const [interim, setInterim] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const shown = useFiles(threadId);
  const [over, setOver] = useState(false);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [mentionDismissed, setMentionDismissed] = useState(false);
  const [lastMentionQuery, setLastMentionQuery] = useState<string | null>(null);
  const mentionMatch = mentions?.length ? /^@([^\s\n]*)$/.exec(text) : null;
  const mentionQuery = mentionMatch ? mentionMatch[1]! : null;
  if (mentionQuery !== lastMentionQuery) {
    setLastMentionQuery(mentionQuery);
    setMentionIndex(0);
    setMentionDismissed(false);
  }
  const mentionOptions =
    mentionQuery !== null && !mentionDismissed && mentions
      ? mentions.filter((m) => m.name.toLowerCase().includes(mentionQuery.toLowerCase()))
      : [];
  const mentionOpen = mentionOptions.length > 0;
  const activeMention = mentionOptions[mentionIndex % Math.max(1, mentionOptions.length)];
  const pickMention = (id: number) => {
    onMention?.(id);
    setText('');
    setMentionDismissed(false);
    setMentionIndex(0);
    box.current?.focus();
  };
  const displayed = interim ? mergeSpoken(text, interim) : text;
  const ready = (!!text.trim() || shown.files.length > 0) && !shown.reading && !sending;
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => keepDraft(threadId, text, quote), [threadId, text, quote]);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [displayed]);
  useImperativeHandle(
    replyRef,
    () => (ref) => {
      setQuote(ref);
      box.current?.focus();
    },
    [],
  );

  const [taken, setTaken] = useState(idea);
  if (idea !== taken) {
    setTaken(idea);
    // It takes the place of another suggestion, and never of what the owner wrote.
    if (idea)
      setText(text.trim() && text !== taken?.text ? `${text.trimEnd()}\n${idea.text}` : idea.text);
  }
  useEffect(() => {
    if (idea) box.current?.focus();
  }, [idea]);
  useEffect(() => {
    if (focusNext !== threadId) return;
    focusNext = null;
    const el = box.current;
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
  }, [threadId]);

  async function send(event?: FormEvent) {
    event?.preventDefault();
    if (!ready) return;
    const sent = shown.files;
    setSending(true);
    setError('');
    try {
      let pending = pendingSends.get(sent);
      const ref = JSON.stringify(quote);
      if (typeof threadId === 'number' && (pending?.text !== text || pending.quote !== ref)) {
        pending = { text, id: draftReceipt(threadId, text, sent.length > 0), quote: ref };
        pendingSends.set(sent, pending);
      }
      if (quote) await onSend(text, shown.uploads(), pending?.id, quote);
      else await onSend(text, shown.uploads(), pending?.id);
      pendingSends.delete(sent);
      setQuote((value) => (value === quote ? undefined : value));
      setText((value) => (value === text ? '' : value));
      shown.clear(sent);
    } catch (e) {
      setError((e as Error).message);
    }
    setSending(false);
    box.current?.focus();
  }
  const composerPrefs = useComposerPrefs();
  const skills = useSkillPicker(text, setText, projectId, bots);
  const onKeyDown = (e: KeyboardEvent) => {
    if (mentionOpen) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const step = e.key === 'ArrowDown' ? 1 : -1;
        setMentionIndex((i) => (i + step + mentionOptions.length) % mentionOptions.length);
        return;
      }
      if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey && !e.nativeEvent.isComposing) {
        if (activeMention) {
          e.preventDefault();
          pickMention(activeMention.id);
          return;
        }
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setMentionDismissed(true);
        return;
      }
    }
    if (skills.onKeyDown(e)) return;
    if (e.key === 'Escape' && quote && !e.nativeEvent.isComposing) {
      e.preventDefault();
      e.stopPropagation();
      setQuote(undefined);
      return;
    }
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
    if (composerPrefs.ctrlEnterSend) {
      if (!e.ctrlKey && !e.metaKey) return;
    } else {
      if (e.shiftKey) return;
      // On a touch keyboard Enter is the only way to a new line.
      if (window.matchMedia?.('(pointer: coarse)').matches) return;
    }
    e.preventDefault();
    void send();
  };
  return (
    <form
      className={`team-composer${over ? ' is-over' : ''}`}
      onSubmit={send}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        setOver(false);
        void shown.add(droppedFiles(e.dataTransfer));
      }}
    >
      {(error || shown.error) && (
        <div className="error-banner" role="alert">
          {error || shown.error}
        </div>
      )}
      {above}
      {quote && (
        <div className="message-quote-draft">
          <ReplyIcon size={16} />
          <div className="message-quote">
            <strong>Replying to {quote.part === 'body' ? 'your message' : name}</strong>
            <span>
              {(source && quoteText(messageText(source, quote.part))) ||
                `Message #${quote.messageId}`}
            </span>
          </div>
          <button
            type="button"
            className="icon-round"
            aria-label="Cancel reply"
            title="Cancel reply"
            onClick={() => {
              setQuote(undefined);
              box.current?.focus();
            }}
          >
            <CloseIcon />
          </button>
        </div>
      )}
      <FileDrafts of={shown} />
      <div className="team-composer-box">
        {mentionOpen && (
          <div className="skill-picker" role="listbox" aria-label="Address a bot">
            <ul>
              {mentionOptions.map((m, i) => (
                <li
                  key={m.id}
                  role="option"
                  aria-selected={i === mentionIndex % mentionOptions.length}
                  onPointerDown={(e) => e.preventDefault()}
                  onPointerMove={() => setMentionIndex(i)}
                  onClick={() => pickMention(m.id)}
                >
                  {m.icon && (
                    <span className="skill-picker-icon" aria-hidden="true">
                      {m.icon}
                    </span>
                  )}
                  <span className="skill-picker-text">
                    <strong>@{m.name}</strong>
                    {m.sub && <span>{m.sub}</span>}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {!mentionOpen && skills.list}
        <AddFiles
          onPick={(files) => {
            void shown.add(files);
            box.current?.focus();
          }}
        />
        <textarea
          ref={box}
          dir="auto"
          rows={1}
          maxLength={12_000}
          spellCheck={composerPrefs.spellCheck}
          aria-label={`Message ${name}`}
          placeholder={`Message ${name}`}
          value={displayed}
          onChange={(e) => {
            if (!text.trim() && e.target.value.trim()) onWriting?.();
            setInterim('');
            setText(e.target.value);
          }}
          onKeyDown={onKeyDown}
          {...skills.box}
          onPaste={(e) => {
            const files = droppedFiles(e.clipboardData);
            // Copied from a document it comes as text with a picture of it. The text is meant.
            if (!files.length || e.clipboardData.getData('text/plain')) return;
            e.preventDefault();
            void shown.add(files);
          }}
        />
        <VoiceButton
          disabled={sending}
          onStart={() => onWriting?.()}
          onTranscript={(spoken) => {
            setInterim('');
            setText((cur) => mergeSpoken(cur, spoken));
            box.current?.focus();
          }}
          onInterim={setInterim}
          onError={setError}
        />
        {onStop && (
          <button
            type="button"
            className="team-stop"
            aria-label={stopLabel ?? `Stop ${name}`}
            title={stopLabel ?? 'Stop'}
            onClick={onStop}
          >
            <StopIcon size={16} />
          </button>
        )}
        {(!onStop || ready) && (
          <button type="submit" className="team-send" aria-label="Send" disabled={!ready}>
            <ArrowUpIcon size={18} strokeWidth={2} />
          </button>
        )}
      </div>
    </form>
  );
}

/** Everything the agents said to each other, newest first. */
export function Activity({
  projectId,
  visible,
  onOpen,
  onBack,
  showList,
}: {
  projectId: number;
  visible: boolean;
  onOpen: (threadId: number) => void;
  onBack: () => void;
  showList?: React.ReactNode;
}) {
  const [items, setItems] = useState<TeamDelivery[] | null>(null);
  useEffect(() => {
    if (!visible) return;
    return serialPoll(async () => setItems(await teamApi.exchanges(projectId)), 3000, {
      pauseWhenHidden: true,
    });
  }, [projectId, visible]);
  return (
    <section className="team-chat" aria-label="Team activity">
      <header className="team-chat-head">
        <button
          type="button"
          className="icon-round team-back"
          aria-label="Back to bots"
          onClick={onBack}
        >
          <ArrowLeftIcon />
        </button>
        {showList}
        <ActivityIcon size={18} className="team-head-icon" />
        <div className="team-chat-who">
          <h2>Team activity</h2>
          <p>What your bots say to each other, newest first</p>
        </div>
      </header>
      <div className="team-scroll" tabIndex={0}>
        <ul className="team-column team-feed">
          {items?.length === 0 && (
            <li className="team-empty-card">
              <ActivityIcon size={24} />
              <p>Nothing yet. Try asking one bot to get help from another.</p>
            </li>
          )}
          {items?.map((m) => (
            <li key={m.id}>
              <button type="button" onClick={() => onOpen(m.to.threadId)}>
                <TeamAvatar id={(m.from.kind === 'agent' && m.from.agentId) || 0} size={32} />
                <span className="team-feed-words">
                  <strong>
                    {m.from.kind === 'agent' ? m.from.name : 'You'}{' '}
                    {m.kind === 'result' ? 'answered' : m.kind === 'update' ? 'told' : 'asked'}{' '}
                    {m.to.name}
                  </strong>
                  <span>{plainLine(m.body)}</span>
                </span>
                <span className="team-feed-side">
                  <time dateTime={m.createdAt}>{formatRelative(m.createdAt)}</time>
                  {STATUS_WORDS[m.status] ?? (m.status === 'completed' ? 'Done' : 'Working')}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
