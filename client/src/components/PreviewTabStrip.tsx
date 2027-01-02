import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { tabGroupRange, tabsToClose, type CloseTabGroup } from '../../../shared/browserTabs';
import './tabStrip.css';
import { ContextMenu, type ContextMenuItem } from './ContextMenu';
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CloseIcon,
  CopyIcon,
  GlobeIcon,
  LinkIcon,
  MoreIcon,
  PinIcon,
  PlusIcon,
  RefreshIcon,
} from './icons';

// The tab strip the Preview browser and the bot browser share (PM-253, PB-115): tabs, a new-tab
// button and the context menu a browser's tabs have. The standard tabs pattern: one tablist with a
// roving tab stop, arrow keys move between tabs (and show them), Home and End jump, Delete closes,
// Alt+Left and Alt+Right reorder (the keyboard way to do what dragging does), and Shift+F10 or the
// Menu key opens the context menu. Pinned tabs close only from that menu.
// The bot browser passes readOnly when its bot has the browser, its own menu items, a tooltip per
// tab and a className for its own layout (team.css).
//
// Reordering (PM-328) works like Chrome's: the dragged tab follows the pointer inside its group
// (pinned or not), its neighbours slide aside as it passes their middle, and on release it glides
// into its slot before the order changes. Any reorder, from the keyboard or the menu too, animates
// from where the tabs were. With prefers-reduced-motion the tabs simply move.

export interface StripTab {
  id: string;
  title: string;
  pinned: boolean;
  loading: boolean;
  /** Nothing open in it yet. */
  blank: boolean;
  /** The address it shows, for "Copy address". */
  address: string | null;
  /** Extra context for a screen reader, such as who has the browser. */
  description?: string;
  /** For tabs whose icon alone would not identify the pinned page. */
  showPinnedTitle?: boolean;
  /** A sign-in callback or masked address cannot be opened again. */
  canDuplicate?: boolean;
  /** Site or local app address in the list of tabs. */
  site?: string;
}

export type TabCommand =
  | 'new-right'
  | 'reload'
  | 'duplicate'
  | 'pin'
  | 'copy'
  | 'reopen'
  | 'close'
  | 'clear'
  | CloseTabGroup
  | 'move-left'
  | 'move-right';

export type TabMenuItem = ContextMenuItem<TabCommand>;

type Box = { left: number; right: number; width: number };

/**
 * Where a dragged tab lands and how far each tab is shifted meanwhile. `boxes` are the tabs'
 * places when the drag began; `dx` is how far the pointer moved. Pure, so it is testable.
 */
export function dragLayout(
  boxes: Box[],
  from: number,
  dx: number,
  [lo, hi]: [number, number],
): { target: number; dx: number; shift: (index: number) => number; slot: number } {
  const me = boxes[from]!;
  const clamped = Math.min(boxes[hi]!.right - me.right, Math.max(boxes[lo]!.left - me.left, dx));
  // As in Chrome: a neighbour gives way once the dragged tab's leading edge passes its middle.
  const mid = (i: number) => boxes[i]!.left + boxes[i]!.width / 2;
  let target = from;
  if (clamped > 0) while (target < hi && me.right + clamped > mid(target + 1)) target++;
  else if (clamped < 0) while (target > lo && me.left + clamped < mid(target - 1)) target--;
  const next = boxes[from + 1] ?? boxes[from - 1];
  const gap = next
    ? Math.max(0, next.left > me.left ? next.left - me.right : me.left - next.right)
    : 0;
  const step = me.width + gap;
  const shift = (i: number) =>
    i === from
      ? 0
      : target > from && i > from && i <= target
        ? -step
        : target < from && i >= target && i < from
          ? step
          : 0;
  // Where it settles: the far edge of the slot it takes.
  const slot =
    target > from
      ? boxes[target]!.right - me.right
      : target < from
        ? boxes[target]!.left - me.left
        : 0;
  return { target, dx: clamped, shift, slot };
}

const reducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The items for one tab. Pure, so the rules (what is disabled and why) are testable. */
export function tabMenuItems(
  tab: StripTab,
  index: number,
  all: StripTab[],
  canReopen: boolean,
  atCap: boolean,
): TabMenuItem[] {
  const [lo, hi] = tabGroupRange(tab, all);
  const keepsPins = all.some((t) => t.pinned && t.id !== tab.id);
  return [
    {
      command: 'new-right',
      label: 'New tab to the right',
      icon: <PlusIcon />,
      disabled: atCap,
      sub: atCap ? tabLimit(all.length) : undefined,
    },
    { command: 'reload', label: 'Reload', icon: <RefreshIcon />, disabled: tab.blank },
    {
      command: 'duplicate',
      label: 'Duplicate',
      icon: <CopyIcon />,
      disabled: atCap || tab.canDuplicate === false,
    },
    { command: 'pin', label: tab.pinned ? 'Unpin tab' : 'Pin tab', icon: <PinIcon /> },
    { command: 'copy', label: 'Copy address', icon: <LinkIcon />, disabled: !tab.address },
    {
      command: 'move-left',
      label: 'Move left',
      icon: <ArrowLeftIcon />,
      divider: true,
      disabled: index <= lo,
    },
    {
      command: 'move-right',
      label: 'Move right',
      icon: <ArrowRightIcon />,
      disabled: index >= hi,
    },
    { command: 'close', label: 'Close', icon: <CloseIcon />, divider: true },
    {
      command: 'close-others',
      label: 'Close other tabs',
      icon: <CloseIcon />,
      sub: keepsPins ? 'Pinned tabs stay open.' : undefined,
      disabled: !tabsToClose(all, tab.id, 'close-others').length,
    },
    {
      command: 'close-left',
      label: 'Close tabs to the left',
      icon: <CloseIcon />,
      disabled: !tabsToClose(all, tab.id, 'close-left').length,
    },
    {
      command: 'close-right',
      label: 'Close tabs to the right',
      icon: <CloseIcon />,
      disabled: !tabsToClose(all, tab.id, 'close-right').length,
    },
    {
      command: 'reopen',
      label: 'Reopen closed tab',
      icon: <RefreshIcon />,
      divider: true,
      disabled: !canReopen || atCap,
    },
  ];
}

const tabLimit = (count: number) => `${count} tabs are open. Close one to open another.`;

