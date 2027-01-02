import { useKeepEnd } from './useKeepEnd';
import { isNoAnswer } from '../lib/ask';
import { SentFiles } from './files';
import { hasEarlier, pastOf, usePast } from './usePast';
import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { Link } from 'react-router';
import type { Room, RoomPost } from '../../../shared/rooms';
import type { SpecialistRun } from '../../../shared/specialists';
import { ConfirmDelete } from '../components/ConfirmDelete';
import { ContextMenu } from '../components/ContextMenu';
import { Dropdown } from '../components/Dropdown';
import {
  ArrowLeftIcon,
  DownloadIcon,
  MoreVerticalIcon,
  PencilIcon,
  TeamIcon,
  TrashIcon,
} from '../components/icons';
import { CopyButton } from '../components/CopyButton';
import { Answer, renderText } from '../components/SessionChat';
import { specialistsApi } from '../components/specialistsApi';
import { serialPoll } from '../lib/serialPoll';
import { Changes } from './Changes';
import { Did } from './Did';
import { LiveSteps, TaskList } from './LiveSteps';
import { prefetchKept, useKept } from './useKept';
import { TeamAvatar, useTeamPicture } from './AgentAvatar';
import { AskCard } from './AskCard';
import { BrowserPanel } from './BrowserPanel';
import { Composer, JumpToBottom, PageCard, Relay, Status, SubagentCall } from './Conversation';
import { FollowUps, useFollowUps } from './FollowUps';
import { Remembered } from './MemoryDialog';
import { useSteady } from '../lib/keepSame';
import { teamApi } from './teamApi';
import { clock, dayOf, dayWords, plainLine } from './words';

const POLL_MS = 1500;
const FOLLOW_PX = 80;
const names = (list: string[]) => new Intl.ListFormat('en').format(list);

export function RoomFaces({ room, compact = false }: { room: Room; compact?: boolean }) {
  const size = compact ? 22 : 32;
  return (
    <span className={`room-faces${compact ? ' is-compact' : ''}`} aria-hidden="true">
      {room.members.slice(0, 2).map((m) => (
        <TeamAvatar key={m.agentId} id={m.agentId} size={size} />
      ))}
    </span>
  );
}

/** A channel among the bots: who is in it, and what happens there. */
export function RoomRow({
  room,
  current,
  onOpen,
  onContextMenu,
}: {
  room: Room;
  current: boolean;
  onOpen: () => void;
  onContextMenu?: (e: MouseEvent<HTMLButtonElement>) => void;
}) {
  const unread = current ? 0 : room.unread;
  const warm = () => {
    if (current) return;
    prefetchKept(`room ${room.id}`, () => teamApi.posts(room.id));
    prefetchKept(`room calls ${room.id}`, () => specialistsApi.runsOfRoom(room.id));
  };
  return (
    <button
      type="button"
      className={`team-row${unread ? ' is-unread' : ''}`}
      aria-current={current || undefined}
      onPointerEnter={warm}
      onFocus={warm}
      onClick={onOpen}
      onContextMenu={onContextMenu}
    >
      <RoomFaces room={room} />
      <span className="team-row-words">
        <span className="team-row-name">
          <span className="truncate">{room.name}</span>
          <span className="team-role">Channel</span>
        </span>
        <span
          className={`team-row-last${room.needsYou ? ' is-needs-you' : room.busy ? ' is-working' : ''}`}
        >
          {room.busy && !room.needsYou && (
            <span className="team-live is-pulsing" aria-hidden="true" />
          )}
          <span className="truncate">
            {room.needsYou
              ? 'Needs you'
              : room.busy
                ? 'Working'
                : room.last
                  ? `${room.last.who}: ${plainLine(room.last.text)}`
                  : names(room.members.map((m) => m.name))}
          </span>
        </span>
      </span>
      <span className="team-row-side">
        {room.last && <time dateTime={room.last.at}>{clock(room.last.at)}</time>}
        {unread > 0 ? (
          <span className="team-unread">
            <span aria-hidden="true">{unread}</span>
            <span className="sr-only">{` ${unread} unread`}</span>
          </span>
        ) : (
          room.needsYou && <span className="team-needs-dot" aria-hidden="true" />
        )}
      </span>
    </button>
  );
}

/** The messages a post stands for. One kept of a deleted bot has only its own number left. */
const numbersOf = (p: RoomPost): number[] => [
  ...new Set([...p.parts.map((m) => m.id), Number(p.key.slice(1))]),
];

