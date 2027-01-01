// Preview keeps its tabs in a reducer. A bot's live pages belong to the server.
// Both use the same ordering rules, without copying the live page objects.
interface Tab {
  id: string;
  pinned: boolean;
}

export const pinnedCount = (tabs: Tab[]) => tabs.filter((t) => t.pinned).length;

/** A tab can only move among others in its group. */
export function tabGroupRange(tab: Tab, tabs: Tab[]): [number, number] {
  const pins = pinnedCount(tabs);
  return tab.pinned ? [0, pins - 1] : [pins, tabs.length - 1];
}

export function moveTab<T extends Tab>(tabs: T[], id: string, to: number): T[] {
  const from = tabs.findIndex((t) => t.id === id);
  const tab = tabs[from];
  if (!tab) return tabs;
  const [lo, hi] = tabGroupRange(tab, tabs);
  const at = Math.min(hi, Math.max(lo, to));
  if (at === from) return tabs;
  const next = [...tabs];
  next.splice(from, 1);
  next.splice(at, 0, tab);
  return next;
}

/** A newly pinned tab goes last among the pins. An unpinned one goes first after them. */
export function placeChangedPin<T extends Tab>(tabs: T[], changed: T): T[] {
  const rest = tabs.filter((t) => t.id !== changed.id);
  rest.splice(pinnedCount(rest), 0, changed);
  return rest;
}
