import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import type { BrowserFrame, BrowserMark, BrowserState } from '../../../shared/browser';
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CloseIcon,
  GlobeIcon,
  HelpIcon,
  KeyIcon,
  PauseIcon,
  PointerIcon,
  RefreshIcon,
  StopIcon,
} from '../components/icons';
import { frameUrl, InputQueue, modifiersOf, toStreamPoint } from '../components/PreviewStream';
import { PageAnswer } from './PageAnswer';
import { teamApi, type BrowserMove } from './teamApi';
import { mergeSpoken, VoiceButton } from './VoiceInput';
import { maySaveSignIn } from './words';

const BUTTONS = ['left', 'middle', 'right'] as const;
/** A finger that moves this far scrolls instead of tapping. */
const TAP_PX = 8;
const MOVE_EVERY_MS = 40;

/** A bot's browser beside its chat: the owner watches, takes over, and gives it back. */
export function BrowserPanel({
  threadId,
  name,
  working,
  onSay,
  onVault,
  onSaveSignIn,
  onClose,
}: {
  threadId: number;
  name: string;
  /** The bot is at work, so it can be stopped. */
  working: boolean;
  /** Sends the bot a message. `now`: instead of what it is doing. */
  onSay?: (text: string, now: boolean) => Promise<void>;
  onVault: () => void;
  onSaveSignIn: (url: string) => void;
  onClose: () => void;
}) {
  const [state, setState] = useState<BrowserState | null>(null);
  const [error, setError] = useState('');
  const [address, setAddress] = useState<string | null>(null);
  const [picture, setPicture] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const screen = useRef<HTMLDivElement>(null);
  const mine = state?.control === 'owner';
  const escape = useRef(0);

  useEffect(() => {
    const viewer = crypto.randomUUID?.() ?? `viewer-${Math.random().toString(36).slice(2)}`;
    const feed = new EventSource(teamApi.browserFeed(threadId, viewer));
    let newest = 0;
    let connection = 0;
    let page: string | undefined;
    const clearPicture = () => {
      screen.current?.replaceChildren();
      setPicture(false);
    };
    feed.onmessage = (event: MessageEvent<string>) => {
      const frame = JSON.parse(event.data) as BrowserFrame;
      setState(frame.state);
      const active = frame.state.tabs.find((tab) => tab.active)?.id;
      if (active !== page) {
        page = active;
        newest = frame.v - 1;
        clearPicture();
      }
      if (!frame.image) return;
      const received = connection;
      const image = new Image();
      image.alt = '';
      image.draggable = false;
      image.src = frameUrl({ image: frame.image, mime: frame.mime });
      const show = (decoded: boolean) => {
        if (received !== connection) return;
        // Decoding can end out of order.
        if (decoded && active && frame.v > newest && feed.readyState !== EventSource.CLOSED) {
          newest = frame.v;
          screen.current?.replaceChildren(image);
          setPicture(true);
        }
        void teamApi.browserShown(threadId, viewer).catch(() => undefined);
      };
      image.decode().then(
        () => show(true),
        () => show(false),
      );
    };
    feed.onopen = () => {
      newest = 0;
      setError('');
    };
    feed.onerror = () => {
      connection++;
      clearPicture();
      if (feed.readyState !== EventSource.CLOSED)
        return setError('No connection to the browser. Trying again…');
      // It was refused, and only a plain request says why.
      fetch(feed.url)
        .then(async (res) => {
          if (res.ok) return void res.body?.cancel();
          setError(((await res.json()) as { error?: string }).error ?? 'The browser did not open');
        })
        .catch(() => setError('No connection to the browser'));
    };
    return () => {
      connection++;
      feed.close();
    };
  }, [threadId]);

  // What came of it arrives through the feed.
  const run = async (what: () => Promise<unknown>) => {
    setError('');
    try {
      await what();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const go = (move: BrowserMove) => void run(() => teamApi.browserGo(threadId, move));
  const give = (control: 'bot' | 'owner') =>
    void run(() => {
      // In the owner's hands the page gets the size it is shown at, so it can be read and touched.
      const room = screen.current?.closest('.bot-browser-stage');
      return teamApi.browserControl(
        threadId,
        control,
        control === 'owner' && room
          ? {
              width: room.clientWidth - 16,
              height: room.clientHeight - 16,
              scale: window.devicePixelRatio || 1,
            }
          : undefined,
      );
    });
  const stop = () => void run(() => teamApi.stop(threadId));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (address?.trim()) go({ action: 'go', url: address });
    setAddress(null);
    (document.activeElement as HTMLElement | null)?.blur();
  };
  const tabs = state?.tabs ?? [];
  const question = mine ? null : (state?.signIn?.id ?? state?.press ?? null);
  const doing = working && !mine ? state?.doing : null;
  // A paused bot may have ended its turn and still go on by itself.
  const stoppable = !mine && (working || !!state?.goesOn);

  return (
    <aside
      className="bot-browser"
      aria-label={`Browser of ${name}`}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && showHelp) {
          e.preventDefault();
          e.stopPropagation();
          setShowHelp(false);
          return;
        }
        // In the owner's hands the key belongs to the page.
        if (e.key !== 'Escape' || !stoppable) return;
        const again = e.timeStamp - escape.current < 1000;
        escape.current = again ? 0 : e.timeStamp;
        if (again) stop();
      }}
    >
      <div className="bot-browser-bar">
        <button
          type="button"
          className="icon-round"
          aria-label="Back one page"
          disabled={!mine || !tabs.length}
          onClick={() => go({ action: 'back' })}
        >
          <ArrowLeftIcon />
        </button>
        <button
          type="button"
          className="icon-round team-wide"
          aria-label="Forward one page"
          disabled={!mine || !tabs.length}
          onClick={() => go({ action: 'forward' })}
        >
          <ArrowRightIcon />
        </button>
        <button
          type="button"
          className="icon-round"
          aria-label="Load the page again"
          disabled={!mine || !tabs.length}
          onClick={() => go({ action: 'reload' })}
        >
          <RefreshIcon />
        </button>
        <form onSubmit={submit}>
          <input
            className="input"
            aria-label="Address"
            inputMode="url"
            autoCapitalize="none"
            spellCheck={false}
            readOnly={!mine}
            title={mine ? undefined : `${name} is using it. Take over to go somewhere else`}
            placeholder={mine ? 'Type an address' : 'No page is open'}
            value={address ?? shortUrl(state?.url ?? '')}
            onFocus={(e) => {
              if (!mine) return;
              setAddress(shortUrl(state?.url ?? '', true));
              const input = e.currentTarget;
              requestAnimationFrame(() => input.select());
            }}
            onChange={(e) => setAddress(e.target.value)}
            onBlur={() => setAddress(null)}
          />
        </form>
        <button
          type="button"
          className="icon-round"
          aria-label="Vault: saved sign-ins"
          title={`Vault: sign-ins ${name} can use without seeing the password`}
          onClick={onVault}
        >
          <KeyIcon />
        </button>
        <button
          type="button"
          className="icon-round"
          aria-label="How to use this browser"
          aria-expanded={showHelp}
          title="How to use this browser"
          onClick={() => setShowHelp((v) => !v)}
        >
          <HelpIcon />
        </button>
        <button
          type="button"
          className="icon-round"
          aria-label="Hide the browser"
          title="Hide. The page stays open"
          onClick={onClose}
        >
          <CloseIcon />
        </button>
      </div>
      {showHelp && (
        <div className="bot-browser-help" role="region" aria-label="How to use this browser">
          <div className="bot-browser-help-head">
            <strong>Using this browser</strong>
            <button
              type="button"
              className="icon-round"
              aria-label="Close help"
              onClick={() => setShowHelp(false)}
            >
              <CloseIcon size={14} />
            </button>
          </div>
          <ul>
            <li>
              <PointerIcon size={16} />
              <div>
                <strong>Take over / Give it back</strong>
                <span>Click Take over to sign in, scroll, and type yourself.</span>
              </div>
            </li>
            <li>
              <PauseIcon size={16} />
              <div>
                <strong>Click to pause</strong>
                <span>Clicking the page pauses {name} briefly until you press Go on.</span>
              </div>
            </li>
            <li>
              <StopIcon size={16} />
              <div>
                <strong>Stop quickly</strong>
                <span>Press Esc twice while watching to stop {name} right away.</span>
              </div>
            </li>
            <li>
              <KeyIcon size={16} />
              <div>
                <strong>Sign-ins stay saved</strong>
                <span>Logins you finish here stay signed in for future turns.</span>
              </div>
            </li>
          </ul>
        </div>
      )}
      {tabs.length > 1 && (
        <nav className="thread-tabs bot-browser-tabs" aria-label="Pages">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-current={t.active ? 'page' : undefined}
              disabled={!mine && !t.active}
              title={t.title || t.url}
              onClick={() => go({ action: 'show', tab: t.id })}
            >
              <span className="truncate">{t.title || shortUrl(t.url) || 'New page'}</span>
            </button>
          ))}
        </nav>
      )}
      {state?.loading && (
        <div className="bot-browser-loading" role="progressbar" aria-label="Loading" />
      )}
      <Screen
        threadId={threadId}
        state={state}
        mine={mine}
        open={picture}
        escStops={stoppable}
        name={name}
      >
        <div ref={screen} className="bot-browser-picture" />
        {(working || state?.press) && !mine && picture && state?.pointer && (
          <PointerIcon
            className={`bot-browser-pointer${doing ? ' is-busy' : ''}`}
            style={{
              left: `${(state.pointer.x / state.width) * 100}%`,
              top: `${(state.pointer.y / state.height) * 100}%`,
            }}
          />
        )}
        {picture && state?.mark && <PageMark mark={state.mark} size={state} />}
        {!picture && (
          <div className="bot-browser-empty">
            <GlobeIcon width={32} height={32} />
            <p>
              {tabs.length
                ? 'Loading the picture…'
                : `No page is open. Ask ${name} to look something up, or take over and sign in to a website for it.`}
            </p>
          </div>
        )}
      </Screen>
      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}
      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {state?.mark ? `${name} marked ${state.mark.label}: ${state.mark.note}` : ''}
      </p>
      <div className={`bot-browser-turn${mine ? ' is-mine' : ''}`}>
        {/* Each click read aloud would drown everything else. */}
        <p role={doing && !state?.yielded ? undefined : 'status'}>
          {state?.yielded && !mine ? (
            `${name} paused because you used the page. It looks again after a short quiet, or when you press Go on. Take over for longer, such as signing in.`
          ) : state?.asked ? (
            <>
              <strong>{name} asks:</strong> {state.asked}
            </>
          ) : mine ? (
            `You have it. ${name} cannot see or do anything here until you give it back.`
          ) : doing ? (
            doing
          ) : working ? (
            `${name} is working. You can watch, or take over.`
          ) : (
            `${name} uses this browser. You can watch, or take over.`
          )}
        </p>
        {state && maySaveSignIn(state) && (
          <button type="button" className="btn" onClick={() => onSaveSignIn(state.url)}>
            Save the sign-in
          </button>
        )}
        {question && (
          <PageAnswer key={question} threadId={threadId} question={question} act={run} />
        )}
        {stoppable && (
          <button type="button" className="btn" title="Or press Esc twice" onClick={stop}>
            Stop
          </button>
        )}
        {state?.yielded && !mine && (
          <button
            type="button"
            className="btn"
            onClick={() => void run(() => teamApi.browserGoOn(threadId))}
          >
            Go on
          </button>
        )}
        {mine ? (
          <button type="button" className="btn btn-primary" onClick={() => give('bot')}>
            Give it back
          </button>
        ) : (
          <button
            type="button"
            className={`btn${state?.asked && !question ? ' btn-primary' : ''}`}
            onClick={() => give('owner')}
          >
            Take over
          </button>
        )}
      </div>
      {onSay && <Say key={threadId} hidden={mine} name={name} working={working} onSay={onSay} />}
    </aside>
  );
}