/** Several bots and the owner in one conversation. */
const NO_CALLS: SpecialistRun[] = [];
export function RoomView({
  room,
  visible,
  onEdit,
  onVault,
  onSaveSignIn,
  onBack,
  onChanged,
  showList,
  find = null,
}: {
  room: Room;
  visible: boolean;
  /** A message to show, from the search. */
  find?: number | null;
  onEdit: () => void;
  onVault: () => void;
  onSaveSignIn: (agentId: number, threadId: number, url: string) => void;
  onBack: () => void;
  onChanged: () => Promise<void>;
  /** Desktop button to reopen the collapsed bot list. */
  showList?: ReactNode;
}) {
  const [posts, setPosts] = useKept<RoomPost[]>(`room ${room.id}`);
  const [called, setCalls] = useKept<SpecialistRun[]>(`room calls ${room.id}`);
  const calls = called ?? NO_CALLS;
  const waits = useFollowUps(room.projectId, visible);
  const [error, setError] = useState('');
  const [menu, setMenu] = useState<{ x: number; y: number; anchor: HTMLElement } | null>(null);
  const [deleting, setDeleting] = useState(false);
  /** 0: the lead, -1: everyone. */
  const [to, setTo] = useState(0);
  const [browsing, setBrowsing] = useState<number | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const [away, setAway] = useState(false);
  const [hasNew, setHasNew] = useState(false);
  const lastSeen = useRef<string>('');
  const scrolled = useRef(room.id);
  useKeepEnd(scroller, following);
  const closeMenu = useCallback(() => setMenu(null), []);

  const past = usePast(find, room.id);
  const { from, more: before, place } = past;
  const ids = posts?.flatMap(numbersOf) ?? [];
  const oldest = ids.length ? Math.min(...ids) : null;

  const load = useCallback(async () => {
    try {
      const [said, runs] = await Promise.all([
        teamApi.posts(room.id, pastOf(from, before)),
        specialistsApi.runsOfRoom(room.id),
      ]);
      setPosts(said);
      setCalls(runs);
      setError('');
    } catch (e) {
      // The bar at the top says that already.
      if (!isNoAnswer(e)) setError((e as Error).message);
    }
  }, [room.id, from, before, setPosts, setCalls]);
  useEffect(() => {
    if (!visible) return;
    return serialPoll(load, POLL_MS, { pauseWhenHidden: true });
  }, [visible, load]);
  useEffect(() => {
    if (visible && room.unread > 0) void teamApi.readRoom(room.id).catch(() => undefined);
  }, [visible, room.id, room.unread]);
  const moving = room.members
    .map(
      (m) =>
        `${m.state}:${m.live.length}:${m.asks.length}:${m.progress?.count ?? 0}:${m.progress?.recent.at(-1)?.detail?.length ?? 0}`,
    )
    .join();
  const sig = `${room.id}:${posts?.length ?? 0}:${moving}`;
  useLayoutEffect(() => {
    const el = scroller.current;
    if (scrolled.current !== room.id) {
      following.current = true;
      setAway(false);
      setHasNew(false);
      lastSeen.current = sig;
    } else if (lastSeen.current && lastSeen.current !== sig && !following.current) {
      setHasNew(true);
    }
    lastSeen.current = sig;
    scrolled.current = room.id;
    if (place(el, oldest)) following.current = false;
    else if (el && following.current) {
      el.scrollTop = el.scrollHeight;
      setAway(false);
      setHasNew(false);
    }
  }, [posts, moving, place, oldest, room.id, sig]);

  const act = async (action: () => Promise<unknown>) => {
    try {
      await action();
      await Promise.all([load(), onChanged()]);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const actNow = useSteady(act);
  const lead = room.members.find((m) => m.agentId === room.leadId);
  const picked = room.members.some((m) => m.agentId === to) || to === -1 ? to : 0;
  const watched = room.members.find((m) => m.threadId === browsing);
  const picture = useTeamPicture(watched?.agentId);
  const working = room.members.filter((m) => m.state === 'working');
  const waiting = room.members.filter((m) => m.state === 'waiting');

  return (
    <>
      <section className="team-chat" aria-label={`Channel ${room.name}`}>
        <header className="team-chat-head">
          <button
            type="button"
            className="icon-round team-back"
            aria-label="Back to bots"
            onClick={() => (watched ? setBrowsing(null) : onBack())}
          >
            <ArrowLeftIcon />
          </button>
          {showList}
          <RoomFaces room={room} compact />
          <div className="team-chat-who">
            <h2 title={room.name}>
              <span className="truncate">{room.name}</span>
              {room.purpose && (
                <span className="team-chat-purpose truncate team-wide" title={room.purpose}>
                  {room.purpose}
                </span>
              )}
            </h2>
            <p className="truncate">
              {room.members
                .map((m) => (m === lead ? `${m.name} leads` : m.name))
                .sort((a, b) => Number(b.endsWith(' leads')) - Number(a.endsWith(' leads')))
                .join(', ')}
            </p>
          </div>
          <button
            type="button"
            className="icon-round"
            aria-label={`More actions for ${room.name}`}
            aria-haspopup="menu"
            aria-expanded={menu !== null}
            onClick={(e) => {
              const box = e.currentTarget.getBoundingClientRect();
              setMenu(menu ? null : { x: box.right, y: box.bottom + 4, anchor: e.currentTarget });
            }}
          >
            <MoreVerticalIcon />
          </button>
          {menu && (
            <ContextMenu
              x={menu.x}
              y={menu.y}
              anchor={menu.anchor}
              label={`Actions for ${room.name}`}
              items={[
                {
                  command: 'edit' as const,
                  label: 'Edit: name, bots and lead',
                  icon: <PencilIcon />,
                },
                {
                  command: 'save' as const,
                  label: 'Save as a file',
                  icon: <DownloadIcon />,
                  disabled: !posts?.length,
                },
                {
                  command: 'delete' as const,
                  label: 'Delete this channel',
                  icon: <TrashIcon />,
                  danger: true,
                  divider: true,
                },
              ]}
              onPick={(command) => {
                setMenu(null);
                if (command === 'edit') onEdit();
                else if (command === 'save') teamApi.save('rooms', room.id);
                else setDeleting(true);
              }}
              onClose={closeMenu}
            />
          )}
        </header>
        {!lead && (
          <p className="team-notice">
            The lead of this channel is gone.{' '}
            <button type="button" className="btn btn-sm" onClick={onEdit}>
              Choose another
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
              {posts?.length === 0 && (
                <div className="team-hello">
                  <span className="room-faces is-large" aria-hidden="true">
                    {room.members.slice(0, 4).map((m) => (
                      <TeamAvatar key={m.agentId} id={m.agentId} size={64} />
                    ))}
                  </span>
                  <h3>Say what you need</h3>
                  <p>
                    {lead
                      ? `${lead.name} splits the work between the others and sums it up for you. To reach one of them, choose their name below.`
                      : 'Choose below whom you write to.'}
                  </p>
                </div>
              )}
              {hasEarlier(oldest, room.first, ids.length) && (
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
              {posts?.map((p, i) => (
                <Fragment key={p.key}>
                  {dayOf(p.at) !== dayOf(posts[i - 1]?.at) && (
                    <p className="team-day">{dayWords(p.at)}</p>
                  )}
                  <div className="team-said" data-message={numbersOf(p).join(' ')}>
                    <Post
                      post={p}
                      leadId={room.leadId}
                      size={room.members.length}
                      busy={room.busy}
                      act={actNow}
                    />
                  </div>
                  {callsAfter(posts, i, calls).map((run) => (
                    <SubagentCall key={run.id} run={run} act={act} />
                  ))}
                </Fragment>
              ))}
              {room.members.map((m) => (
                <Fragment key={m.threadId}>
                  {m.state === 'working' && m.progress?.tasks && (
                    <TaskList key={m.progress.startedAt} tasks={m.progress.tasks} who={m.name} />
                  )}
                  {m.live && (
                    <Said id={m.agentId} name={m.name} live>
                      {renderText(m.live)}
                    </Said>
                  )}
                  {m.state === 'working' && m.progress && m.progress.recent.length > 0 && (
                    <div className="team-now is-working" role="status">
                      <span className="team-dots" aria-hidden="true">
                        <i />
                        <i />
                        <i />
                      </span>
                      <LiveSteps
                        key={`${m.threadId}-${m.progress.startedAt ?? ''}`}
                        agentId={m.agentId}
                        progress={m.progress}
                        who={m.name}
                        onToggle={() => {
                          const el = scroller.current;
                          if (el && following.current) el.scrollTop = el.scrollHeight;
                        }}
                      />
                    </div>
                  )}
                  {m.browser && (
                    <PageCard
                      threadId={m.threadId}
                      name={m.name}
                      page={m.browser}
                      browsing={browsing === m.threadId}
                      onOpen={() => setBrowsing(m.threadId)}
                      onSaveSignIn={(url) => onSaveSignIn(m.agentId, m.threadId, url)}
                      act={act}
                    />
                  )}
                  {m.asks.map((ask) => (
                    <AskCard key={ask.id} threadId={m.threadId} ask={ask} name={m.name} act={act} />
                  ))}
                  {m.state === 'needs-you' && m.terminal && m.sessionId && (
                    <div className="team-now is-needs-you" role="status">
                      <span>{m.name} has a question in its terminal</span>
                      <Link className="btn btn-sm" to={`/workspace?open=${m.sessionId}`}>
                        Answer it
                      </Link>
                    </div>
                  )}
                </Fragment>
              ))}
              {room.busy && (
                <div className="team-now is-working" role="status">
                  <span className="team-dots" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </span>
                  <span>
                    {working.length
                      ? `${names(working.map((m) => m.name))} ${working.length > 1 ? 'are' : 'is'} working`
                      : room.needsYou
                        ? 'Waiting for you'
                        : waiting.length
                          ? `${names(waiting.map((m) => m.name))} ${waiting.length > 1 ? 'wait' : 'waits'} for an answer`
                          : 'Getting started'}
                  </span>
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
        <Composer
          threadId={`c${room.id}`}
          name={room.name}
          projectId={room.projectId}
          bots={picked === -1 ? room.members.map((m) => m.agentId) : [picked || (room.leadId ?? 0)]}
          idea={waits.idea}
          onStop={room.busy ? () => void act(() => teamApi.stopRoom(room.id)) : undefined}
          stopLabel="Stop all"
          mentions={[
            ...(lead
              ? [
                  {
                    id: lead.agentId,
                    name: lead.name,
                    sub: 'Leads this channel',
                    icon: <TeamAvatar id={lead.agentId} size={22} />,
                  },
                ]
              : []),
            ...room.members
              .filter((m) => m !== lead)
              .map((m) => ({
                id: m.agentId,
                name: m.name,
                icon: <TeamAvatar id={m.agentId} size={22} />,
              })),
            {
              id: -1,
              name: 'everyone',
              sub: 'All bots in this channel',
              icon: <TeamIcon size={18} />,
            },
          ]}
          onMention={(id) => setTo(id === room.leadId ? 0 : id)}
          above={
            <>
              {lead && !room.busy && <FollowUps {...waits} />}
              <div className="room-to">
                <Dropdown
                  label="Who gets the message"
                  value={picked}
                  options={[
                    {
                      value: 0,
                      label: lead ? `To ${lead.name}, who leads` : 'To the lead',
                      icon: lead ? <TeamAvatar id={lead.agentId} size={18} /> : undefined,
                    },
                    { value: -1, label: 'To everyone', icon: <TeamIcon size={16} /> },
                    ...room.members
                      .filter((m) => m !== lead)
                      .map((m) => ({
                        value: m.agentId,
                        label: `To ${m.name}`,
                        icon: <TeamAvatar id={m.agentId} size={18} />,
                      })),
                  ]}
                  onChange={setTo}
                />
              </div>
            </>
          }
          onSend={async (text, files) => {
            following.current = true;
            const all = room.members.map((m) => m.agentId);
            await teamApi.post(
              room.id,
              text,
              picked === 0 ? undefined : picked < 0 ? all : [picked],
              files,
            );
            waits.sent(text);
            // The next one is for the lead again.
            setTo(0);
            await Promise.all([load(), onChanged()]);
          }}
        />
        <ConfirmDelete
          hideTrigger
          open={deleting}
          onDismiss={() => setDeleting(false)}
          label={`Delete ${room.name}`}
          heading={`Delete the channel ${room.name}?`}
          message="What was said here and its routines are deleted, and open work is stopped. The bots, their own chats and the files they changed stay."
          onConfirm={async () => {
            await teamApi.deleteRoom(room.id);
            onBack();
            await onChanged();
          }}
        />
      </section>
      {watched && (
        <BrowserPanel
          key={watched.threadId}
          threadId={watched.threadId}
          name={watched.name}
          color={picture?.color}
          working={watched.state === 'working'}
          onVault={onVault}
          onSaveSignIn={(url) => onSaveSignIn(watched.agentId, watched.threadId, url)}
          onClose={() => setBrowsing(null)}
        />
      )}
    </>
  );
}

/** Subagents called between this post and the next. What a quiet run called stays out of sight too. */
function callsAfter(posts: RoomPost[], i: number, calls: SpecialistRun[]): SpecialistRun[] {
  const { at, quiet } = posts[i]!;
  const next = posts[i + 1]?.at;
  if (quiet) return [];
  return calls
    .filter((run) => run.createdAt >= at && (!next || run.createdAt < next))
    .sort((a, b) => a.id - b.id);
}

function Said({
  id,
  name,
  at,
  live,
  copy,
  children,
}: {
  id: number;
  name: string;
  at?: string;
  live?: boolean;
  /** What its Copy button takes. */
  copy?: string;
  children: ReactNode;
}) {
  return (
    <article className={`team-answer${live ? ' is-live' : ''}`} aria-hidden={live || undefined}>
      <TeamAvatar id={id} size={32} />
      <div>
        <div className="team-answer-bubble">
          <div className="team-answer-head">
            <strong>{name}</strong>
            {at && <time dateTime={at}>{clock(at)}</time>}
            {copy && <CopyButton text={copy} what="answer" />}
          </div>
          <div className="team-text">{children}</div>
        </div>
      </div>
    </article>
  );
}

const Post = memo(function Post({
  post: p,
  leadId,
  size,
  busy,
  act,
}: {
  post: RoomPost;
  leadId: number | null;
  size: number;
  busy: boolean;
  act: (action: () => Promise<unknown>) => Promise<void>;
}) {
  const [deleting, setDeleting] = useState(false);
  const status = p.parts.map((m) => (
    <Status key={m.id} message={m} act={act} named={p.to.length > 1} />
  ));
  if (p.quiet)
    return (
      <p className="team-day">
        {p.author?.name}: nothing new, {clock(p.parts[0]?.endedAt ?? p.at)}
      </p>
    );
  if (!p.author) {
    if (p.parts.length > 0 && p.parts.every((m) => m.again && !m.answer && !m.work && !m.did))
      return null;
    const over = p.parts.length > 0 && p.parts.every((m) => m.endedAt);
    const toLead = p.to.length === 1 && p.to[0]!.agentId === leadId;
    return (
      <div className="team-turn">
        <div className="team-owner">
          <SentFiles files={p.files} />
          <div className="team-bubble-row">
            {over && !busy && (
              <span className="copy-button">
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
            {p.text && <div className="team-bubble">{renderText(p.text)}</div>}
          </div>
          {deleting && (
            <ConfirmDelete
              hideTrigger
              open
              onDismiss={() => setDeleting(false)}
              label="Delete this message"
              heading="Delete this message and what was said for it?"
              message="The bots’ answers go too, and what they asked each other for it. Every bot here goes on from a summary of the rest. This cannot be undone. The AI providers’ own history and notes on this computer and the services behind them may still have it, so change a password that was in it."
              onConfirm={async () => {
                await teamApi.removeMessage(p.parts[0]!.id);
                await act(async () => undefined);
              }}
            />
          )}
          {!toLead && (
            <small className="muted">
              To {p.to.length >= size ? 'everyone' : names(p.to.map((t) => t.name))}
            </small>
          )}
        </div>
        {status}
      </div>
    );
  }
  if (p.kind === 'said')
    return (
      <Said id={p.author.agentId ?? 0} name={p.author.name} at={p.at} copy={p.text}>
        <Answer text={p.text} />
        {(p.work || p.did) && (
          <div className="team-meta-row">
            <Changes work={p.work} />
            <Did did={p.did} />
          </div>
        )}
        <Remembered notes={p.noted} act={act} />
      </Said>
    );
  return (
    <Relay
      id={(p.kind === 'routine' ? p.to[0]?.agentId : p.author.agentId) ?? 0}
      label={
        p.kind === 'routine'
          ? `Routine: ${p.author.name}`
          : `${p.author.name} ${p.kind} ${names(p.to.map((t) => t.name))}`
      }
      at={p.at}
      text={p.text}
      context={null}
      open={p.parts.some((m) => m.held)}
    >
      {status}
    </Relay>
  );
});
