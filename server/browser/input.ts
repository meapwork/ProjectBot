import type { PipeSession } from './pipe.js';

// The same input grammar, size limits and key mapping for the bot browser and Preview.
export class BrowserInputError extends Error {}

const MAX_EVENTS = 64;
const MAX_TEXT = 10_000;
/** Modifier bits, as the DevTools protocol numbers them. */
const ALT = 1;
const CTRL = 2;
const META = 4;
const SHIFT = 8;

export type StreamInput =
  | {
      type: 'mouse';
      kind: 'down' | 'up' | 'move';
      x: number;
      y: number;
      button: 'left' | 'middle' | 'right' | 'none';
      buttons: number;
      clickCount: number;
      modifiers: number;
    }
  | { type: 'wheel'; x: number; y: number; deltaX: number; deltaY: number; modifiers: number }
  | {
      type: 'key';
      kind: 'down' | 'up';
      key: string;
      code: string;
      keyCode: number;
      modifiers: number;
    }
  | { type: 'text'; text: string };

export const num = (n: unknown, lo: number, hi: number, fallback = lo) =>
  typeof n === 'number' && Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
export const int = (n: unknown, lo: number, hi: number, fallback = lo) =>
  Math.round(num(n, lo, hi, fallback));

/** The input events of one post, validated; anything malformed refuses the whole batch. */
export function parseInput(body: unknown): StreamInput[] {
  const list = (body as { events?: unknown } | null)?.events;
  if (!Array.isArray(list) || list.length === 0 || list.length > MAX_EVENTS)
    throw new BrowserInputError(`Expected 1 to ${MAX_EVENTS} input events`);
  return list.map((raw): StreamInput => {
    const e = (raw ?? {}) as Record<string, unknown>;
    const modifiers = int(e.modifiers, 0, 15, 0);
    const x = num(e.x, 0, 4096, 0);
    const y = num(e.y, 0, 4096, 0);
    if (e.type === 'mouse' && (e.kind === 'down' || e.kind === 'up' || e.kind === 'move')) {
      const button =
        e.button === 'left' || e.button === 'middle' || e.button === 'right' ? e.button : 'none';
      return {
        type: 'mouse',
        kind: e.kind,
        x,
        y,
        button,
        buttons: int(e.buttons, 0, 31, 0),
        clickCount: int(e.clickCount, 0, 3, e.kind === 'move' ? 0 : 1),
        modifiers,
      };
    }
    if (e.type === 'wheel') {
      return {
        type: 'wheel',
        x,
        y,
        deltaX: num(e.deltaX, -10_000, 10_000, 0),
        deltaY: num(e.deltaY, -10_000, 10_000, 0),
        modifiers,
      };
    }
    if (
      e.type === 'key' &&
      (e.kind === 'down' || e.kind === 'up') &&
      typeof e.key === 'string' &&
      e.key.length > 0 &&
      e.key.length <= 32
    ) {
      return {
        type: 'key',
        kind: e.kind,
        key: e.key,
        code: typeof e.code === 'string' ? e.code.slice(0, 32) : '',
        keyCode: int(e.keyCode, 0, 255, 0),
        modifiers,
      };
    }
    if (e.type === 'text' && typeof e.text === 'string' && e.text.length <= MAX_TEXT) {
      return { type: 'text', text: e.text };
    }
    throw new BrowserInputError('Unknown input event');
  });
}

/** What a key press sends to the page: the typed text, and the editing command for a shortcut. */
export function keyEvent(input: Extract<StreamInput, { type: 'key' }>): Record<string, unknown> {
  const { key, code, keyCode, modifiers } = input;
  const base = {
    key,
    code,
    modifiers,
    windowsVirtualKeyCode: keyCode,
    nativeVirtualKeyCode: keyCode,
  };
  if (input.kind === 'up') return { type: 'keyUp', ...base };
  const command = modifiers & (CTRL | META) && !(modifiers & ALT);
  const lower = key.toLowerCase();
  // Headless Chrome has no menu accelerators: editing shortcuts need their command named.
  const commands = !command
    ? []
    : lower === 'a'
      ? ['selectAll']
      : lower === 'z'
        ? [modifiers & SHIFT ? 'redo' : 'undo']
        : lower === 'y'
          ? ['redo']
          : [];
  const text = key === 'Enter' ? '\r' : key.length === 1 && !command ? key : undefined;
  return text
    ? { type: 'keyDown', ...base, text, unmodifiedText: text }
    : { type: 'rawKeyDown', ...base, ...(commands.length ? { commands } : {}) };
}

export function dispatchInput(page: PipeSession, e: StreamInput) {
  if (e.type === 'mouse') {
    return page.send('Input.dispatchMouseEvent', {
      type: e.kind === 'down' ? 'mousePressed' : e.kind === 'up' ? 'mouseReleased' : 'mouseMoved',
      x: e.x,
      y: e.y,
      button: e.button,
      buttons: e.buttons,
      clickCount: e.clickCount,
      modifiers: e.modifiers,
    });
  }
  if (e.type === 'wheel')
    return page.send('Input.dispatchMouseEvent', { ...e, type: 'mouseWheel' });
  if (e.type === 'key') return page.send('Input.dispatchKeyEvent', keyEvent(e));
  return page.send('Input.insertText', { text: e.text });
}

export async function isEditable(page: PipeSession): Promise<boolean> {
  const { result } = await page.send('Runtime.evaluate', {
    expression:
      '(() => { const a = document.activeElement; return !!a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT|IFRAME)$/.test(a.tagName)); })()',
    returnByValue: true,
  });
  return (result as { value?: unknown } | undefined)?.value === true;
}
