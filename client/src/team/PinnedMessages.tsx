import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import type { MessagePin, MessagePins, TeamAgent } from '../../../shared/team';
import { PinIcon } from '../components/icons';
import { PhoneSheet } from './PhoneSheet';
import { teamApi } from './teamApi';
import { clock, plainLine } from './words';

export function PinnedMessages({
  agent,
  onClose,
  onChanged,
}: {
  agent: TeamAgent;
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const [params] = useSearchParams();
  const [page, setPage] = useState<MessagePins | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let here = true;
    teamApi.pins(agent.id).then(
      (result) => here && setPage(result),
      (e: Error) => here && setError(e.message),
    );
    return () => {
      here = false;
    };
  }, [agent.id]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const more = () =>
    run(async () => {
      const rest = await teamApi.pins(agent.id, page?.before);
      setPage({ items: [...(page?.items ?? []), ...rest.items], before: rest.before });
    });
  const unpin = (item: MessagePin) =>
    run(async () => {
      await teamApi.setPin(agent.id, item.messageId, item.part, false);
      setPage(
        (current) =>
          current && { ...current, items: current.items.filter((p) => p.id !== item.id) },
      );
      await onChanged();
    });

  return (
    <PhoneSheet title="Pinned messages" onClose={onClose}>
      <div className="message-pins">
        {error && (
          <div className="error-banner" role="alert">
            {error}
          </div>
        )}
        {!page && !error && <p role="status">Loading pinned messages…</p>}
        {page && !page.items.length && !page.before && (
          <div className="team-empty-card">
            <PinIcon size={24} />
            <p>
              Open More beside a message or answer from your chat with {agent.name} and choose Pin.
            </p>
          </div>
        )}
        <ul>
          {page?.items.map((item) => {
            const search = new URLSearchParams(params);
            search.set('chat', String(item.threadId));
            search.set('message', String(item.messageId));
            const author = item.part === 'body' ? 'You' : agent.name;
            const text = plainLine(item.preview) || item.preview;
            const label = `Unpin ${item.part === 'body' ? 'message' : 'answer'} in ${item.threadTitle}`;
            return (
              <li key={item.id}>
                <Link
                  to={{ search: search.toString() }}
                  state={{ jump: true, part: item.part }}
                  onClick={onClose}
                >
                  <span className="message-pin-info">
                    <strong className="truncate">{author}</strong>
                    <span className="truncate">{item.threadTitle}</span>
                    <time dateTime={item.at}>{clock(item.at)}</time>
                  </span>
                  <span className="message-pin-text">{text}</span>
                </Link>
                <button
                  type="button"
                  className="icon-round"
                  aria-label={label}
                  title={label}
                  onClick={() => void unpin(item)}
                  disabled={busy}
                >
                  <PinIcon size={19} />
                </button>
              </li>
            );
          })}
        </ul>
        {(page?.before || (!page && error)) && (
          <button className="btn" type="button" onClick={() => void more()} disabled={busy}>
            {error ? 'Try again' : 'Show more'}
          </button>
        )}
      </div>
    </PhoneSheet>
  );
}
