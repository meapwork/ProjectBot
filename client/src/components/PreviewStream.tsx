import { useCallback, useEffect, useRef, useState } from 'react';
import { frameUrl, useBrowserInput } from './useBrowserInput';
import type { PreviewStreamState } from '../../../shared/types';
import { api } from '../api';
import type { PreviewTarget } from './previewTabs';

// Streamed preview (PM-693, docs/BUILT-IN-BROWSER.md). Off this computer the Preview shows a
// headless browser on this computer (server/previewStream.ts) instead of the read-only path mode,
// which cannot load most apps there. Frames arrive as images pushed on one event stream (PM-727),
// each decoded off screen, swapped in, then acknowledged (PM-730), so the server never sends faster
// than this page can show them; while one decodes only the newest waiting frame is kept. A
// connection that holds the stream back falls back to long-poll, one frame per request.
// Pointer, wheel and keyboard input go back as small numbered JSON batches, sent without waiting
// for the previous one. Nothing of the app runs in this page: it is an image, so the app can never
// reach ProjectBot's origin.
//
// A tab that is not shown stops polling; the server closes a stream nobody polls for a while, and
// coming back reopens it on the page it was on.

export type StreamAction = 'back' | 'forward' | 'reload';

/** What the workspace can ask of a streamed tab: back, forward and reload act on its browser. */
export interface StreamControl {
  run(action: StreamAction): void;
}

/** The path of a page address on this computer ("/docs?a=1"); null if it is not one. */
export function streamPath(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' ? `${u.pathname}${u.search}${u.hash}` : null;
  } catch {
    return null;
  }
}

export interface FeedFrame {
  v: number;
  state: PreviewStreamState;
  /** The picture (base64), or null when only the state changed. */
  image: string | null;
  /** Its type: WebP or JPEG while the page moves, PNG or WebP for the still once it settles. */
  mime?: string;
}

/** The page's cursor as the panel shows it: a plain CSS keyword, else the arrow. */
export function streamCursor(cursor: string | undefined): string {
  return cursor && /^[a-z-]{1,24}$/.test(cursor) ? cursor : 'default';
}

/** Splits server-sent events off the front of `buffer`: the frames found and what is left. */
export function parseFeed(buffer: string): { frames: FeedFrame[]; rest: string } {
  const frames: FeedFrame[] = [];
  let rest = buffer.replaceAll('\r\n', '\n');
  let end: number;
  while ((end = rest.indexOf('\n\n')) >= 0) {
    const block = rest.slice(0, end);
    rest = rest.slice(end + 2);
    const data = block
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(line.startsWith('data: ') ? 6 : 5))
      .join('\n');
    if (!data) continue; // a heartbeat comment
    try {
      frames.push(JSON.parse(data) as FeedFrame);
    } catch {
      // A malformed event is skipped; the next frame replaces it anyway.
    }
  }
  return { frames, rest };
}

/** With no first event this long, the connection is holding the stream back: long-poll instead. */
const FEED_FIRST_EVENT_MS = 5_000;
/** Acknowledgements are batched this long: the newest shown frame covers the ones before it. */
const ACK_EVERY_MS = 40;
/** Retry a lost acknowledgement without waiting for the server's two-second escape frame. */
const ACK_RETRY_MS = 200;
const ACK_RETRY_MAX_MS = 1_000;
const isDark = () => document.documentElement.dataset.theme === 'dark';

