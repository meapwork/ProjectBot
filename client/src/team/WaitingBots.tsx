import { Link } from 'react-router';
import type { Waiting } from '../../../shared/team';
import { formatRelative, formatReset } from '../format';
import { AgentAvatar } from './AgentAvatar';
import { AskCard } from './AskCard';

const WORDS = { asks: 'Needs you', stuck: 'Can’t go on', news: 'New answer' };
export const waitingPath = (w: Waiting): string =>
  `/bots?chat=${w.roomId ? `c${w.roomId}` : w.threadId}`;

/** What bots ask and have answered, in the bell. An answer is gone from here once it was read in its chat. */
export function WaitingBots({
  items,
  now,
  onOpen,
  onChanged,
}: {
  items: Waiting[];
  now: number;
  onOpen: () => void;
  onChanged: (error?: string) => void;
}) {
  const act = async (send: () => Promise<unknown>) => {
    try {
      await send();
      onChanged();
    } catch (e) {
      onChanged((e as Error).message);
    }
  };
  return (
    <section className="inbox-section" aria-label="Bots">
      <h3>
        Bots <span>{items.length}</span>
      </h3>
      <ul>
        {items.map((w) => (
          <li key={w.key} className="inbox-item inbox-bot">
            <div className="inbox-top">
              <AgentAvatar id={w.agentId} size={24} />
              <Link to={waitingPath(w)} className="inbox-title" onClick={onOpen}>
                {w.name}
              </Link>
              {w.at && (
                <time
                  className="inbox-time"
                  dateTime={w.at}
                  title={new Date(w.at).toLocaleString()}
                >
                  {formatRelative(w.at)}
                </time>
              )}
            </div>
            <div className="inbox-sub">
              {[w.project, w.where, WORDS[w.kind]].filter(Boolean).join(' · ')}
            </div>
            {w.ask ? (
              <AskCard threadId={w.threadId} ask={w.ask} name={w.name} act={act} />
            ) : (
              <p className="inbox-context is-reply">
                {w.text.replace(/[#*_`>]+/g, '')}
                {w.until && ` It goes on by itself ${formatReset(w.until, now)}.`}
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
