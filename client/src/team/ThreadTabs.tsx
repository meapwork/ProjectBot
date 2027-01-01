import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { TeamAgent, TeamThread } from '../../../shared/team';
import { ContextMenu } from '../components/ContextMenu';
import {
  ArchiveIcon,
  ArrowLeftIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CloseIcon,
  MessageIcon,
  PencilIcon,
  PlusIcon,
} from '../components/icons';
import { specialistsApi } from '../components/specialistsApi';
import { AgentAvatar } from './AgentAvatar';
import { usePhone } from './usePhone';
import { teamApi } from './teamApi';
import { prefetchKept } from './useKept';
import { clock, stateWords } from './words';

/** Which side threads have a tab, per bot. Closing a tab only takes it off the screen. */
function useOpenTabs(agentId: number, current: number, main: number) {
  const key = `bot-tabs:${agentId}`;
  const [tabs, setTabs] = useState<number[]>(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
      return Array.isArray(saved) ? saved.filter((id) => typeof id === 'number') : [];
    } catch {
      return [];
    }
  });
  // Opening a thread gives it a tab, once: a tab that was just closed must not come back.
  const [seen, setSeen] = useState<number | null>(null);
  if (seen !== current) {
    setSeen(current);
    if (current !== main && !tabs.includes(current)) setTabs([...tabs, current]);
  }
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(tabs));
    } catch {
      // Private mode: the tabs last as long as the page.
    }
  }, [key, tabs]);
  return [
    tabs,
    (id: number) => setTabs(tabs.filter((t) => t !== id)),
    (keep: number) => setTabs(tabs.filter((t) => t === keep)),
  ] as const;
}

const isFinished = (t: TeamThread) =>
  !t.main &&
  !t.archived &&
  (t.state === 'idle' || t.state === 'stopped') &&
  t.last !== null &&
  !t.unread &&
  !t.queued &&
  !t.waitingFor.length &&
  !t.compacting;

/** A thread's mark: it works, it needs a person, or it said something new. */
function Mark({ thread: t }: { thread: TeamThread }) {
  if (t.state === 'working') return <i className="team-live" aria-label="Working" role="img" />;
  if (t.state === 'needs-you') return <span className="team-needs">Needs you</span>;
  if (t.unread) return <i className="thread-dot" role="img" aria-label={`${t.unread} unread`} />;
  return null;
}