/** Where the browser covers the chat, the owner writes here. */
function Say({
  hidden,
  name,
  working,
  onSay,
}: {
  hidden: boolean;
  name: string;
  working: boolean;
  onSay: (text: string, now: boolean) => Promise<void>;
}) {
  const [text, setText] = useState('');
  const [interim, setInterim] = useState('');
  const [sending, setSending] = useState(false);
  const edits = useRef(0);
  const [error, setError] = useState('');
  const displayed = interim ? mergeSpoken(text, interim) : text;
  const send = async (now: boolean) => {
    if (!text.trim() || sending) return;
    setSending(true);
    setError('');
    try {
      const submitted = edits.current;
      await onSay(text, now);
      if (edits.current === submitted) setText('');
    } catch (e) {
      setError((e as Error).message);
    }
    setSending(false);
  };
  // Keep drafts and pending sends in this thread while the page owns the keyboard.
  if (hidden) return null;
  return (
    <form
      className="bot-browser-say"
      onSubmit={(e) => {
        e.preventDefault();
        void send(false);
      }}
    >
      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}
      <div className="bot-browser-say-row">
        <input
          className="input"
          aria-label={`Message ${name}`}
          placeholder={`Message ${name}`}
          maxLength={12_000}
          value={displayed}
          onChange={(e) => {
            edits.current++;
            setInterim('');
            setText(e.target.value);
          }}
        />
        <VoiceButton
          disabled={sending}
          onTranscript={(spoken) => {
            edits.current++;
            setInterim('');
            setText((cur) => mergeSpoken(cur, spoken));
          }}
          onInterim={setInterim}
          onError={setError}
        />
      </div>
      {text.trim() && (
        <div className="bot-browser-say-actions">
          {working && (
            <button
              type="button"
              className="btn"
              disabled={sending}
              title={`Stops what ${name} is doing now`}
              onClick={() => void send(true)}
            >
              Do it now
            </button>
          )}
          <button type="submit" className="btn btn-primary" disabled={sending}>
            {working ? 'Send for later' : 'Send'}
          </button>
        </div>
      )}
    </form>
  );
}

