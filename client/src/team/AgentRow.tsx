import { useEffect, useState, type MouseEvent } from 'react';
import { nameKey } from '../../../shared/names';
import { welcome } from '../../../shared/marketplace';
import type { LiveProgress, TeamAgent } from '../../../shared/team';
import { PinIcon, PROVIDER_LABELS, ProviderIcon } from '../components/icons';
import { specialistsApi } from '../components/specialistsApi';
import { AgentAvatar } from './AgentAvatar';
import { teamApi } from './teamApi';
import { prefetchKept } from './useKept';
import { clock, plainLine, stateWords, stepAction, stepStats } from './words';

/** Reveal a selected shortcut even when the chat opened from a link or a search. */
function revealPin(button: HTMLButtonElement | null) {
  button?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
}

/** Keep the clock moving between tool updates without redrawing the whole bot list. */
function StepTime({ progress }: { progress: LiveProgress }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!progress.startedAt) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [progress.startedAt]);
  return <span className="team-row-stats">{stepStats(progress, now)}</span>;
}

/** A bot in a list: its face, and what it is doing or said last. */
export function AgentRow({
  agent,
  current,
  phone = false,
  pinnedIn,
  search,
  reading = null,
  onOpen,
  onContextMenu,
}: {
  agent: TeamAgent;
  current: boolean;
  phone?: boolean;
  /** A shortcut above the list. A single project's name can be empty. */
  pinnedIn?: string;
  search?: string;
  /** The thread on screen: what arrives there is read as it arrives. */
  reading?: number | null;
  onOpen: (threadId: number) => void;
  onContextMenu?: (e: MouseEvent<HTMLButtonElement>) => void;
}) {
  const threads = agent.threads.filter((t) => !t.archived);
  const unread = threads.reduce((n, t) => n + (t.id === reading ? 0 : t.unread), 0);
  // What needs a person first, then what is moving, then the newest words.
  const live =
    threads.find((t) => t.state === 'needs-you') ??
    threads.find((t) => t.compacting || t.state === 'working') ??
    threads.find((t) => t.waitingFor.length > 0);
  const recent = threads.filter((t) => t.last).sort((a, b) => b.last!.at.localeCompare(a.last!.at));
  const hit = search ? recent.find((t) => nameKey(t.last!.text).includes(search)) : undefined;
  const newest = hit ?? recent[0];
  const action = live && !hit ? stepAction(live) : undefined;
  const elsewhere = threads.filter((t) => t.id !== reading);
  const target =
    hit ??
    elsewhere.find((t) => t.state === 'needs-you') ??
    elsewhere.find((t) => t.unread > 0) ??
    live ??
    (phone || pinnedIn !== undefined ? newest : undefined) ??
    threads[0]!;
  // An unread shortcut can point elsewhere while the open conversation is running on a backup.
  const viewed = threads.find((t) => t.id === reading);
  const session =
    viewed?.onBackup ||
    viewed?.compacting ||
    viewed?.state === 'working' ||
    viewed?.state === 'needs-you'
      ? viewed
      : (live ?? viewed ?? target);
  const tool = (session?.target ?? session?.ownModel ?? agent.targets[0]!).providerId;
  const runsOn = `Runs on ${PROVIDER_LABELS[tool] ?? tool}`;
  const warm = () => {
    if (target.id === reading) return;
    prefetchKept(`thread ${target.id}`, () => teamApi.messages(target.id));
    prefetchKept(`calls ${target.id}`, () => specialistsApi.runsOfThread(target.id));
  };
  const button = {
    'data-bot-id': agent.id,
    'aria-current': current || undefined,
    'aria-description': runsOn,
    onPointerEnter: warm,
    onFocus: warm,
    onClick: () => onOpen(target.id),
    onContextMenu,
  };
  const avatar = (
    <span className="avatar-tool">
      <AgentAvatar
        id={agent.id}
        size={pinnedIn !== undefined ? (phone ? 56 : 44) : phone ? 44 : 40}
        avatar={agent.avatar}
        image={agent.avatarImage}
        color={agent.color}
      />
      <span title={runsOn}>
        <ProviderIcon id={tool} size={14} />
      </span>
    </span>
  );
  if (pinnedIn !== undefined) {
    const label = [
      pinnedIn ? `${agent.name} in ${pinnedIn}` : agent.name,
      unread ? `${unread} unread` : null,
      live && stateWords(live),
    ]
      .filter(Boolean)
      .join(', ');
    return (
      <button
        type="button"
        {...button}
        ref={current ? revealPin : undefined}
        aria-label={label}
        title={label}
      >
        {avatar}
        {unread > 0 ? (
          <span className="team-unread">{unread}</span>
        ) : live?.state === 'needs-you' ? (
          <span className="team-needs-dot" />
        ) : live?.state === 'working' ? (
          <span className="team-live is-pulsing" />
        ) : null}
        <span className="truncate">{agent.name}</span>
      </button>
    );
  }
  return (
    <button
      type="button"
      {...button}
      className={`team-row${unread ? ' is-unread' : ''}${live && !hit ? ' has-activity' : ''}`}
    >
      {avatar}
      <span className="team-row-words">
        <span className="team-row-name">
          <span className="truncate" title={agent.name}>
            {agent.name}
          </span>
          {agent.title && !action && <span className="team-role">{agent.title}</span>}
          {agent.place === 'pinned' && (
            <>
              <PinIcon size={12} />
              <span className="sr-only"> pinned</span>
            </>
          )}
        </span>
        <span className={`team-row-last${live ? ` is-${live.state}` : ''}`}>
          {live?.state === 'working' && (
            <span className="team-live is-pulsing" aria-hidden="true" />
          )}
          <span className="truncate" title={action}>
            {live && !hit
              ? (action ?? stateWords(live))
              : plainLine(
                  newest?.last?.text ?? (agent.instructions ? welcome(agent).about : 'Say hello'),
                )}
          </span>
        </span>
      </span>
      <span className="team-row-side">
        {action && live?.progress ? (
          <StepTime key={live.id} progress={live.progress} />
        ) : (
          newest?.last && <time dateTime={newest.last.at}>{clock(newest.last.at)}</time>
        )}
        {unread > 0 ? (
          <span className="team-unread">
            <span aria-hidden="true">{unread}</span>
            <span className="sr-only">{` ${unread} unread`}</span>
          </span>
        ) : (
          live?.state === 'needs-you' && <span className="team-needs-dot" aria-hidden="true" />
        )}
      </span>
    </button>
  );
}
