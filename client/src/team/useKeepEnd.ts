import { useEffect, type RefObject } from 'react';

/** A chat read at its end stays there when its box gets narrower or lower: the browser opened beside
    it, a long message is being written, a phone's keyboard came up. */
export function useKeepEnd(
  scroller: RefObject<HTMLElement | null>,
  following: RefObject<boolean>,
): void {
  useEffect(() => {
    const el = scroller.current;
    // jsdom (component tests) has no ResizeObserver.
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (following.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [scroller, following]);
}
