/** Gap kept between an open picker and the window edge. */
export const PICKER_EDGE = 8;

/**
 * A scrolling picker or a small dialog can clip its menus. Keep them in the DOM tree for
 * keyboard and outside clicks, and let the browser draw each one in its own top layer.
 */
export function floatPicker(
  menu: HTMLElement,
  button: HTMLElement,
  {
    align = 'start',
    width,
    minHeight = 0,
    maxHeight,
    prefer,
  }: {
    align?: 'start' | 'end';
    width?: number;
    minHeight?: number;
    maxHeight: number;
    prefer?: number;
  },
) {
  if (!menu.showPopover) return;
  const previous = menu.style.cssText;
  menu.popover = 'manual';
  if (!menu.matches(':popover-open')) menu.showPopover();
  const viewport = window.visualViewport;
  const place = (event?: Event) => {
    if (event?.target instanceof Node && menu.contains(event.target)) return;
    // Measure after opening. With the list out of it, the dialog can lose its scrollbar.
    const anchor = button.getBoundingClientRect();
    const x = (viewport?.offsetLeft ?? 0) + PICKER_EDGE;
    const y = (viewport?.offsetTop ?? 0) + PICKER_EDGE;
    const room = (viewport?.width ?? window.innerWidth) - 2 * PICKER_EDGE;
    const height = (viewport?.height ?? window.innerHeight) - 2 * PICKER_EDGE;
    Object.assign(menu.style, {
      position: 'fixed',
      inset: 'auto',
      margin: '0',
      width: width ? `${Math.min(width, room)}px` : 'max-content',
      minWidth: width ? '0' : `${Math.min(room, anchor.width)}px`,
      maxWidth: `${room}px`,
    });
    const actual = menu.getBoundingClientRect().width;
    const start = align === 'end' ? anchor.right - actual : anchor.left;
    const below = y + height - anchor.bottom - 4;
    const above = anchor.top - 4 - y;
    const up = below < (prefer ?? Math.min(maxHeight, menu.scrollHeight + 2)) && above > below;
    const available = Math.min(height, maxHeight, Math.max(minHeight, up ? above : below));
    // On short screens allow the menu to overlap its trigger just enough to fit.
    const top =
      y + Math.max(0, Math.min(up ? above - available : height - below, height - available));
    Object.assign(menu.style, {
      top: up ? 'auto' : `${top}px`,
      bottom: up ? `${window.innerHeight - top - available}px` : 'auto',
      left: `${Math.max(x, Math.min(start, x + room - actual))}px`,
      maxHeight: `${available}px`,
    });
    menu.style.setProperty('--picker-room', `${available}px`);
  };
  place();
  window.addEventListener('resize', place);
  window.addEventListener('scroll', place, true);
  viewport?.addEventListener('resize', place);
  viewport?.addEventListener('scroll', place);
  return () => {
    window.removeEventListener('resize', place);
    window.removeEventListener('scroll', place, true);
    viewport?.removeEventListener('resize', place);
    viewport?.removeEventListener('scroll', place);
    if (menu.matches(':popover-open')) menu.hidePopover();
    menu.removeAttribute('popover');
    menu.style.cssText = previous;
  };
}
