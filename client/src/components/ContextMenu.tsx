import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import './context-menu.css';

// A context menu (PM-259): the real menu pattern (role="menu", arrow keys, Home and End, Escape,
// Tab closes), focus on the first enabled item, closed by an outside click, a window blur or a
// resize, and kept inside the window. Shared by the Preview tabs and the Files tree.

export interface ContextMenuItem<T extends string = string> {
  command: T;
  label: string;
  /** One short line that says what it is. */
  sub?: string;
  /** Shown before the label: a small icon. */
  icon?: ReactNode;
  /** Marks a destructive action such as deleting. */
  danger?: boolean;
  disabled?: boolean;
  /** A rule above this item. */
  divider?: boolean;
  /** Shown after the label: a state, a time. */
  end?: ReactNode;
  /** The one that is open. */
  current?: boolean;
  /** The menu stays open: it shows other items next, or can be picked again. */
  stays?: boolean;
}

const MENU_WIDTH = 244;
const WIDE_MENU_WIDTH = 304;
/** Space kept between the menu and the window's edges. */
const EDGE = 4;

/**
 * Where a menu of this size goes for a click at (x, y): below and right of the pointer, or above
 * / left of it when there is no room, and never past an edge. A menu taller than the window
 * starts at the top edge and scrolls (its max-height is the window's).
 */
export function placeMenu(
  x: number,
  y: number,
  width: number,
  height: number,
  view: { width: number; height: number },
): { left: number; top: number } {
  const left =
    x + width + EDGE <= view.width
      ? x
      : Math.max(EDGE, Math.min(x - width, view.width - width - EDGE));
  const top =
    y + height + EDGE <= view.height
      ? y
      : y - height >= EDGE
        ? y - height
        : Math.max(EDGE, view.height - height - EDGE);
  return { left, top };
}

/** The context menu: a real menu (arrow keys, Home and End, Escape), kept inside the window. */
export function ContextMenu<T extends string>({
  x,
  y,
  items,
  label,
  onPick,
  onClose,
  anchor,
  wide = false,
  iconsOnly = false,
}: {
  x: number;
  y: number;
  items: ContextMenuItem<T>[];
  /** The menu's accessible name. */
  label: string;
  onPick: (command: T) => void;
  onClose: () => void;
  /** A menu-button trigger can toggle the menu without being treated as an outside click. */
  anchor?: HTMLElement;
  /** For rows with something after their label. */
  wide?: boolean;
  /** A single row of labelled choices, such as reactions. */
  iconsOnly?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  // Measured before paint (dividers and touch-sized rows change its height), then placed.
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const menuKey = items.map((item) => item.command).join('\0');
  useLayoutEffect(() => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    setPos(
      placeMenu(x, y, box.width, box.height, {
        width: window.innerWidth,
        height: window.innerHeight,
      }),
    );
  }, [x, y, menuKey]);
  const enabled = items.filter((item) => !item.disabled);

  // Not before it is placed: until then it is hidden, and nothing hidden takes the focus.
  const placed = pos !== null;
  const entered = useRef(false);
  useEffect(() => {
    if (!placed) return;
    // Later only when the item that had it went away or cannot be picked again.
    const at = document.activeElement;
    const lost = !at || at === document.body || (at as HTMLButtonElement).disabled;
    if (entered.current && !lost) return;
    entered.current = true;
    ref.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  }, [placed, items]);

  useEffect(() => {
    // Anything outside the menu closes it.
    const away = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node) && !anchor?.contains(event.target as Node))
        onClose();
    };
    document.addEventListener('pointerdown', away, true);
    window.addEventListener('blur', onClose);
    window.addEventListener('resize', onClose);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      window.removeEventListener('blur', onClose);
      window.removeEventListener('resize', onClose);
    };
  }, [onClose, anchor]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const buttons = [
      ...(ref.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []),
    ];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const focus = (i: number) => buttons[(i + buttons.length) % buttons.length]?.focus();
    if (event.key === 'ArrowDown' || (iconsOnly && event.key === 'ArrowRight')) focus(at + 1);
    else if (event.key === 'ArrowUp' || (iconsOnly && event.key === 'ArrowLeft')) focus(at - 1);
    else if (event.key === 'Home') focus(0);
    else if (event.key === 'End') focus(buttons.length - 1);
    else if (event.key === 'Escape' || event.key === 'Tab') {
      anchor?.focus();
      onClose();
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };

  return createPortal(
    <div
      ref={ref}
      className={iconsOnly ? 'ctx-menu is-icons' : 'ctx-menu'}
      role="menu"
      aria-orientation={iconsOnly ? 'horizontal' : undefined}
      aria-label={label}
      style={{
        left: pos?.left ?? x,
        top: pos?.top ?? y,
        width: iconsOnly ? 'max-content' : wide ? WIDE_MENU_WIDTH : MENU_WIDTH,
        visibility: pos ? undefined : 'hidden',
      }}
      onKeyDown={onKeyDown}
    >
      {items.map((item) => (
        <div key={item.command} role="none">
          {item.divider && enabled.length > 0 && <hr className="ctx-menu-divider" />}
          <button
            type="button"
            role="menuitem"
            className={`ctx-menu-item${item.danger ? ' is-danger' : ''}${item.sub ? ' has-sub' : ''}`}
            disabled={item.disabled}
            aria-current={item.current || undefined}
            aria-label={iconsOnly || item.sub ? item.label : undefined}
            title={iconsOnly ? item.label : undefined}
            aria-describedby={item.sub && `${id}-${item.command}`}
            onClick={() => {
              // The menu goes away: what opens next gives the keyboard back to its button.
              if (!item.stays) anchor?.focus();
              onPick(item.command);
            }}
          >
            {item.icon && <span className="ctx-menu-icon">{item.icon}</span>}
            {!iconsOnly && (
              <span className="ctx-menu-body">
                <span className="ctx-menu-row">
                  <span className="truncate">{item.label}</span>
                  {item.end && <> {item.end}</>}
                </span>
                {item.sub && <small id={`${id}-${item.command}`}>{item.sub}</small>}
              </span>
            )}
          </button>
        </div>
      ))}
    </div>,
    document.body,
  );
}