export function PreviewTabStrip({
  tabs,
  activeId,
  canReopen,
  atCap,
  icon,
  onActivate,
  onNew,
  onMove,
  onCommand,
  trailing,
  className,
  label = 'Browser tabs',
  readOnly = false,
  panelId,
  view,
  tabTitle,
  menuItems,
}: {
  tabs: StripTab[];
  activeId: string;
  canReopen: boolean;
  atCap: boolean;
  icon: (tab: StripTab) => ReactNode;
  onActivate: (id: string) => void;
  onNew: () => void;
  /** Move a tab to the position another tab holds. */
  onMove: (id: string, toIndex: number) => void;
  onCommand: (command: TabCommand, id: string) => void;
  /** Buttons at the strip's right end (the Expand toggle), as in the Claude app's browser. */
  trailing?: ReactNode;
  /** Extra class on the strip, for a viewer of its own (the bot browser's). */
  className?: string;
  /** The name of the tab list, for screen readers. */
  label?: string;
  /** Someone else has the browser: tabs cannot be switched, moved, closed or opened here. */
  readOnly?: boolean;
  /** A single shared screen, when there is no separate frame per tab. */
  panelId?: string;
  /** A handoff or new document cancels any menu or drag started on the old view. */
  view?: string;
  /** The tooltip of one tab. Defaults to its title and address. */
  tabTitle?: (tab: StripTab) => string;
  /** Keep the commands this browser supports and add its own. */
  menuItems?: (tab: StripTab, standard: TabMenuItem[]) => TabMenuItem[];
}) {
  const [menu, setMenu] = useState<{
    /** null lists every tab, including pinned and scrolled-off tabs. */
    id: string | null;
    x: number;
    y: number;
    order: string;
    view?: string;
    anchor?: HTMLButtonElement;
  } | null>(null);
  const tabRefs = useRef(new Map<string, HTMLElement>());
  const tabEls = useRef(new Map<string, HTMLElement>());
  const strip = useRef<HTMLDivElement>(null);
  // A drag in progress: where it began, and (once past the threshold) where the tab is now.
  const press = useRef<{
    id: string;
    pointerId: number;
    x: number;
    scroll: number;
    boxes: Box[];
    moved: boolean;
  } | null>(null);
  const [drag, setDrag] = useState<{
    id: string;
    dx: number;
    settling: boolean;
    /** The tabs' places when the drag began, and their order then. */
    boxes: Box[];
    order: string;
    view?: string;
    /** Transitions off, everything still in place: the frame before the order changes. */
    frozen?: boolean;
  } | null>(null);
  const swallowClick = useRef(false);
  const pendingDrop = useRef<number | null>(null);
  const closing = useRef<string | null>(null);

  // Any reorder animates from where the tabs were (the keyboard, the menu, a finished drag).
  const lastBoxes = useRef(new Map<string, number>());
  const order = tabs.map((t) => (t.pinned ? '+' : '-') + t.id).join('|');
  const lastOrder = useRef(order);
  /** The order is changing because a drag ended: the tabs are already drawn in place. */
  const settled = useRef(false);
  // A popup, a pin, a handoff or hiding the panel can interrupt a drag, even during its glide.
  useLayoutEffect(
    () => () => {
      press.current = null;
      if (pendingDrop.current !== null) window.clearTimeout(pendingDrop.current);
      pendingDrop.current = null;
      swallowClick.current = false;
    },
    [order, readOnly, view],
  );
  if (drag && (readOnly || drag.order !== order || drag.view !== view)) setDrag(null);
  if (menu && (readOnly || menu.order !== order || menu.view !== view)) setMenu(null);
  // Use the final layout, not the animated position. After pinning, scrollIntoView can
  // otherwise leave the selected tab completely outside a narrow strip.
  useLayoutEffect(() => {
    const row = strip.current;
    const tab = tabEls.current.get(activeId);
    if (!row || !tab) return;
    const reveal = () => {
      const left = tab.offsetLeft;
      const right = left + tab.offsetWidth;
      if (left < row.scrollLeft) row.scrollLeft = left;
      else if (right > row.scrollLeft + row.clientWidth)
        row.scrollLeft = Math.min(left, right - row.clientWidth);
    };
    reveal();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(reveal);
    observer.observe(row);
    return () => observer.disconnect();
  }, [activeId, order, readOnly]);
  useLayoutEffect(() => {
    const changed = lastOrder.current !== order;
    lastOrder.current = order;
    // A finished drag already glided into place. Animating "from where the tabs were" would
    // replay it from positions measured when the glide began (a visible snap back).
    const animate = changed && !settled.current;
    if (changed) settled.current = false;
    const now = new Map<string, number>();
    for (const [id, el] of tabEls.current) now.set(id, el.getBoundingClientRect().left);
    if (animate && !reducedMotion())
      for (const [id, left] of now) {
        const before = lastBoxes.current.get(id);
        const el = tabEls.current.get(id);
        if (before === undefined || !el || Math.abs(before - left) < 0.5 || !el.animate) continue;
        el.animate([{ transform: `translateX(${before - left}px)` }, { transform: 'none' }], {
          duration: 160,
          easing: 'cubic-bezier(.2,.8,.2,1)',
        });
      }
    lastBoxes.current = now;
  });

  useEffect(() => {
    if (closing.current && !tabRefs.current.has(closing.current)) {
      closing.current = null;
      if (document.activeElement === document.body)
        tabRefs.current.get(activeId)?.focus({ preventScroll: true });
    }
  }, [activeId, order, readOnly]);

  const openMenu = (id: string, x: number, y: number) => setMenu({ id, x, y, order, view });
  const closeMenu = (restoreFocus: boolean) => {
    const trigger = menu?.anchor ?? (menu?.id ? tabRefs.current.get(menu.id) : null);
    setMenu(null);
    if (restoreFocus) trigger?.focus();
  };

  const commandFor = (command: TabCommand, id: string) => {
    if (command === 'close' && tabEls.current.get(id)?.contains(document.activeElement))
      closing.current = id;
    onCommand(command, id);
  };

  const focusTab = (index: number, activate: boolean) => {
    const tab = tabs[(index + tabs.length) % tabs.length];
    if (!tab) return;
    tabRefs.current.get(tab.id)?.focus();
    if (activate) onActivate(tab.id);
  };

  const moveOne = (tab: StripTab, index: number, delta: number) => {
    const [lo, hi] = tabGroupRange(tab, tabs);
    const to = index + delta;
    if (to >= lo && to <= hi) onMove(tab.id, to);
  };

  const onTabKeyDown = (event: KeyboardEvent<HTMLElement>, tab: StripTab, index: number) => {
    if (event.altKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      if (!readOnly) moveOne(tab, index, event.key === 'ArrowLeft' ? -1 : 1);
    } else if (event.key === 'ArrowRight') focusTab(index + 1, !readOnly);
    else if (event.key === 'ArrowLeft') focusTab(index - 1, !readOnly);
    else if (event.key === 'Home') focusTab(0, !readOnly);
    else if (event.key === 'End') focusTab(tabs.length - 1, !readOnly);
    else if (readOnly) return;
    else if (event.key === 'Delete') {
      if (!tab.pinned) commandFor('close', tab.id);
    } else if (event.key === 'Enter' || event.key === ' ') onActivate(tab.id);
    else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      const rect = event.currentTarget.getBoundingClientRect();
      openMenu(tab.id, rect.left, rect.bottom);
    } else return;
    event.preventDefault();
  };

  const dragIndex = drag ? tabs.findIndex((t) => t.id === drag.id) : -1;
  const layout =
    // Only while the order is the one the drag began with: once the new order lands, every tab
    // is drawn in its final place with no offset (an offset on the new order showed a jump).
    drag && dragIndex >= 0 && drag.order === order && drag.boxes.length === tabs.length
      ? dragLayout(drag.boxes, dragIndex, drag.dx, tabGroupRange(tabs[dragIndex]!, tabs))
      : null;

  const distance = (p: { x: number; scroll: number }, clientX: number) =>
    clientX - p.x + ((strip.current?.scrollLeft ?? 0) - p.scroll);

  const endDrag = (release?: PointerEvent<HTMLElement>) => {
    const p = press.current;
    if (!p || (release && release.pointerId !== p.pointerId)) return;
    press.current = null;
    const from = tabs.findIndex((t) => t.id === p.id);
    if (!p.moved || from < 0) {
      setDrag(null);
      return;
    }
    // A quick release can beat the render for the last pointermove, especially in WebKit.
    const dx = release ? distance(p, release.clientX) : 0;
    const { target, slot } = dragLayout(p.boxes, from, dx, tabGroupRange(tabs[from]!, tabs));
    // Ignore the click this release may produce, and only that one. The pointer was captured by
    // the tab, so that click often lands on the tab itself rather than its button and never
    // clears the flag; left set, it swallowed the next real click on a tab.
    swallowClick.current = true;
    window.setTimeout(() => (swallowClick.current = false), 300);
    // Glide into the slot, then change the order (no jump: everything is already in place).
    setDrag({ id: p.id, dx: slot, settling: true, boxes: p.boxes, order, view });
    // Then, in two steps: first switch the tabs' transitions off while everything stays where it
    // is, and only on the next frame change the order and drop the offsets. Done together, the
    // browser started a transition from the old offset with the old duration (a snap back).
    const drop = window.setTimeout(
      () => {
        if (pendingDrop.current !== drop) return;
        if (target === from) {
          pendingDrop.current = null;
          setDrag(null);
          return;
        }
        setDrag((d) => (d ? { ...d, frozen: true } : d));
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            if (pendingDrop.current !== drop) return;
            pendingDrop.current = null;
            settled.current = true;
            setDrag(null);
            onMove(p.id, target);
          }),
        );
      },
      reducedMotion() ? 0 : 160,
    );
    pendingDrop.current = drop;
  };

  const onPointerDown = (event: PointerEvent<HTMLElement>, tab: StripTab) => {
    swallowClick.current = false; // A new press is never the end of the last drag.
    // Mouse and pen drag; a touch scrolls the strip (the menu and keyboard move tabs there).
    if (readOnly || event.button !== 0 || event.pointerType === 'touch' || drag) return;
    const target = event.target as HTMLElement;
    if (target.closest('.preview-tab-close')) return;
    // Keep the press on its original button even if the first move crosses another tab.
    const button = target.closest('button') ?? event.currentTarget;
    button.setPointerCapture(event.pointerId);
    const boxes = tabs.map((t) => {
      const r = tabEls.current.get(t.id)!.getBoundingClientRect();
      return { left: r.left, right: r.right, width: r.width };
    });
    press.current = {
      id: tab.id,
      pointerId: event.pointerId,
      x: event.clientX,
      scroll: strip.current?.scrollLeft ?? 0,
      boxes,
      moved: false,
    };
  };
  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    const p = press.current;
    if (readOnly || !p || event.pointerId !== p.pointerId) return;
    const el = strip.current;
    // Near an edge of an overflowing strip, scroll it along.
    if (el && p.moved) {
      const r = el.getBoundingClientRect();
      if (event.clientX < r.left + 24) el.scrollLeft -= 8;
      else if (event.clientX > r.right - 24) el.scrollLeft += 8;
    }
    const dx = distance(p, event.clientX);
    if (!p.moved) {
      if (Math.abs(dx) < 5) return;
      p.moved = true;
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    setDrag({ id: p.id, dx, settling: false, boxes: p.boxes, order, view });
  };

  const activeTab = tabs.find((t) => t.id === activeId);
  const menuTab = menu && !readOnly ? tabs.find((t) => t.id === menu.id) : undefined;
  const menuIndex = menuTab ? tabs.indexOf(menuTab) : -1;
  const items = menuTab ? tabMenuItems(menuTab, menuIndex, tabs, canReopen, atCap) : [];

  return (
    <div className={`preview-tabstrip${className ? ` ${className}` : ''}`}>
      <div
        ref={strip}
        className={`preview-tabs${layout ? ' is-dragging' : ''}${drag?.frozen ? ' is-frozen' : ''}`}
        role="tablist"
        aria-label={label}
      >
        {tabs.map((tab, index) => {
          const active = tab.id === activeId;
          const dragged = drag?.id === tab.id;
          const offset = !layout
            ? 0
            : dragged
              ? drag!.settling
                ? drag!.dx
                : layout.dx
              : layout.shift(index);
          return (
            <div
              key={tab.id}
              ref={(node) => {
                if (node) tabEls.current.set(tab.id, node);
                else tabEls.current.delete(tab.id);
              }}
              className={`preview-tab${active ? ' is-active' : ''}${tab.pinned ? ' is-pinned' : ''}${
                dragged ? (drag!.settling ? ' is-settling' : ' is-lifted') : ''
              }`}
              style={
                offset ? ({ transform: `translateX(${offset}px)` } as CSSProperties) : undefined
              }
              role="presentation"
              onPointerDown={(event) => onPointerDown(event, tab)}
              onPointerMove={onPointerMove}
              onPointerUp={endDrag}
              onPointerCancel={() => endDrag()}
              onKeyDownCapture={(event) => {
                // Esc while dragging puts the tab back.
                if (event.key === 'Escape' && press.current?.moved) {
                  event.preventDefault();
                  endDrag();
                }
              }}
              onContextMenu={(event: MouseEvent) => {
                event.preventDefault();
                if (!readOnly) openMenu(tab.id, event.clientX, event.clientY);
              }}
              onMouseDown={(event: MouseEvent) => {
                // Suppress Windows autoscroll/focus changes before the auxiliary click.
                if (event.button === 1) event.preventDefault();
              }}
              onAuxClick={(event: MouseEvent) => {
                // Middle click closes, as in a browser.
                if (event.button === 1) {
                  event.preventDefault();
                  if (!readOnly && !tab.pinned) commandFor('close', tab.id);
                }
              }}
            >
              <button
                type="button"
                role="tab"
                id={`preview-tab-${tab.id}`}
                aria-label={tab.pinned ? `${tab.title}, pinned` : undefined}
                aria-description={tab.description}
                aria-selected={active}
                aria-controls={panelId ?? (tab.blank ? undefined : `preview-panel-${tab.id}`)}
                aria-busy={tab.loading || undefined}
                tabIndex={active ? 0 : -1}
                className="preview-tab-main"
                aria-disabled={readOnly || undefined}
                title={
                  tabTitle ? tabTitle(tab) : tab.site ? `${tab.title} (${tab.site})` : tab.title
                }
                ref={(node) => {
                  if (node) tabRefs.current.set(tab.id, node);
                  else tabRefs.current.delete(tab.id);
                }}
                onClick={() => {
                  if (readOnly) return;
                  // The click that ends a drag is not a click on the tab.
                  if (swallowClick.current) {
                    swallowClick.current = false;
                    return;
                  }
                  onActivate(tab.id);
                }}
                onKeyDown={(event) => onTabKeyDown(event, tab, index)}
              >
                {icon(tab)}
                {(!tab.pinned || tab.showPinnedTitle) && (
                  <span className="preview-tab-title">{tab.title}</span>
                )}
                {tab.loading && <span className="preview-tab-busy" aria-label="Loading" />}
              </button>
              {!readOnly && !tab.pinned && (
                <button
                  type="button"
                  className="preview-tab-close"
                  tabIndex={-1}
                  aria-label={`Close ${tab.title}`}
                  onClick={() => commandFor('close', tab.id)}
                >
                  <CloseIcon size={12} />
                </button>
              )}
            </div>
          );
        })}
      </div>
      {!readOnly && (
        <button
          type="button"
          className={atCap ? 'preview-tab-new is-full' : 'preview-tab-new'}
          aria-label="New tab"
          title={atCap ? tabLimit(tabs.length) : 'New tab'}
          aria-description={atCap ? tabLimit(tabs.length) : undefined}
          disabled={atCap}
          onClick={onNew}
        >
          {atCap ? `${tabs.length}/${tabs.length}` : <PlusIcon size={14} />}
        </button>
      )}
      {!readOnly && activeTab && (
        <button
          type="button"
          className="preview-tab-new preview-tab-list"
          aria-label={tabs.length === 1 ? 'Tab actions' : 'Tabs and actions'}
          title={tabs.length === 1 ? 'Tab actions' : 'Tabs and actions'}
          aria-haspopup="menu"
          aria-expanded={!!menu?.anchor}
          onClick={(event) => {
            const anchor = event.currentTarget;
            const { left, bottom } = anchor.getBoundingClientRect();
            setMenu(
              menu?.anchor
                ? null
                : {
                    id: tabs.length === 1 ? activeId : null,
                    x: left,
                    y: bottom + 4,
                    anchor,
                    order,
                    view,
                  },
            );
          }}
        >
          <ChevronDownIcon size={15} />
        </button>
      )}
      {trailing && <div className="preview-tabstrip-trailing">{trailing}</div>}
      {!readOnly && menu?.id === null && activeTab && (
        <ContextMenu
          label="Tabs and actions"
          x={menu.x}
          y={menu.y}
          anchor={menu.anchor}
          items={[
            {
              command: 'actions',
              label: `Actions for ${activeTab.title}`,
              sub: activeTab.description,
              icon: <MoreIcon />,
              end: <ChevronRightIcon />,
              stays: true,
            },
            ...tabs.map((t, index) => ({
              command: `tab:${t.id}`,
              label: t.pinned ? `${t.title}, pinned` : t.title,
              sub: t.site,
              icon: t.pinned ? <PinIcon /> : <GlobeIcon />,
              end: t.id === activeId ? <CheckIcon /> : undefined,
              divider: index === 0,
              current: t.id === activeId,
            })),
          ]}
          onClose={() => closeMenu(true)}
          onPick={(command) => {
            if (command === 'actions') return setMenu({ ...menu, id: activeId });
            closeMenu(false);
            const id = command.slice(4);
            tabRefs.current.get(id)?.focus();
            onActivate(id);
          }}
        />
      )}
      {menu && menuTab && (
        <ContextMenu
          label="Tab actions"
          x={menu.x}
          y={menu.y}
          anchor={menu.anchor}
          items={menuItems ? menuItems(menuTab, items) : items}
          onClose={() => closeMenu(true)}
          onPick={(command) => {
            closeMenu(true);
            if (command === 'move-left') moveOne(menuTab, menuIndex, -1);
            else if (command === 'move-right') moveOne(menuTab, menuIndex, 1);
            else commandFor(command, menuTab.id);
          }}
        />
      )}
    </div>
  );
}