/** Circles something on the page with the bot's note beside it, without getting in the way of clicks. */
function PageMark({ mark, size }: { mark: BrowserMark; size: { width: number; height: number } }) {
  const pad = 6;
  const left = Math.max(0, mark.x - pad);
  const top = Math.max(0, mark.y - pad);
  const rightEdge = Math.min(size.width, mark.x + mark.width + pad);
  const bottomEdge = Math.min(size.height, mark.y + mark.height + pad);
  const width = Math.max(1, rightEdge - left);
  const height = Math.max(1, bottomEdge - top);
  const inside = height > size.height - 96;
  const above = !inside && top + height + 56 > size.height && top > 56;
  const right = left > size.width * 0.55;
  const noteClass = [
    'bot-browser-mark-note',
    inside ? 'is-inside' : above ? 'is-above' : '',
    right ? 'is-right' : '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <div
      className="bot-browser-mark"
      aria-hidden="true"
      style={{
        left: `${(left / size.width) * 100}%`,
        top: `${(top / size.height) * 100}%`,
        width: `${(width / size.width) * 100}%`,
        height: `${(height / size.height) * 100}%`,
      }}
    >
      <span className={noteClass}>{mark.note}</span>
    </div>
  );
}

/** Without what every address has; whole when it is about to be edited. */
function shortUrl(url: string, whole = false): string {
  if (url === 'about:blank') return '';
  return whole ? url : url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');
}

