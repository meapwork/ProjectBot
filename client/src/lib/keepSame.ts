import { useCallback, useLayoutEffect, useRef } from 'react';

/** What was read again, with every part that is as before being the same object as before. React then draws
 *  only what changed, although the whole list is read every second or so. For plain JSON. */
export function keepSame<T>(was: unknown, now: T): T {
  if (was === now || typeof was !== 'object' || typeof now !== 'object' || !was || !now) return now;
  if (Array.isArray(was) !== Array.isArray(now)) return now;
  const before = was as Record<string, unknown>;
  const after = now as Record<string, unknown>;
  const keys = Object.keys(after);
  let same = keys.length === Object.keys(before).length;
  for (const key of keys) {
    after[key] = keepSame(before[key], after[key]);
    if (after[key] !== before[key] || !(key in before)) same = false;
  }
  return same ? (was as T) : now;
}

/** The newest version of a function under one name that never changes, for parts that are drawn once. */
export function useSteady<A extends unknown[], R>(run: (...args: A) => R): (...args: A) => R {
  const newest = useRef(run);
  useLayoutEffect(() => {
    newest.current = run;
  });
  return useCallback((...args: A) => newest.current(...args), []);
}
