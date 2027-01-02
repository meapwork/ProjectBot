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

/** New tabs go beside the source, after the last pin at the earliest. */
export function insertIndex(tabs: Tab[], afterId?: string): number {
  const at = afterId ? tabs.findIndex((t) => t.id === afterId) : -1;
  return Math.max(at < 0 ? tabs.length : at + 1, pinnedCount(tabs));
}

/** Reopen at the old position, inside the tab's group as it stands now. */
export function reopenIndex(tabs: Tab[], closed: { pinned: boolean; index: number }): number {
  const pins = pinnedCount(tabs);
  return closed.pinned
    ? Math.min(pins, closed.index)
    : Math.min(tabs.length, Math.max(pins, closed.index));
}

export const CLOSE_TAB_GROUPS = ['close-others', 'close-left', 'close-right'] as const;
export type CloseTabGroup = (typeof CLOSE_TAB_GROUPS)[number];

/** A group command never closes a pin or the tab whose menu was used. */
export function tabsToClose<T extends Tab>(tabs: T[], id: string, side: CloseTabGroup): T[] {
  const at = tabs.findIndex((t) => t.id === id);
  if (at < 0) return [];
  return tabs.filter((t, i) => {
    if (t.pinned || i === at) return false;
    return side === 'close-others' || (side === 'close-left' ? i < at : i > at);
  });
}

/** The exact website named in a tab's confirmation. Never clear a non-web page. */
export function siteOrigin(url: string): string {
  try {
    const site = new URL(url);
    return site.protocol === 'https:' || site.protocol === 'http:' ? site.origin : '';
  } catch {
    return '';
  }
}
