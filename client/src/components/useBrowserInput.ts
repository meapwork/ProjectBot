import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
  type CompositionEvent,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from 'react';

/** Modifier bits as the DevTools protocol numbers them: Alt 1, Ctrl 2, Meta 4, Shift 8. */
export function modifiersOf(e: {
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}): number {
  return (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);
}

/** A point on the shown image, in the stream's CSS pixels. */
export function toStreamPoint(
  clientX: number,
  clientY: number,
  box: { left: number; top: number; width: number; height: number },
  size: { width: number; height: number },
): { x: number; y: number } {
  const x = ((clientX - box.left) / Math.max(1, box.width)) * size.width;
  const y = ((clientY - box.top) / Math.max(1, box.height)) * size.height;
  return {
    x: Math.round(Math.min(size.width, Math.max(0, x))),
    y: Math.round(Math.min(size.height, Math.max(0, y))),
  };
}

/** A frame's data URL; an unexpected type is read as JPEG, never passed through. */
export function frameUrl(frame: { image: string; mime?: string }): string {
  const mime = /^image\/(webp|png|jpeg)$/.test(frame.mime ?? '') ? frame.mime : 'image/jpeg';
  return `data:${mime};base64,${frame.image}`;
}

/** Input posts are gathered this long, so a burst of keys goes in one post. */
const INPUT_FLUSH_MS = 8;
/**
 * Input posts on their way at once; more wait (and merge) until one answers. With the feed and
 * one acknowledgement, this leaves a connection spare of the 6 a browser keeps over HTTP/1.1.
 */
const INPUT_IN_FLIGHT = 3;
/** Over HTTP/2 or 3 (Cloudflare serves those) requests share one connection: more may travel. */
const INPUT_IN_FLIGHT_MULTIPLEXED = 8;

/** How many input posts may travel at once, by the protocol this page came over. */
export function inputInFlight(
  protocol: string = (
    performance.getEntriesByType?.('navigation')[0] as PerformanceNavigationTiming | undefined
  )?.nextHopProtocol ?? '',
): number {
  return /^h[23]/.test(protocol) ? INPUT_IN_FLIGHT_MULTIPLEXED : INPUT_IN_FLIGHT;
}

const BUTTONS = ['left', 'middle', 'right'] as const;
/** A touch that moves this far is a scroll, not a tap. */
const TAP_SLOP = 8;
const MOVE_EVERY_MS = 50;

type Pending = Record<string, unknown> & { type: string; kind?: string };
type SendInput = (
  id: string,
  events: Pending[],
  seq: number,
) => Promise<{ editable: boolean | null }>;

/**
 * Sends input without waiting for the previous post (PM-727): each post carries a sequence number
 * and the server runs them in that order. Up to INPUT_IN_FLIGHT posts travel at once; beyond that
 * input waits, and moves waiting to go are merged into the newest, so a slow connection never
 * builds a backlog of pointer positions.
 */
export class InputQueue {
  private pending: Pending[] = [];
  private inFlight = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private seq = 0;
  private seqFor: string | null = null;
  private generation = 0;
  private editableSeq = 0;
  private limit: number | null = null;
  constructor(
    private id: () => string | null,
    private onEditable: (editable: boolean) => void,
    private send: SendInput,
    /** Posts on their way at once; by default as many as the connection allows. */
    atOnce: number | null = null,
  ) {
    this.limit = atOnce;
  }

  push(event: Pending): void {
    const id = this.id();
    if (!id) return;
    // Bind input when typed. A reconnect or a sign-in popup may replace the page before flush.
    if (id !== this.seqFor) {
      this.discard();
      this.seqFor = id;
      this.seq = 0;
      this.editableSeq = 0;
    }
    const last = this.pending[this.pending.length - 1];
    if (
      event.type === 'mouse' &&
      event.kind === 'move' &&
      last?.type === 'mouse' &&
      last.kind === 'move'
    )
      this.pending[this.pending.length - 1] = event;
    else if (event.type === 'wheel' && last?.type === 'wheel' && event.modifiers === last.modifiers)
      this.pending[this.pending.length - 1] = {
        ...event,
        deltaX: Number(last.deltaX) + Number(event.deltaX),
        deltaY: Number(last.deltaY) + Number(event.deltaY),
      };
    else this.pending.push(event);
    this.timer ??= setTimeout(() => {
      this.timer = null;
      this.flush();
    }, INPUT_FLUSH_MS);
  }

