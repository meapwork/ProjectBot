import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import type { Past } from '../../../shared/team';

const STEP = 200;
/** Around a message that was searched for. */
const BEFORE_FOUND = 20;
const FOUND_MS = 2500;

/**
 * The older part of a long conversation: a message to jump to, and "Earlier messages". A message on the
 * screen has its number in `data-message`.
 */
export function usePast(find: number | null, chat: number) {
  const [asked, setAsked] = useState<{ past: Past; find: number | null; chat: number } | null>(
    null,
  );
  // A new message to find counts more than how far back the owner went before it, and that was in this chat.
  const past: Past | null =
    asked && asked.find === find && asked.chat === chat
      ? asked.past
      : find
        ? { from: find, more: BEFORE_FOUND }
        : null;
  const { key, state } = useLocation();
  // Every click on "Show in chat" goes there, also when it is the message of the click before.
  const jump = (state as { jump?: boolean } | null)?.jump ? key : null;
  const part = (state as { part?: unknown } | null)?.part;
  const found = useRef<{ find: number; jump: string | null } | null>(null);
  const clearHighlight = useRef<(() => void) | null>(null);
  useEffect(() => () => clearHighlight.current?.(), []);
  const growing = useRef<{ oldest: number; height: number } | null>(null);

  const earlier = (oldest: number, height: number) => {
    growing.current = { oldest, height };
    setAsked({ past: { from: oldest, more: STEP }, find, chat });
  };

  /** Before the screen is drawn. True: it is where it should be, so leave it. */
  const place = useCallback(
    (el: HTMLElement | null, oldest: number | null): boolean => {
      if (!el || oldest === null) return false;
      const was = found.current;
      if (find && (was?.find !== find || (jump && was.jump !== jump))) {
        const turn = el.querySelector<HTMLElement>(`[data-message~="${find}"]`);
        if (!turn) return false;
        const target =
          (part === 'body'
            ? turn.querySelector<HTMLElement>('.team-owner')
            : part === 'answer'
              ? turn.querySelector<HTMLElement>('.team-answer:not(.is-live):last-of-type')
              : typeof part === 'string'
                ? [...turn.querySelectorAll<HTMLElement>('[data-reply]')].find(
                    (el) => el.dataset.reply === part,
                  )
                : null) ?? turn;
        found.current = { find, jump };
        clearHighlight.current?.();
        target.scrollIntoView?.({
          block: target.offsetHeight > el.clientHeight ? 'start' : 'center',
        });
        target.classList.add('is-found');
        const timer = setTimeout(() => clearHighlight.current?.(), FOUND_MS);
        clearHighlight.current = () => {
          clearTimeout(timer);
          target.classList.remove('is-found');
          clearHighlight.current = null;
        };
        return true;
      }
      const grown = growing.current;
      if (!grown || oldest >= grown.oldest) return false;
      growing.current = null;
      el.scrollTo({ top: el.scrollTop + el.scrollHeight - grown.height, behavior: 'instant' });
      return true;
    },
    [find, jump, part],
  );
  return { from: past?.from ?? null, more: past?.more ?? 0, earlier, place };
}

/** Whether there is more before what is shown. The server gives no more than this in all. */
const MOST_SHOWN = 5000;
export const hasEarlier = (
  oldest: number | null,
  first: number | null | undefined,
  shown: number,
): oldest is number => oldest !== null && first != null && oldest > first && shown < MOST_SHOWN;

export const pastOf = (from: number | null, more: number): Past | null =>
  from === null ? null : { from, more };
