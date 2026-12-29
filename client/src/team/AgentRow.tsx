import type { MouseEvent } from 'react';
import { welcome } from '../../../shared/marketplace';
import type { TeamAgent } from '../../../shared/team';
import { PinIcon, PROVIDER_LABELS, ProviderIcon } from '../components/icons';
import { AgentAvatar } from './AgentAvatar';
import { clock, plainLine, stateWords } from './words';

/** A bot in a list: its face, and what it is doing or said last. */
export function AgentRow({
  agent,
  current,
  reading = null,
  onOpen,
  onContextMenu,
}: {
  agent: TeamAgent;
  current: boolean;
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
  const newest = threads
    .filter((t) => t.last)
    .sort((a, b) => b.last!.at.localeCompare(a.last!.at))[0];
  const elsewhere = threads.filter((t) => t.id !== reading);
  const target =
    elsewhere.find((t) => t.state === 'needs-you') ??
    elsewhere.find((t) => t.unread > 0) ??
    live ??
    threads[0]!;
  const tool = agent.targets[0]!.providerId;
  return (
    <button
      type="button"
      className={`team-row${unread ? ' is-unread' : ''}`}
      aria-current={current || undefined}
      onClick={() => onOpen(target.id)}
      onContextMenu={onContextMenu}
    >
      <span className="avatar-tool">
        <AgentAvatar id={agent.id} />
        <span title={`Runs on ${PROVIDER_LABELS[tool] ?? tool}`}>
          <ProviderIcon id={tool} size={14} />
        </span>
      </span>
      <span className="team-row-words">
        <span className="team-row-name">
          <span className="truncate">{agent.name}</span>
          {agent.title && <span className="team-role">{agent.title}</span>}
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
          <span className="truncate">
            {live
              ? stateWords(live)
              : plainLine(
                  newest?.last?.text ?? (agent.instructions ? welcome(agent).about : 'Say hello'),
                )}
          </span>
        </span>
      </span>
      <span className="team-row-side">
        {newest?.last && <time dateTime={newest.last.at}>{clock(newest.last.at)}</time>}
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
