import { useKeepEnd } from './useKeepEnd';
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
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { Link, useNavigate } from 'react-router';
import type { SpecialistRun } from '../../../shared/specialists';
import {
  botsBeside,
  type TeamAgent,
  type TeamDelivery,
  type TeamThread,
} from '../../../shared/team';
import { ConfirmDelete } from '../components/ConfirmDelete';
import { ContextMenu, type ContextMenuItem } from '../components/ContextMenu';
import {
  ActivityIcon,
  ArchiveIcon,
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowUpIcon,
  BookmarkIcon,
  BranchIcon,
  ChevronRightIcon,
  ClockIcon,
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
  SkillIcon,
  SparklesIcon,
  StopIcon,
  SubagentIcon,
  TerminalIcon,
  TrashIcon,
} from '../components/icons';
import { CopyButton } from '../components/CopyButton';
import { ScreenUseButton } from '../components/ScreenUseButton';
import { Answer, renderText } from '../components/SessionChat';
import { specialistsApi } from '../components/specialistsApi';
import { targetText } from '../components/TargetList';
import { formatRelative } from '../format';
import { serialPoll } from '../lib/serialPoll';
import { useSteady } from '../lib/keepSame';
import { LibraryDialog } from './LibraryDialog';
import { MemoryDialog, Remembered } from './MemoryDialog';
import { CopyDialog } from './CopyDialog';
import { BotFolderDialog } from './BotFolderDialog';
import { FollowUps, useFollowUps } from './FollowUps';
import { Changes } from './Changes';
import { Did } from './Did';
import { AgentAvatar } from './AgentAvatar';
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
  whenWords,
} from './words';
import { PageAnswer } from './PageAnswer';
import { isRemoteClient } from '../remote';
import { teamApi } from './teamApi';
import { useAccounts } from '../components/useAccounts';
import { BrowserPanel } from './BrowserPanel';
import { ModelMenu } from './ModelMenu';
import { BotDraftCard } from './AgentDialog';
import { SkillDraftCard } from './SkillsPanel';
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
    'fresh' | 'delete' | 'rename' | 'copy' | 'memory' | 'library' | 'folder' | null
  >(null);
  const [browsing, setBrowsing] = useState(false);
  const accounts = useAccounts();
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
    if (visible && (more || thread.unread > 0))
      void teamApi.markRead(thread.id).catch(() => undefined);
  }, [visible, thread.id, thread.unread, ended]);

  // Another thread starts at its end, however far up the owner was in the last one.
  const scrolled = useRef(thread.id);
  const sig = `${thread.id}:${messages?.length ?? 0}:${messages?.at(-1)?.answer?.length ?? 0}:${thread.live.length}`;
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
  }, [messages, thread.id, thread.state, thread.live, thread.asks.length, place, oldest, sig]);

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
      sub: 'Website sign-ins and keys',
      icon: <KeyIcon />,
    },
    {
      command: 'tools',
      label: 'Tools and other apps',
      sub: 'Connect programs and services',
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
  const callsByTurn = useMemo(
    () => groupCalls(messages ?? [], calls, thread.id),
    [messages, calls, thread.id],
  );
  const actNow = useSteady(act);
  const openThread = useSteady(onSelectThread);
  const page = thread.browser;
  const hello = welcome(agent);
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
      <section className="team-chat" aria-label={`Conversation with ${agent.name}`}>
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
            name={agent.name}
            // Its first choice, also while a backup stands in: this is what a change replaces.
            target={thread.ownModel ?? agent.targets[0]!}
            only={
              thread.main
                ? undefined
                : {
                    on: !!thread.ownModel,
                    set: (on) =>
                      act(() => teamApi.threadModel(thread.id, on ? agent.targets[0]! : null)),
                  }
            }
            onChoose={(target) =>
              act(() =>
                thread.ownModel
                  ? teamApi.threadModel(thread.id, target)
                  : teamApi.updateAgent(agent.id, {
                      name: agent.name,
                      title: agent.title,
                      instructions: agent.instructions,
                      targets: [target, ...agent.targets.slice(1)],
                      switchAtPercent: agent.switchAtPercent,
                      rules: agent.rules,
                    }),
              )
            }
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

        {thread.onBackup && (
          <p className="team-notice">
            Using {targetText(thread.target!, accounts)} for now: {thread.onBackup.reason}
            {thread.onBackup.until ? `. Back to normal ${whenWords(thread.onBackup.until)}` : ''}
          </p>
        )}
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
        {context && context.percent >= 80 && !busy && (
          <p className="team-notice" title={context.detail}>
            This chat fills {context.percent}% of what {agent.name} can hold at once.{' '}
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void act(() => teamApi.compact(thread.id))}
            >
              Make room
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
                  <AgentAvatar id={agent.id} size={96} />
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
              {hasEarlier(oldest, thread.first, messages?.length ?? 0) && (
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
              {messages?.map((m, i) => (
                <Fragment key={m.id}>
                  {dayOf(m.createdAt) !== dayOf(messages[i - 1]?.createdAt) && (
                    <p className="team-day">{dayWords(m.createdAt)}</p>
                  )}
                  <div className="team-said" data-message={m.id}>
                    <Message
                      message={m}
                      calls={callsByTurn.get(m.id) ?? NO_CALLS}
                      agentId={agent.id}
                      name={agent.name}
                      threadId={thread.id}
                      act={actNow}
                      onBranch={openThread}
                    />
                  </div>
                </Fragment>
              ))}
              {thread.live && (
                <article className="team-answer is-live" aria-hidden="true">
                  <AgentAvatar id={agent.id} size={32} />
                  <div>
                    <div className="team-answer-head">
                      <strong>{agent.name}</strong>
                    </div>
                    <div className="team-text">{renderText(thread.live)}</div>
                  </div>
                </article>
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
              {thread.asks.map((ask) => (
                <AskCard key={ask.id} threadId={thread.id} ask={ask} name={agent.name} act={act} />
              ))}
              {/* A card above says it already. */}
              {words &&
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
                    <span>{words}</span>
                    {thread.state === 'working' && !thread.compacting && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => void act(() => teamApi.stop(thread.id))}
                      >
                        Stop
                      </button>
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
        <CraftSuggestCard agent={agent} agents={agents} visible={visible} onVault={onVault} />
        <SkillDraftCard thread={thread} agent={agent} agents={agents} act={act} />
        <BotDraftCard thread={thread} agent={agent} agents={agents} act={act} />
        <Composer
          key={thread.id}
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
          onSend={async (text, files) => {
            following.current = true;
            await teamApi.send(thread.id, text, files);
            waits.sent(text);
            await Promise.all([load(), onChanged()]);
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
          working={thread.state === 'working'}
          onSay={async (text, now) => {
            following.current = true;
            await teamApi.send(thread.id, text, undefined, now);
            await Promise.all([load(), onChanged()]);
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
        <strong className="truncate">{page.asked ?? (page.title || page.url)}</strong>
        <small className="truncate">
          {page.control === 'owner'
            ? `You have the browser. ${name} waits until you give it back`
            : page.asked
              ? `${name} needs you in its browser`
              : page.mark
                ? `Marked: ${page.mark}`
                : page.url}
        </small>
      </span>
      <span className="btn btn-sm">
        {page.asked || page.control === 'owner' ? 'Open' : page.mark ? 'See it' : 'Watch'}
      </span>
    </button>
  );
}

const NO_CALLS: SpecialistRun[] = [];
/** Drawn again only when it changed: a long chat has hundreds. */
const Message = memo(function Message({
  message: m,
  calls,
  agentId,
  name,
  threadId,
  act,
  onBranch,
}: {
  message: TeamDelivery;
  calls: SpecialistRun[];
  agentId: number;
  name: string;
  threadId: number;
  act: (action: () => Promise<unknown>) => Promise<void>;
  onBranch: (threadId: number) => void;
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
            {m.endedAt && (
              <span className="copy-button">
                <button
                  type="button"
                  aria-label="Edit in a new thread"
                  title="Edit in a new thread"
                  onClick={() => void act(edit)}
                >
                  <PencilIcon size={16} />
                </button>
                <button
                  type="button"
                  aria-label="Delete this message"
                  title="Delete"
                  onClick={() => setDeleting(true)}
                >
                  <TrashIcon size={16} />
                </button>
              </span>
            )}
            {m.body && <div className="team-bubble">{renderText(m.body)}</div>}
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
      {m.answer && (
        <article className="team-answer">
          <AgentAvatar id={agentId} size={32} />
          <div>
            <div className="team-answer-head">
              <strong>{name}</strong>
              <time dateTime={m.endedAt ?? m.createdAt}>{clock(m.endedAt ?? m.createdAt)}</time>
              <CopyButton text={m.answer} what="answer" />
              <span className="copy-button">
                <button
                  type="button"
                  aria-label="New thread from here"
                  title="New thread from here"
                  onClick={() => void act(async () => onBranch((await teamApi.branch(m.id)).id))}
                >
                  <BranchIcon size={16} />
                </button>
              </span>
            </div>
            <div className="team-text">
              <Answer text={m.answer} />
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
              <p key={i} className="muted">
                {on(i)} could not do it: {a.reason}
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
          <AgentAvatar id={id} size={24} />
          <strong>{label}</strong>
          <span className="team-relay-text">{plainLine(text)}</span>
          <time dateTime={at}>{clock(at)}</time>
        </summary>
        <div className="team-text">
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
  queued: 'Waiting',
  failed: 'Failed',
  interrupted: 'Stopped',
  cancelled: 'Withdrawn',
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
  if (!words) return null;
  const bad =
    !m.again && (m.status === 'failed' || m.status === 'interrupted' || m.status === 'unconfirmed');
  // "Stopped: You stopped it" says it twice.
  const byOwner = m.status === 'interrupted' && m.reason === 'You stopped it';
  return (
    <div className={`team-status${bad ? ' is-bad' : ''}`}>
      <span>
        {named && `${m.to.name}: `}
        {byOwner ? m.reason : words}
        {m.reason && !byOwner ? `: ${m.reason}` : ''}
        {m.again && '. Sent again below'}
      </span>
      {m.behind && (
        <button
          type="button"
          className="btn btn-sm"
          title={`Stops what ${m.to.name} is doing now`}
          onClick={() => void act(() => teamApi.now(m.id))}
        >
          Do it now
        </button>
      )}
      {m.status === 'queued' && (
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => void act(() => teamApi.cancel(m.id))}
        >
          Withdraw
        </button>
      )}
      {bad && m.kind !== 'result' && (
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => void act(() => teamApi.retry(m.id))}
        >
          Send again
        </button>
      )}
    </div>
  );
}

const draftKey = (id: number | string) => `pb-team-draft-${id}`;
/** A message not sent yet. It is still there after the browser was closed. */
const draftOf = (id: number | string) => {
  try {
    return localStorage.getItem(draftKey(id)) ?? '';
  } catch {
    return '';
  }
};
const keepDraft = (id: number | string, text: string) => {
  try {
    if (text) localStorage.setItem(draftKey(id), text);
    else localStorage.removeItem(draftKey(id));
  } catch {
    // Storage full or off: it lasts as long as the page.
  }
};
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
  name: string;
  projectId: number;
  /** Who gets the message. */
  bots: number[];
  /** Over the box, such as whom the message is for. */
  above?: React.ReactNode;
  /** A suggestion the owner picked: put in the box, not sent. */
  idea: { text: string } | null;
  onSend: (text: string, files: FileUpload[]) => Promise<void>;
  /** With the first letter of a message. */
  onWriting?: () => void;
  /** When set and the composer is empty, shows a stop button in place of Send. */
  onStop?: () => void;
  stopLabel?: string;
  /** Optional `@` member picker entries for channels. */
  mentions?: { id: number; name: string; sub?: string; icon?: ReactNode }[];
  onMention?: (id: number) => void;
}) {
  const [text, setText] = useState(() => draftOf(threadId));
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
  useEffect(() => keepDraft(threadId, text), [threadId, text]);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [displayed]);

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
      await onSend(text, shown.uploads());
      setText('');
      shown.clear(sent);
    } catch (e) {
      setError((e as Error).message);
    }
    setSending(false);
    box.current?.focus();
  }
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
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
    // On a touch keyboard Enter is the only way to a new line.
    if (window.matchMedia?.('(pointer: coarse)').matches) return;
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
          rows={1}
          maxLength={12_000}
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
        {onStop && !ready ? (
          <button
            type="button"
            className="team-stop"
            aria-label={stopLabel ?? `Stop ${name}`}
            title="Stop"
            onClick={onStop}
          >
            <StopIcon size={16} />
          </button>
        ) : (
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
                <AgentAvatar id={(m.from.kind === 'agent' && m.from.agentId) || 0} size={32} />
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