  discard(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.pending.length = 0;
    this.generation++;
  }

  private flush(): void {
    const id = this.id();
    this.limit ??= inputInFlight();
    if (!id || id !== this.seqFor) return this.discard();
    if (this.pending.length === 0 || this.inFlight >= this.limit) return;
    const generation = this.generation;
    const seq = ++this.seq;
    const batch = this.pending.splice(0, 64);
    this.inFlight++;
    this.send(id, batch, seq)
      .then(({ editable }) => {
        // Only the newest answer says where the focus is now.
        if (
          generation === this.generation &&
          this.id() === id &&
          editable !== null &&
          seq > this.editableSeq
        ) {
          this.editableSeq = seq;
          this.onEditable(editable);
        }
      })
      .catch(() => {
        // A closed stream reopens through the frame loop; input sent meanwhile is dropped.
      })
      .finally(() => {
        this.inFlight--;
        this.flush();
      });
    if (this.pending.length) this.flush();
  }
}

/** The interactive picture in Preview and in a bot's browser. When watching a bot, a click
 * or key asks it to pause. Merely hovering or scrolling must leave it alone. */
export function useBrowserInput({
  box,
  id,
  size,
  send,
  mode,
  atOnce = null,
  escStops = false,
}: {
  box: RefObject<HTMLDivElement | null>;
  id: () => string | null;
  size: () => { width: number; height: number } | null;
  send: SendInput;
  mode: 'owner' | 'watch' | 'idle';
  atOnce?: number | null;
  escStops?: boolean;
}) {
  const keys = useRef<HTMLTextAreaElement>(null);
  const touch = useRef<{ x: number; y: number; lastX: number; lastY: number; moved: boolean }>(
    null,
  );
  const press = useRef({ at: 0, x: 0, y: 0, count: 0 });
  const moved = useRef(0);
  // Phones allow focus only inside a tap. By the time Chrome reports a field we need a button.
  const [offerKeys, setOfferKeys] = useState(false);
  const queue = useRef<InputQueue | null>(null);
  useLayoutEffect(() => {
    const next = new InputQueue(
      id,
      (editable) => {
        if (!matchMedia('(pointer: coarse)').matches) return;
        setOfferKeys(editable);
        if (!editable) keys.current?.blur();
      },
      send,
      atOnce,
    );
    queue.current = next;
    return () => {
      next.discard();
      queue.current = null;
    };
  }, [id, send, atOnce]);
  useLayoutEffect(
    () => () => {
      queue.current?.discard();
      touch.current = null;
    },
    [mode],
  );

  // A wheel listener of React's cannot keep the page around it still.
  useEffect(() => {
    const el = box.current;
    if (!el || mode !== 'owner') return;
    const wheel = (e: WheelEvent) => {
      const view = size();
      if (!view) return;
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? view.height : 1;
      queue.current?.push({
        type: 'wheel',
        ...toStreamPoint(e.clientX, e.clientY, el.getBoundingClientRect(), view),
        deltaX: e.deltaX * unit,
        deltaY: e.deltaY * unit,
        modifiers: modifiersOf(e),
      });
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [box, mode, size]);

  const clickCount = (x: number, y: number) => {
    const now = performance.now();
    const last = press.current;
    const again = now - last.at < 400 && Math.hypot(x - last.x, y - last.y) < 4;
    press.current = { at: now, x, y, count: again ? Math.min(3, last.count + 1) : 1 };
    return press.current.count;
  };
  const mouse = (kind: 'down' | 'up' | 'move', e: PointerEvent, tap?: { x: number; y: number }) => {
    const view = size();
    if (!box.current || !view) return;
    const x = tap?.x ?? e.clientX;
    const y = tap?.y ?? e.clientY;
    queue.current?.push({
      type: 'mouse',
      kind,
      ...toStreamPoint(x, y, box.current.getBoundingClientRect(), view),
      button: kind === 'move' ? 'none' : tap ? 'left' : (BUTTONS[e.button] ?? 'left'),
      buttons: tap ? Number(kind === 'down') : e.buttons,
      clickCount:
        kind === 'move' ? 0 : kind === 'down' ? clickCount(x, y) : press.current.count || 1,
      modifiers: modifiersOf(e),
    });
  };
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (mode === 'idle') return;
    e.preventDefault();
    if (e.pointerType === 'mouse') {
      keys.current?.focus({ preventScroll: true });
      e.currentTarget.setPointerCapture?.(e.pointerId);
      mouse('down', e);
    } else {
      setOfferKeys(false);
      touch.current = {
        x: e.clientX,
        y: e.clientY,
        lastX: e.clientX,
        lastY: e.clientY,
        moved: false,
      };
    }
  };
  const onPointerMove = (e: PointerEvent) => {
    if (mode === 'idle') return;
    if (e.pointerType === 'mouse') {
      if (mode !== 'owner' || (!e.buttons && performance.now() - moved.current < MOVE_EVERY_MS))
        return;
      moved.current = performance.now();
      mouse('move', e);
      return;
    }
    const t = touch.current;
    if (!t || (!t.moved && Math.hypot(e.clientX - t.x, e.clientY - t.y) < TAP_SLOP)) return;
    t.moved = true;
    const view = size();
    if (mode !== 'owner' || !box.current || !view) return;
    const scale = view.height / Math.max(1, box.current.clientHeight);
    queue.current?.push({
      type: 'wheel',
      ...toStreamPoint(t.x, t.y, box.current.getBoundingClientRect(), view),
      deltaX: (t.lastX - e.clientX) * scale,
      deltaY: (t.lastY - e.clientY) * scale,
      modifiers: 0,
    });
    t.lastX = e.clientX;
    t.lastY = e.clientY;
  };
  const onPointerUp = (e: PointerEvent) => {
    if (mode === 'idle') return;
    if (e.pointerType === 'mouse') return mouse('up', e);
    const tap = touch.current;
    touch.current = null;
    if (!tap || tap.moved) return;
    mouse('move', e, tap);
    mouse('down', e, tap);
    mouse('up', e, tap);
  };

  const key = (kind: 'down' | 'up', e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (mode === 'idle' || (e.key === 'Escape' && escStops)) return;
    const command = (e.ctrlKey || e.metaKey) && !e.altKey;
    // Characters arrive through input, including phone keyboards and input methods.
    if (e.key.length === 1 && !command) return;
    if (['Unidentified', 'Process', 'Dead'].includes(e.key) || e.nativeEvent.isComposing) return;
    if (command && e.key.toLowerCase() === 'v') return;
    if (kind === 'down') e.preventDefault();
    e.stopPropagation();
    queue.current?.push({
      type: 'key',
      kind,
      key: e.key,
      code: e.code,
      keyCode: e.keyCode,
      modifiers: modifiersOf(e),
    });
  };
  const type = (text: string) => {
    if (text && mode !== 'idle') queue.current?.push({ type: 'text', text: text.slice(0, 10_000) });
  };
  const commit = (e: FormEvent<HTMLTextAreaElement> | CompositionEvent<HTMLTextAreaElement>) => {
    if ((e.nativeEvent as InputEvent).isComposing) return;
    type(e.currentTarget.value);
    e.currentTarget.value = '';
  };
  return {
    pointer: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel: () => {
        touch.current = null;
      },
      onContextMenu: (e: FormEvent) => {
        if (mode !== 'idle') e.preventDefault();
      },
    },
    keys: {
      ref: keys,
      autoCapitalize: 'none',
      autoCorrect: 'off',
      autoComplete: 'off',
      spellCheck: false,
      onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => key('down', e),
      onKeyUp: (e: KeyboardEvent<HTMLTextAreaElement>) => key('up', e),
      onInput: commit,
      onCompositionEnd: commit,
      onPaste: (e: ClipboardEvent) => {
        e.preventDefault();
        type(e.clipboardData.getData('text/plain'));
      },
    },
    offerKeys: mode !== 'idle' && offerKeys,
    showKeyboard: () => {
      keys.current?.focus({ preventScroll: true });
      setOfferKeys(false);
    },
  };
}