/** The bot and its open threads as tabs, like a browser's, and one list of all its threads. */
export function ThreadTabs({
  agent,
  current,
  onOpen,
  onNew,
  onArchive,
  onRenamed,
}: {
  agent: TeamAgent;
  current: number;
  onOpen: (threadId: number) => void;
  onNew: () => void;
  onArchive: (threads: TeamThread[]) => void;
  onRenamed?: () => Promise<void>;
}) {
  const main = agent.threads.find((t) => t.main)!;
  const phone = usePhone();
  const selected = agent.threads.find((t) => t.id === current) ?? main;
  const [tabs, closeTab, closeOthers] = useOpenTabs(agent.id, current, main.id);
  const open = [
    main,
    ...tabs.flatMap((id) => agent.threads.filter((t) => t.id === id && !t.archived)),
  ];
  const strip = useRef<HTMLElement>(null);
  useEffect(() => {
    const tab = strip.current?.querySelector<HTMLElement>('.is-current');
    if (tab) strip.current!.scrollLeft = tab.offsetLeft - strip.current!.offsetLeft;
  }, [current, open.length, phone]);
  const close = (id: number) => {
    closeTab(id);
    if (id === current) onOpen(main.id);
  };

  const [menu, setMenu] = useState<{ x: number; y: number; anchor: HTMLElement } | null>(null);
  const [tabMenu, setTabMenu] = useState<{ thread: TeamThread; x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState<TeamThread | null>(null);
  const [archived, setArchived] = useState(false);
  const closeMenu = useCallback(() => setMenu(null), [setMenu]);
  const closeTabMenu = useCallback(() => setTabMenu(null), [setTabMenu]);
  const live = agent.threads.filter((t) => !t.archived);
  const old = agent.threads.filter((t) => t.archived);
  const finished = agent.threads.filter((t) => isFinished(t) && t.id !== current);
  const elsewhere = live.some((t) => t.id !== current && (t.unread || t.state === 'needs-you'));
  const row = (t: TeamThread, divider: boolean) => ({
    command: String(t.id),
    label: t.title,
    icon: <MessageIcon />,
    divider,
    current: t.id === current,
    end: (
      <>
        {t.id !== current && <Mark thread={t} />}
        {t.last && <time dateTime={t.last.at}>{clock(t.last.at)}</time>}
      </>
    ),
  });
  const items = archived
    ? [
        { command: 'back', label: 'Back to threads', icon: <ArrowLeftIcon />, stays: true },
        ...old.map((t, i) => row(t, i === 0)),
      ]
    : [
        { command: 'new', label: 'New thread', icon: <PlusIcon /> },
        ...live.map((t, i) => row(t, i === 0)),
        ...(finished.length
          ? [
              {
                command: 'finished',
                label: 'Archive finished threads',
                icon: <ArchiveIcon />,
                divider: true,
              },
            ]
          : []),
        ...(old.length
          ? [
              {
                command: 'archived',
                label: `Archived (${old.length})`,
                icon: <ArchiveIcon />,
                end: <ChevronRightIcon />,
                stays: true,
                divider: !finished.length,
              },
            ]
          : []),
      ];
  const pick = (command: string) => {
    if (command === 'archived' || command === 'back') return setArchived(command === 'archived');
    setMenu(null);
    if (command === 'new') onNew();
    else if (command === 'finished') onArchive(finished);
    else onOpen(Number(command));
  };

  return (
    <div className="thread-bar">
      {!phone && (
        <>
          <nav ref={strip} className="thread-tabs" aria-label={`Threads of ${agent.name}`}>
            {open.map((t) => (
              <span
                key={t.id}
                className={`thread-tab${t.id === current ? ' is-current' : ''}${t.main ? ' is-bot' : ''}`}
              >
                <button
                  type="button"
                  className="thread-tab-name"
                  aria-current={t.id === current ? 'page' : undefined}
                  title={[t.main ? agent.title || agent.name : t.title, stateWords(t)]
                    .filter(Boolean)
                    .join(': ')}
                  onPointerEnter={() => {
                    if (t.id === current) return;
                    prefetchKept(`thread ${t.id}`, () => teamApi.messages(t.id));
                    prefetchKept(`calls ${t.id}`, () => specialistsApi.runsOfThread(t.id));
                  }}
                  onFocus={() => {
                    if (t.id === current) return;
                    prefetchKept(`thread ${t.id}`, () => teamApi.messages(t.id));
                    prefetchKept(`calls ${t.id}`, () => specialistsApi.runsOfThread(t.id));
                  }}
                  onClick={() => onOpen(t.id)}
                  // The middle button closes a tab, as in a browser.
                  onAuxClick={(e) => e.button === 1 && !t.main && close(t.id)}
                  onContextMenu={(e) => {
                    if (t.main) return;
                    e.preventDefault();
                    setTabMenu({ thread: t, x: e.clientX, y: e.clientY });
                  }}
                >
                  {t.main && (
                    <AgentAvatar
                      id={agent.id}
                      size={24}
                      avatar={agent.avatar}
                      image={agent.avatarImage}
                      color={agent.color}
                    />
                  )}
                  <span className="truncate">{t.main ? agent.name : t.title}</span>
                  {t.id !== current && <Mark thread={t} />}
                </button>
                {!t.main && (
                  <button
                    type="button"
                    className="thread-tab-close"
                    aria-label={`Close ${t.title}`}
                    title="Close the tab. The thread stays in the list"
                    onClick={() => close(t.id)}
                  >
                    <CloseIcon size={14} />
                  </button>
                )}
              </span>
            ))}
          </nav>
          <button
            type="button"
            className="thread-tab-new"
            aria-label="New thread"
            title="New thread: a second conversation, so two jobs do not mix"
            onClick={onNew}
          >
            <PlusIcon size={14} />
          </button>
        </>
      )}
      {(phone || agent.threads.length > 1) && (
        <button
          type="button"
          className={phone ? 'phone-threads' : 'thread-count'}
          aria-label={`${phone ? agent.name + ', ' + (selected.main ? '' : selected.title + ', ') : ''}${live.length} ${live.length === 1 ? 'thread' : 'threads'}${elsewhere ? ', something new' : ''}`}
          aria-haspopup="menu"
          aria-expanded={menu !== null}
          onClick={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            setArchived(false);
            setMenu(menu ? null : { x: box.left, y: box.bottom + 4, anchor: e.currentTarget });
          }}
        >
          {phone ? (
            <>
              <AgentAvatar
                id={agent.id}
                size={32}
                avatar={agent.avatar}
                image={agent.avatarImage}
                color={agent.color}
              />
              <span>
                <strong className="truncate">{agent.name}</strong>
                <span className="truncate">
                  {selected.main
                    ? `${live.length} ${live.length === 1 ? 'thread' : 'threads'}`
                    : selected.title}
                </span>
              </span>
              <ChevronDownIcon size={14} />
            </>
          ) : (
            <>
              <ChevronDownIcon size={14} />
              {live.length}
              <span className="team-wide">{live.length === 1 ? 'thread' : 'threads'}</span>
            </>
          )}
          {elsewhere && <i className="thread-dot" aria-hidden="true" />}
        </button>
      )}
      {menu && (
        <ContextMenu
          key={String(archived)}
          wide
          x={menu.x}
          y={menu.y}
          anchor={menu.anchor}
          label={archived ? `Archived threads of ${agent.name}` : `All threads of ${agent.name}`}
          items={items}
          onPick={pick}
          onClose={closeMenu}
        />
      )}
      {tabMenu && (
        <ContextMenu
          x={tabMenu.x}
          y={tabMenu.y}
          label={`Actions for ${tabMenu.thread.title}`}
          items={[
            { command: 'rename', label: 'Rename thread', icon: <PencilIcon /> },
            { command: 'close', label: 'Close tab', icon: <CloseIcon /> },
            ...(open.length > 2
              ? [{ command: 'others', label: 'Close other tabs', icon: <CloseIcon /> }]
              : []),
            {
              command: 'archive',
              label: 'Archive thread',
              icon: <ArchiveIcon />,
              divider: true,
              disabled: tabMenu.thread.state === 'working' || tabMenu.thread.compacting,
            },
          ]}
          onPick={(command) => {
            const target = tabMenu.thread;
            setTabMenu(null);
            if (command === 'rename') setRenaming(target);
            else if (command === 'close') close(target.id);
            else if (command === 'others') {
              closeOthers(target.id);
              if (current !== target.id && current !== main.id) onOpen(target.id);
            } else if (command === 'archive') {
              onArchive([target]);
              if (current === target.id) onOpen(main.id);
            }
          }}
          onClose={closeTabMenu}
        />
      )}
      {renaming && (
        <RenameThread
          thread={renaming}
          onClose={() => setRenaming(null)}
          onRenamed={onRenamed ?? (async () => undefined)}
        />
      )}
    </div>
  );
}

export function RenameThread({
  thread,
  onClose,
  onRenamed,
}: {
  thread: TeamThread;
  onClose: () => void;
  onRenamed: () => Promise<void>;
}) {
  const [title, setTitle] = useState(thread.title);
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  async function save(event: FormEvent) {
    event.preventDefault();
    try {
      await teamApi.renameThread(thread.id, title);
      await onRenamed();
      dialog.current?.close();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="confirm-dialog"
      aria-labelledby={`${id}-heading`}
      onClose={onClose}
    >
      <form onSubmit={save}>
        <div className="dialog-body">
          <h2 id={`${id}-heading`}>Rename thread</h2>
          <div className="field">
            <label htmlFor={`${id}-title`}>Name</label>
            <input
              id={`${id}-title`}
              className="input"
              required
              maxLength={60}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          {error && (
            <div className="error-banner" role="alert">
              {error}
            </div>
          )}
        </div>
        <div className="dialog-footer">
          <button type="button" className="btn" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary">
            Rename
          </button>
        </div>
      </form>
    </dialog>
  );
}
