import { useCallback, useEffect, useRef, useState } from 'react';
import type { FollowUp } from '../../../shared/followUps';
import { serialPoll } from '../lib/serialPoll';
import { CloseIcon } from '../components/icons';
import { teamApi } from './teamApi';

/** What waits in the project changes slowly. */
const LOOK_MS = 60_000;
/** GitHub has not answered yet. */
const LOOK_AGAIN_MS = 4_000;

/** Written by the bot of the conversation (server/team/notes.ts). */
const isNote = (item: FollowUp) => item.key.startsWith('note:');

/** What to suggest in a conversation, and what happens with it. */
export function useFollowUps(
  projectId: number,
  active: boolean,
  /** The conversation, whose bot may have left notes. It is looked at again when its state changes. */
  thread?: { id: number; state: string },
) {
  const threadId = thread?.id;
  const [items, setItems] = useState<FollowUp[]>([]);
  const [more, setMore] = useState(false);
  const [idea, setIdea] = useState<{ text: string } | null>(null);
  const picked = useRef<FollowUp | null>(null);
  const look = useCallback(async () => {
    // Only a help: when it cannot be read, nothing is suggested.
    const found = await teamApi.followUps(projectId, threadId).catch(() => null);
    setItems(found?.items ?? []);
    setMore(found?.more ?? false);
  }, [projectId, threadId]);
  useEffect(() => {
    if (!active) return;
    return serialPoll(look, more ? LOOK_AGAIN_MS : LOOK_MS, { pauseWhenHidden: true });
  }, [active, look, more, thread?.state]);
  const hide = (item: FollowUp) => {
    setItems((all) => all.filter((f) => f.key !== item.key));
    void teamApi
      .hideFollowUp(projectId, item.key)
      .catch(() => undefined)
      .then(look);
  };
  return {
    items,
    idea,
    setIdea,
    hide,
    pick: (item: FollowUp) => {
      picked.current = item;
      setIdea({ text: item.text });
    },
    /** A card or pull request is in hand once it was sent. A note stays until it is settled. */
    sent: (text: string) => {
      const item = picked.current;
      if (item && !isNote(item) && text.includes(item.about)) hide(item);
      picked.current = null;
    },
  };
}

/** What seems to wait in the project. Picking one fills in the message; the owner sends it. */
export function FollowUps({
  items,
  pick,
  hide,
}: Pick<ReturnType<typeof useFollowUps>, 'items' | 'pick' | 'hide'>) {
  if (!items.length) return null;
  return (
    <ul className="team-follow" aria-label="Worth a look">
      {items.map((f) => (
        <li key={f.key} className={isNote(f) ? 'is-note' : undefined}>
          <button type="button" title={f.title} onClick={() => pick(f)}>
            <strong>{f.about}</strong> {f.what}
            <span className="team-follow-title">{f.title}</span>
          </button>
          <button
            type="button"
            className="team-follow-hide"
            aria-label={`Not now: ${f.about} ${f.what || f.title}`}
            title="Not now"
            onClick={() => hide(f)}
          >
            <CloseIcon size={14} />
          </button>
        </li>
      ))}
    </ul>
  );
}