export function PreviewStream({
  tabId,
  target,
  shown,
  title,
  control,
  onState,
  onLoaded,
}: {
  tabId: string;
  target: PreviewTarget;
  /** The shown tab polls; the others wait. */
  shown: boolean;
  title: string;
  control: (tabId: string, control: StreamControl | null) => void;
  onState: (tabId: string, state: PreviewStreamState | null) => void;
  onLoaded: (tabId: string) => void;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const idRef = useRef<string | null>(null);
  const stateRef = useRef<PreviewStreamState | null>(null);
  /** The page to reopen on: where the stream last was, else the tab's own address. */
  const pathRef = useRef(target.path);
  /** Holds the shown frame's <img>, swapped in by hand once decoded (no re-render per frame). */
  const screenRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  /** A buffered connection uses long-poll until the tab reconnects or becomes visible again. */
  const feedBuffered = useRef(false);
  const [visible, setVisible] = useState(() => !document.hidden);
  const input = useBrowserInput({
    box: boxRef,
    id: useCallback(() => idRef.current, []),
    size: useCallback(() => stateRef.current, []),
    send: api.previewStreamInput,
    mode: shown && visible ? 'owner' : 'idle',
  });

  const report = (full: PreviewStreamState) => {
    // The page's cursor goes straight onto the panel (PM-730); the workspace never sees it, so
    // hovering over links does not re-render it.
    const { cursor, ...state } = full;
    const box = boxRef.current;
    const shown = streamCursor(cursor);
    if (box && box.style.cursor !== shown) box.style.cursor = shown;
    // Every frame carries the state; only a change reaches the workspace (and re-renders it).
    const before = stateRef.current;
    if (before && JSON.stringify(before) === JSON.stringify(state)) return;
    stateRef.current = state;
    const path = streamPath(state.url);
    if (path) pathRef.current = path;
    onState(tabId, state);
    if (!state.loading) onLoaded(tabId);
  };

  // A browser tab in the background stops polling, like the app list does.
  useEffect(() => {
    const onVisibility = () => setVisible(!document.hidden);
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  // Open, then poll frames while shown. Leaving (or hiding the tab) stops polling; unmounting
  // closes the stream.
  useEffect(() => {
    if (!shown || !visible) return;
    const box = boxRef.current;
    if (!box) return;
    const abort = new AbortController();
    feedBuffered.current = false;
    let urlToRevoke: string | null = null;
    let loadedOnce = false;
    const revoke = (url: string) => {
      if (url.startsWith('blob:')) URL.revokeObjectURL(url);
    };
    /** One frame decoding at a time; frames arriving meanwhile replace each other here. */
    let decoding = false;
    let waiting: { url: string; shown?: () => void } | null = null;
    const swap = (img: HTMLImageElement, url: string, shown?: () => void) => {
      const screen = screenRef.current;
      if (!abort.signal.aborted && screen) {
        screen.replaceChildren(img);
        if (urlToRevoke) revoke(urlToRevoke);
        urlToRevoke = url;
        shown?.();
        if (!loadedOnce) {
          loadedOnce = true;
          onLoaded(tabId);
        }
      } else revoke(url);
      decoding = false;
      const next = waiting;
      waiting = null;
      if (next) show(next.url, next.shown);
    };
    const show = (url: string, shown?: () => void) => {
      if (decoding) {
        if (waiting) revoke(waiting.url);
        waiting = { url, shown };
        return;
      }
      decoding = true;
      const img = new Image();
      img.className = 'preview-stream-image';
      img.alt = '';
      img.draggable = false;
      img.src = url;
      // Decoded before it is shown, so showing it never stalls the page (and never flashes).
      const done = () => swap(img, url, shown);
      if (typeof img.decode === 'function') img.decode().then(done, done);
      else done();
    };
    /**
     * Reads the pushed feed until it ends: 'gone' (the stream closed), 'buffered' (no first event:
     * something on the way holds the stream back) or 'retry' (the connection dropped).
     */
    const feed = async (id: string): Promise<'gone' | 'buffered' | 'retry'> => {
      const local = new AbortController();
      const stop = () => local.abort();
      abort.signal.addEventListener('abort', stop, { once: true });
      let first = false;
      let failed: Error | null = null;
      const firstTimer = setTimeout(() => {
        if (!first) local.abort();
      }, FEED_FIRST_EVENT_MS);
      let ackTimer: ReturnType<typeof setTimeout> | null = null;
      let toAck = 0;
      let acked = 0;
      let shownAt = 0;
      /**
       * One acknowledgement on its way at a time (PM-730): a browser keeps 6 connections to a host
       * over HTTP/1.1, and over a slow link a post every 40 ms took them all, so acknowledgements
       * and input waited behind each other. Each says how long it was held back, so the server
       * still measures the link's own delay.
       */
      let acking = false;
      let ackRetry = ACK_RETRY_MS;
      const sendAck = () => {
        ackTimer = null;
        if (toAck <= acked || local.signal.aborted) return;
        const version = toAck;
        acking = true;
        let delivered = false;
        void api
          .previewStreamAck(id, version, Math.round(performance.now() - shownAt))
          .then(() => {
            delivered = true;
          })
          .catch(() => undefined)
          .finally(() => {
            acking = false;
            if (delivered) {
              acked = Math.max(acked, version);
              ackRetry = ACK_RETRY_MS;
            }
            if (toAck > acked && !local.signal.aborted) {
              if (delivered) sendAck();
              else {
                ackTimer ??= setTimeout(sendAck, ackRetry);
                ackRetry = Math.min(ACK_RETRY_MAX_MS, ackRetry * 2);
              }
            }
          });
      };
      try {
        const res = await fetch(`/api/preview-stream/${id}/feed`, {
          signal: local.signal,
          cache: 'no-store',
        });
        if (res.status === 404) return 'gone';
        if (!res.ok || !res.body) {
          const data = (await res.json().catch(() => null)) as { error?: string } | null;
          failed = new Error(data?.error ?? `The preview stopped (${res.status})`);
          throw failed;
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) return 'retry';
          const parsed = parseFeed(buffer + decoder.decode(value, { stream: true }));
          buffer = parsed.rest;
          for (const frame of parsed.frames) {
            first = true;
            report(frame.state);
            if (!frame.image) continue;
            const v = frame.v;
            show(frameUrl({ image: frame.image, mime: frame.mime }), () => {
              // Shown: the server may send the next one. One post covers every frame since.
              if (v <= toAck || local.signal.aborted) return;
              toAck = v;
              shownAt = performance.now();
              if (!acking) ackTimer ??= setTimeout(sendAck, ACK_EVERY_MS);
            });
          }
        }
      } catch (e) {
        if (failed) throw e;
        if (abort.signal.aborted) return 'retry';
        return first ? 'retry' : 'buffered';
      } finally {
        local.abort();
        clearTimeout(firstTimer);
        if (ackTimer) clearTimeout(ackTimer);
        abort.signal.removeEventListener('abort', stop);
      }
    };
    const run = async () => {
      setError(null);
      if (!idRef.current) {
        const opened = await api.openPreviewStream({
          port: target.port,
          path: pathRef.current,
          width: Math.max(200, Math.round(box.clientWidth)),
          height: Math.max(200, Math.round(box.clientHeight)),
          scale: Math.min(2, window.devicePixelRatio || 1),
          dark: isDark(),
        });
        if (abort.signal.aborted) {
          void api.closePreviewStream(opened.id).catch(() => undefined);
          return;
        }
        idRef.current = opened.id;
        report(opened.state);
      }
      // The pushed feed first; long-poll once a connection has shown it holds the feed back.
      while (!abort.signal.aborted && idRef.current && !feedBuffered.current) {
        const outcome = await feed(idRef.current);
        if (outcome === 'gone') {
          idRef.current = null;
          return run();
        }
        if (outcome === 'buffered') feedBuffered.current = true;
        else if (!abort.signal.aborted) await new Promise((r) => setTimeout(r, 300));
      }
      let after = 0;
      while (!abort.signal.aborted && idRef.current) {
        const res = await fetch(`/api/preview-stream/${idRef.current}/frame?after=${after}`, {
          signal: abort.signal,
          cache: 'no-store',
        });
        if (res.status === 404) {
          // Closed for idleness or replaced by a newer stream: open again where it was.
          idRef.current = null;
          return run();
        }
        if (!res.ok) {
          const data = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(data?.error ?? `The preview stopped (${res.status})`);
        }
        const version = Number(res.headers.get('x-pm-version'));
        if (Number.isFinite(version) && version > 0) after = version;
        const state = res.headers.get('x-pm-state');
        if (state) report(JSON.parse(decodeURIComponent(state)) as PreviewStreamState);
        if (res.status === 200) {
          const url = URL.createObjectURL(await res.blob());
          if (abort.signal.aborted) {
            URL.revokeObjectURL(url);
            return;
          }
          show(url);
        }
      }
    };
    run().catch((e: Error) => {
      if (abort.signal.aborted) return;
      setError(e.message);
      onLoaded(tabId);
    });
    return () => {
      abort.abort();
      // The last frame stays on screen; its URL is freed when the next one replaces it.
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, visible, attempt, target.port]);

  // Closing the tab closes its browser tab on this computer.
  useEffect(
    () => () => {
      const id = idRef.current;
      idRef.current = null;
      if (id) void api.closePreviewStream(id).catch(() => undefined);
      onState(tabId, null);
      control(tabId, null);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // Back, forward and reload from the toolbar act on this tab's browser.
  useEffect(() => {
    control(tabId, {
      run: (action) => {
        const id = idRef.current;
        if (!id) {
          setAttempt((n) => n + 1);
          return;
        }
        void api.previewStreamNavigate(id, { action }).catch((e: Error) => setError(e.message));
      },
    });
  }, [control, tabId]);

  // The browser's viewport follows the panel's size and the app's theme.
  useEffect(() => {
    const box = boxRef.current;
    if (!box || !shown) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const send = () => {
      const id = idRef.current;
      const state = stateRef.current;
      const width = Math.round(box.clientWidth);
      const height = Math.round(box.clientHeight);
      if (!id || width < 50 || height < 50) return;
      if (state && Math.abs(state.width - width) < 4 && Math.abs(state.height - height) < 4) return;
      void api
        .resizePreviewStream(id, {
          width,
          height,
          scale: Math.min(2, window.devicePixelRatio || 1),
          dark: isDark(),
        })
        .catch(() => undefined);
    };
    const observer = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(send, 200);
    });
    observer.observe(box);
    const theme = new MutationObserver(() => {
      const id = idRef.current;
      const state = stateRef.current;
      if (!id || !state) return;
      void api
        .resizePreviewStream(id, {
          width: state.width,
          height: state.height,
          scale: Math.min(2, window.devicePixelRatio || 1),
          dark: isDark(),
        })
        .catch(() => undefined);
    });
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      theme.disconnect();
    };
  }, [shown]);

  return (
    <div
      ref={boxRef}
      id={`preview-panel-${tabId}`}
      role="tabpanel"
      aria-labelledby={`preview-tab-${tabId}`}
      aria-label={title}
      className={`preview-frame preview-stream${shown ? '' : ' is-hidden'}`}
      {...input.pointer}
    >
      <div ref={screenRef} className="preview-stream-screen" />

      <textarea className="preview-stream-keys" aria-label={`Type into ${title}`} {...input.keys} />
      {input.offerKeys && (
        <button
          type="button"
          className="btn btn-sm preview-stream-type"
          onPointerDown={(e) => e.stopPropagation()}
          onPointerUp={(e) => e.stopPropagation()}
          onClick={input.showKeyboard}
        >
          Keyboard
        </button>
      )}
      {error && (
        <div className="preview-stream-error" role="alert">
          <span>{error}</span>
          <button
            type="button"
            className="btn btn-sm"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => {
              idRef.current = null;
              setAttempt((n) => n + 1);
            }}
          >
            Try again
          </button>
        </div>
      )}
    </div>
  );
}