/** The picture of the page. In the owner's hands it takes the mouse, the finger and the keyboard. */
function Screen({
  threadId,
  state,
  mine,
  open,
  escStops,
  name,
  children,
}: {
  threadId: number;
  state: BrowserState | null;
  mine: boolean;
  /** A picture is showing, so a click or a key can pause the bot without taking over. */
  open: boolean;
  /** Esc twice stops the bot, so the page does not get that key. */
  escStops: boolean;
  name: string;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const keys = useRef<HTMLTextAreaElement>(null);
  const [offerKeys, setOfferKeys] = useState(false);
  const touch = useRef<{ x: number; y: number; lastX: number; lastY: number; moved: boolean }>(
    null,
  );
  const press = useRef({ at: 0, x: 0, y: 0, count: 0 });
  const moved = useRef(0);
  // A new queue when the page changes hands, so a click posts to the route for who has it.
  const queue = useMemo(
    () =>
      new InputQueue(
        () => String(threadId),
        (editable) => {
          if (!matchMedia('(pointer: coarse)').matches) return;
          setOfferKeys(editable);
        },
        (_id, events) => (mine ? teamApi.browserInput : teamApi.browserYield)(threadId, events),
        // The page answers in the order it was asked, so one post travels at a time.
        1,
      ),
    [mine, threadId],
  );
  const size = state ?? { width: 1280, height: 800 };

  const point = (x: number, y: number) =>
    toStreamPoint(x, y, box.current!.getBoundingClientRect(), size);

  const mouse = useCallback(
    (
      kind: 'down' | 'up' | 'move',
      at: { x: number; y: number },
      e: { button: number; buttons: number; modifiers: number; count: number },
    ) =>
      queue.push({
        type: 'mouse',
        kind,
        ...at,
        button: kind === 'move' ? 'none' : (BUTTONS[e.button] ?? 'left'),
        buttons: e.buttons,
        clickCount: kind === 'move' ? 0 : e.count,
        modifiers: e.modifiers,
      }),
    [queue],
  );
  const countPress = (x: number, y: number) => {
    const now = performance.now();
    const last = press.current;
    const again = now - last.at < 400 && Math.hypot(x - last.x, y - last.y) < 4;
    press.current = { at: now, x, y, count: again ? Math.min(3, last.count + 1) : 1 };
    return press.current.count;
  };

  // A wheel listener of React's cannot keep the page around it still.
  const { width, height } = size;
  useEffect(() => {
    const el = box.current;
    if (!el || !mine) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? height : 1;
      queue.push({
        type: 'wheel',
        ...toStreamPoint(e.clientX, e.clientY, el.getBoundingClientRect(), { width, height }),
        deltaX: e.deltaX * unit,
        deltaY: e.deltaY * unit,
        modifiers: modifiersOf(e),
      });
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [mine, queue, width, height]);

  const down = (e: PointerEvent) => {
    // A click or a key pauses the bot. Moving the pointer and scrolling do not.
    if (!mine && !open) return;
    e.preventDefault();
    if (e.pointerType !== 'mouse') {
      touch.current = {
        x: e.clientX,
        y: e.clientY,
        lastX: e.clientX,
        lastY: e.clientY,
        moved: false,
      };
      return;
    }
    keys.current?.focus({ preventScroll: true });
    e.currentTarget.setPointerCapture?.(e.pointerId);
    mouse('down', point(e.clientX, e.clientY), {
      button: e.button,
      buttons: e.buttons,
      modifiers: modifiersOf(e),
      count: countPress(e.clientX, e.clientY),
    });
  };
  const move = (e: PointerEvent) => {
    if (!mine) {
      const t = touch.current;
      if (!t || e.pointerType === 'mouse') return;
      if (!t.moved && Math.hypot(e.clientX - t.x, e.clientY - t.y) < TAP_PX) return;
      t.moved = true;
      return;
    }
    if (e.pointerType === 'mouse') {
      if (!e.buttons && performance.now() - moved.current < MOVE_EVERY_MS) return;
      moved.current = performance.now();
      mouse('move', point(e.clientX, e.clientY), {
        button: 0,
        buttons: e.buttons,
        modifiers: modifiersOf(e),
        count: 0,
      });
      return;
    }
    const t = touch.current;
    if (!t || (!t.moved && Math.hypot(e.clientX - t.x, e.clientY - t.y) < TAP_PX)) return;
    t.moved = true;
    const scale = size.height / Math.max(1, box.current!.clientHeight);
    queue.push({
      type: 'wheel',
      ...point(t.x, t.y),
      deltaX: (t.lastX - e.clientX) * scale,
      deltaY: (t.lastY - e.clientY) * scale,
      modifiers: 0,
    });
    t.lastX = e.clientX;
    t.lastY = e.clientY;
  };
  const up = (e: PointerEvent) => {
    if (!mine && !open) return;
    if (e.pointerType === 'mouse') {
      mouse('up', point(e.clientX, e.clientY), {
        button: e.button,
        buttons: e.buttons,
        modifiers: modifiersOf(e),
        count: press.current.count || 1,
      });
      return;
    }
    const t = touch.current;
    touch.current = null;
    if (!t || t.moved) return;
    const at = point(t.x, t.y);
    const count = countPress(t.x, t.y);
    mouse('move', at, { button: 0, buttons: 0, modifiers: 0, count: 0 });
    mouse('down', at, { button: 0, buttons: 1, modifiers: 0, count });
    mouse('up', at, { button: 0, buttons: 0, modifiers: 0, count });
  };

  const key = (kind: 'down' | 'up') => (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape' && escStops) return;
    const command = (e.ctrlKey || e.metaKey) && !e.altKey;
    // Letters come through the field's own input, which phones and other writing systems need.
    if (e.key.length === 1 && !command) return;
    if (['Unidentified', 'Process', 'Dead'].includes(e.key) || e.nativeEvent.isComposing) return;
    if (command && e.key.toLowerCase() === 'v') return; // Its text comes as a paste.
    if (kind === 'down') e.preventDefault();
    e.stopPropagation();
    queue.push({
      type: 'key',
      kind,
      key: e.key,
      code: e.code,
      keyCode: e.keyCode,
      modifiers: modifiersOf(e),
    });
  };
  const type = (text: string) => {
    if (text) queue.push({ type: 'text', text: text.slice(0, 10_000) });
  };

  return (
    <div className="bot-browser-stage">
      <div
        ref={box}
        className={`bot-browser-screen${mine ? ' is-mine' : open ? ' is-open' : ''}`}
        style={{ aspectRatio: `${size.width} / ${size.height}` }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={() => (touch.current = null)}
        onContextMenu={(e) => (mine || open) && e.preventDefault()}
      >
        {children}
        {(mine || open) && (
          <textarea
            ref={keys}
            className="bot-browser-keys"
            aria-label={`Type into the page of ${name}`}
            autoCapitalize="none"
            autoCorrect="off"
            autoComplete="off"
            spellCheck={false}
            onKeyDown={key('down')}
            onKeyUp={key('up')}
            onInput={(e) => {
              if ((e.nativeEvent as InputEvent).isComposing) return;
              type(e.currentTarget.value);
              e.currentTarget.value = '';
            }}
            onCompositionEnd={(e) => {
              type(e.currentTarget.value);
              e.currentTarget.value = '';
            }}
            onPaste={(e: ClipboardEvent) => {
              e.preventDefault();
              type(e.clipboardData.getData('text/plain'));
            }}
          />
        )}
      </div>
      {(mine || open) && offerKeys && (
        <button
          type="button"
          className="btn bot-browser-type"
          onClick={() => {
            keys.current?.focus({ preventScroll: true });
            setOfferKeys(false);
          }}
        >
          Open the keyboard
        </button>
      )}
    </div>
  );
}
