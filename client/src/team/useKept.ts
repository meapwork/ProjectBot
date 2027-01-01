import { useCallback, useSyncExternalStore } from 'react';
import { keepSame } from '../lib/keepSame';

const MOST = 60;
/** What was last seen of each chat, in this page only. */
const kept = new Map<string, unknown>();
const pending = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

function storeKept<T>(key: string, now: T): void {
  const same = keepSame(kept.get(key), now);
  // The one seen last goes to the end, so the one not seen for longest is dropped.
  kept.delete(key);
  kept.set(key, same);
  if (kept.size > MOST) kept.delete(kept.keys().next().value!);
  for (const listener of listeners) listener();
}

export const forgetKept = () => {
  kept.clear();
  pending.clear();
};

export const hasKept = (key: string) => kept.has(key);

/** Load one entry into the cache ahead of a click so switching shows it on the first frame. */
export function prefetchKept<T>(key: string, load: () => Promise<T>): void {
  if (kept.has(key) || pending.has(key)) return;
  const req = load()
    .then(
      (now) => {
        if (pending.get(key) === req) storeKept(key, now);
      },
      () => undefined,
    )
    .finally(() => {
      if (pending.get(key) === req) pending.delete(key);
    });
  pending.set(key, req);
}

/**
 * What the server said about one chat, there at once when the owner comes back to it. It belongs to its key:
 * another chat never shows it, also when the answer arrives after the owner went on.
 */
export function useKept<T>(key: string): [T | null, (now: T) => void] {
  const value = useSyncExternalStore(subscribe, () => (kept.get(key) as T | undefined) ?? null);
  const set = useCallback(
    (now: T) => {
      storeKept(key, now);
    },
    [key],
  );
  return [value, set];
}
