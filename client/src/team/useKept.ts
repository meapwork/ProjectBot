import { useCallback, useSyncExternalStore } from 'react';
import { keepSame } from '../lib/keepSame';

const MOST = 60;
/** What was last seen of each chat, in this page only. */
const kept = new Map<string, unknown>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const forgetKept = () => kept.clear();

/**
 * What the server said about one chat, there at once when the owner comes back to it. It belongs to its key:
 * another chat never shows it, also when the answer arrives after the owner went on.
 */
export function useKept<T>(key: string): [T | null, (now: T) => void] {
  const value = useSyncExternalStore(subscribe, () => (kept.get(key) as T | undefined) ?? null);
  const set = useCallback(
    (now: T) => {
      const same = keepSame(kept.get(key), now);
      // The one seen last goes to the end, so the one not seen for longest is dropped.
      kept.delete(key);
      kept.set(key, same);
      if (kept.size > MOST) kept.delete(kept.keys().next().value!);
      for (const listener of listeners) listener();
    },
    [key],
  );
  return [value, set];
}
