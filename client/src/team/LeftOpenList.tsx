import { useState } from 'react';
import { Link } from 'react-router';
import type { LeftOpen } from '../../../shared/team';
import { formatRelative } from '../format';
import { AgentAvatar } from './AgentAvatar';
import { teamApi } from './teamApi';

const FIRST = 3;

/** What bots noted as left open, last in the bell. It does not count there: nobody waits for an answer. */
export function LeftOpenList({
  items,
  onOpen,
  onChanged,
}: {
  items: LeftOpen[];
  onOpen: () => void;
  onChanged: (error?: string) => void;
}) {
  const [all, setAll] = useState(false);
  const done = (n: LeftOpen) =>
    teamApi.hideFollowUp(n.projectId, `note:${n.id}`).then(
      () => onChanged(),
      (e: Error) => onChanged(e.message),
    );
  return (
    <section className="inbox-section" aria-label="Left open">
      <h3>
        Left open <span>{items.length}</span>
      </h3>
      <ul>
        {(all ? items : items.slice(0, FIRST)).map((n) => (
          <li key={n.id} className="inbox-item inbox-bot">
            <div className="inbox-top">
              <AgentAvatar id={n.agentId} size={24} />
              <Link to={`/bots?chat=${n.threadId}`} className="inbox-title" onClick={onOpen}>
                {n.name}
              </Link>
              <time className="inbox-time" dateTime={n.at} title={new Date(n.at).toLocaleString()}>
                {formatRelative(n.at)}
              </time>
            </div>
            <div className="inbox-sub inbox-sub-done">
              <span>{[n.project, n.where].filter(Boolean).join(' · ')}</span>
              <button
                type="button"
                className="inbox-dismiss"
                aria-label={`Done: ${n.text}`}
                onClick={() => void done(n)}
              >
                Done
              </button>
            </div>
            <p className="inbox-context is-reply">{n.text}</p>
          </li>
        ))}
      </ul>
      {!all && items.length > FIRST && (
        <button type="button" className="inbox-dismiss inbox-all" onClick={() => setAll(true)}>
          Show all {items.length}
        </button>
      )}
    </section>
  );
}
