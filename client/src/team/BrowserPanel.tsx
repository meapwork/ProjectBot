import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type ReactNode,
} from 'react';
import {
  BROWSER_MAX_TABS,
  type BrowserChoice,
  type BrowserFrame,
  type BrowserMark,
  type BrowserMove,
  type BrowserState,
} from '../../../shared/browser';
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ChevronDownIcon,
  CloseIcon,
  GlobeIcon,
  HelpIcon,
  KeyIcon,
  PauseIcon,
  PointerIcon,
  RefreshIcon,
  StopIcon,
  TrashIcon,
} from '../components/icons';
import { ConfirmDelete } from '../components/ConfirmDelete';
import {
  PreviewTabStrip,
  type StripTab,
  type TabCommand,
  type TabMenuItem,
} from '../components/PreviewTabStrip';
import { frameUrl, useBrowserInput } from '../components/useBrowserInput';
import { isRemoteClient } from '../remote';
import { BrowserProfileDialog, browserLabel } from './BrowserProfileDialog';
import { PageAnswer } from './PageAnswer';
import { teamApi } from './teamApi';
import { mergeSpoken, VoiceButton } from './VoiceInput';
import { maySaveSignIn } from './words';

/** A bot's browser beside its chat: the owner watches, takes over, and gives it back. */
export function BrowserPanel({
  threadId,
  name,
  color,
  working,
  onSay,
  onVault,
  onSaveSignIn,
  onClose,
}: {
  threadId: number;
  name: string;
  /** The bot's own colour, used to tint its browser tabs like OpenBot colours tabs by profile. */
  color?: string | null;
  /** The bot is at work, so it can be stopped. */
  working: boolean;
  /** Sends the bot a message. `now`: instead of what it is doing. */
  onSay?: (text: string, now: boolean, requestId: string) => Promise<void>;
  onVault: () => void;
  onSaveSignIn: (url: string) => void;
  onClose: () => void;
}) {
  const [state, setState] = useState<BrowserState | null>(null);
  const [error, setError] = useState('');
  const [address, setAddress] = useState<string | null>(null);
  const [picture, setPicture] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [profile, setProfile] = useState<BrowserChoice | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [clearing, setClearing] = useState<{ id: string; origin: string } | null>(null);
  const [version, setVersion] = useState(0);
  const screen = useRef<HTMLDivElement>(null);
  const addressBox = useRef<HTMLInputElement>(null);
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
      if (frame.profile) setProfile(frame.profile);
      setState(frame.state);
      const tab = frame.state.tabs.find((item) => item.active);
      const active = tab && frame.state.inputId;
      if (active !== page) {
        page = active;
        newest = frame.v - 1;
        setAddress(null);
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
        if (
          decoded &&
          active &&
          page === active &&
          frame.v > newest &&
          feed.readyState !== EventSource.CLOSED
        ) {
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
      setState(null);
      setProfile(null);
      setAddress(null);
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
      feed.onmessage = feed.onopen = feed.onerror = null;
      feed.close();
    };
  }, [threadId, version]);

  // What came of it arrives through the feed.
  const run = async (what: () => Promise<unknown>) => {
    setError('');
    try {
      await what();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const go = (move: BrowserMove) =>
    void run(async () => {
      await teamApi.browserGo(threadId, move);
      if (move.action === 'new') {
        addressBox.current?.focus();
        setAddress('');
      }
    });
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
  const activeTabId = tabs.find((t) => t.active)?.id ?? '';
  const stripTabs: StripTab[] = tabs.map((t) => ({
    id: t.id,
    title: t.title || shortUrl(t.url) || 'New page',
    pinned: t.pinned,
    loading: t.active && !!state?.loading,
    blank: t.url === 'about:blank' && !t.title,
    address: t.url === 'about:blank' ? null : t.url,
  }));
  const tabTitle = (tab: StripTab) => {
    const raw = tabs.find((t) => t.id === tab.id);
    const page = raw?.title || raw?.url || 'New page';
    const label = profile ? `${page}\n${browserLabel(profile, name)}` : page;
    return label + (mine && tabs.length > 1 ? '\nAlt+Left or Alt+Right moves this tab' : '');
  };
  const tabMenu = (tab: StripTab, standard: TabMenuItem[]): TabMenuItem[] => [
    ...standard.filter(({ command }) =>
      ['reload', 'pin', 'copy', 'move-left', 'move-right', 'close'].includes(command),
    ),
    {
      command: 'clear',
      label: 'Clear site data',
      icon: <TrashIcon />,
      divider: true,
      disabled: !siteOrigin(tab.address ?? ''),
    },
  ];
  const tabCommand = (command: TabCommand, id: string) => {
    const tab = tabs.find((t) => t.id === id);
    if (!mine || !tab) return;
    if (command === 'reload') go({ action: 'reload', tab: id });
    else if (command === 'copy')
      void navigator.clipboard?.writeText(tab.url).catch(() => undefined);
    else if (command === 'pin') go({ action: 'pin', tab: id, pinned: !tab.pinned });
    else if (command === 'close') go({ action: 'close', tab: id });
    else if (command === 'clear' && siteOrigin(tab.url))
      setClearing({ id, origin: siteOrigin(tab.url) });
  };
  const question = mine ? null : (state?.signIn?.id ?? state?.press ?? null);
  const doing = working && !mine ? state?.doing : null;
  // A paused bot may have ended its turn and still go on by itself.
  const stoppable = !mine && (working || !!state?.goesOn);
  const enabled = profile?.enabled !== false;
  const sites = profile?.signInPages ?? [];
  const busy =
    mine || state?.yielded
      ? `Give ${name} the browser back before switching.`
      : state?.asked
        ? `Answer ${name} before switching browsers.`
        : working
          ? `Wait for ${name} to finish or stop it before switching browsers.`
          : '';
  const hasTabs = tabs.length > 1 || (mine && tabs.length >= 1);
  const newPage =
    mine &&
    state?.url === 'about:blank' &&
    !state.loading &&
    (!state.title || state.title === 'about:blank');
  const googleRefused =
    mine &&
    /^https:\/\/accounts\.google\.com\/(?:v\d+\/)?signin\/rejected(?:[/?#]|$)/.test(
      state?.url ?? '',
    );
  const origin = mine && state?.url ? siteOrigin(state.url) : '';

  return (
    <aside
      className="bot-browser"
      style={color ? ({ '--browser-tab-color': color } as CSSProperties) : undefined}
      aria-label={`Browser of ${name}`}
      onKeyDown={(e) => {
        if (choosing) return;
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
            ref={addressBox}
            className="input"
            aria-label="Address"
            inputMode="url"
            autoComplete="off"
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
              // A fast submit can blur the field before the next frame. select() would
              // focus it again and cover the new site's address with the previous one.
              requestAnimationFrame(() => {
                if (document.activeElement === input) input.select();
              });
            }}
            onChange={(e) => setAddress(e.target.value)}
            onBlur={() => setAddress(null)}
          />
        </form>
        {!isRemoteClient() && (
          <button
            type="button"
            className="icon-round"
            aria-label="Vault: saved sign-ins"
            title={`Vault: sign-ins ${name} can use without seeing the password`}
            onClick={onVault}
          >
            <KeyIcon />
          </button>
        )}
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
                <strong>Website sign-ins</strong>
                <span>
                  Choose who shares sign-ins before you log in. A temporary browser forgets them
                  when it closes.
                </span>
                <span>
                  For a passkey, try another method the site offers. If Google refuses this browser,
                  stop and use the site’s other sign-in options.
                </span>
              </div>
            </li>
          </ul>
        </div>
      )}
      {(profile || hasTabs) && (
        <div className="bot-browser-pages">
          {profile && (
            <button
              type="button"
              className="btn bot-browser-profile"
              aria-haspopup="dialog"
              aria-label={`Browser for ${name}, ${browserLabel(profile, name)}`}
              title="Choose who shares website sign-ins"
              onClick={() => {
                setShowHelp(false);
                setChoosing(true);
              }}
            >
              <GlobeIcon size={16} />
              <span className="truncate">{browserLabel(profile, name)}</span>
              <ChevronDownIcon size={14} />
            </button>
          )}
          {hasTabs && (
            <PreviewTabStrip
              className="bot-browser-tabs"
              label="Pages"
              tabs={stripTabs}
              activeId={activeTabId}
              canReopen={false}
              atCap={tabs.length >= BROWSER_MAX_TABS}
              readOnly={!mine}
              tabTitle={tabTitle}
              menuItems={tabMenu}
              icon={() => (
                <span className="bot-browser-tab-icon" aria-hidden="true">
                  <GlobeIcon size={13} />
                  {color && <span className="bot-browser-tab-dot" />}
                </span>
              )}
              onActivate={(id) => go({ action: 'show', tab: id })}
              onNew={() => go({ action: 'new' })}
              onMove={(id, to) => go({ action: 'move', tab: id, to })}
              onCommand={tabCommand}
            />
          )}
        </div>
      )}
      {choosing && (
        <BrowserProfileDialog
          threadId={threadId}
          name={name}
          busy={busy}
          onClose={() => setChoosing(false)}
          onSaved={(saved) => {
            setChoosing(false);
            setProfile(saved);
            setAddress(null);
            if (saved.current !== profile?.current) {
              screen.current?.replaceChildren();
              setPicture(false);
              setState(null);
            }
            setVersion((v) => v + 1);
          }}
        />
      )}
      {clearing && (
        <ConfirmDelete
          hideTrigger
          open
          label="Clear site data"
          heading={`Clear site data for ${clearing.origin}?`}
          message={`This removes this website’s cookies and site data from ${profile ? browserLabel(profile, name) : 'the browser'} and closes its tabs. Other websites stay signed in.`}
          confirmLabel="Clear site data"
          onDismiss={() => setClearing(null)}
          onConfirm={async () => {
            await teamApi.browserGo(threadId, { action: 'clear', tab: clearing.id });
            setClearing(null);
          }}
        />
      )}
      {state?.loading && (
        <div className="bot-browser-loading" role="progressbar" aria-label="Loading" />
      )}
      <Screen
        threadId={threadId}
        state={state}
        mine={mine}
        open={picture && !newPage}
        escStops={stoppable}
        name={name}
      >
        <div
          ref={screen}
          className="bot-browser-picture"
          style={{ visibility: newPage ? 'hidden' : undefined }}
        />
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
        {(!picture || newPage) && (
          <div className="bot-browser-empty">
            <GlobeIcon width={32} height={32} />
            {!enabled ? (
              <p>The browser is off for {name}. You can turn it on in the bot’s rules.</p>
            ) : tabs.length && !newPage ? (
              <p>Loading the picture…</p>
            ) : mine && sites.length ? (
              <>
                <p>Type an address above or choose a site to sign in.</p>
                <div
                  className="bot-browser-sites"
                  onPointerDown={(e) => e.stopPropagation()}
                  onPointerUp={(e) => e.stopPropagation()}
                >
                  {sites.map(({ name, url }) => (
                    <button
                      type="button"
                      className="btn"
                      key={url}
                      onClick={() => go({ action: 'go', url })}
                    >
                      {name}
                    </button>
                  ))}
                </div>
              </>
            ) : mine ? (
              <p>Type a website address above.</p>
            ) : (
              <p>Ask {name} to open a website, or take over to sign in yourself.</p>
            )}
          </div>
        )}
      </Screen>
      {googleRefused && (
        <div className="error-banner" role="alert">
          Google declined this browser. Use another sign-in method the site offers.
          {!isRemoteClient() && ' For Gmail or Drive, connect the app in Tools and other apps.'}
        </div>
      )}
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
          ) : mine ? (
            <>
              {origin ? (
                <>
                  You’re on <strong dir="ltr">{origin}</strong>.{' '}
                </>
              ) : (
                'You have it. '
              )}
              {name} cannot see or use this page until you give it back.
            </>
          ) : state?.asked ? (
            <>
              <strong>{name} asks:</strong> {state.asked}
            </>
          ) : !enabled ? (
            `Website access is off for ${name}.`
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
            disabled={!state || !enabled}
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
  onSay: (text: string, now: boolean, requestId: string) => Promise<void>;
}) {
  const [text, setText] = useState('');
  const [interim, setInterim] = useState('');
  const [sending, setSending] = useState(false);
  const edits = useRef(0);
  const pending = useRef<{ edit: number; now: boolean; id: string } | null>(null);
  const [error, setError] = useState('');
  const displayed = interim ? mergeSpoken(text, interim) : text;
  const send = async (now: boolean) => {
    if (!text.trim() || sending) return;
    setSending(true);
    setError('');
    try {
      const submitted = edits.current;
      if (pending.current?.edit !== submitted || pending.current.now !== now)
        pending.current = { edit: submitted, now, id: crypto.randomUUID() };
      await onSay(text, now, pending.current.id);
      pending.current = null;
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

/** Show the actual site even when the narrow address field cuts it short or is being edited. */
function siteOrigin(url: string): string {
  try {
    const site = new URL(url);
    return site.protocol === 'https:' || site.protocol === 'http:' ? site.origin : '';
  } catch {
    return '';
  }
}

/** Without what every address has; whole when it is about to be edited. */
function shortUrl(url: string, whole = false): string {
  if (url === 'about:blank') return '';
  // Keep plain HTTP visible, especially when a page is asking the owner to sign in.
  return whole ? url : url.replace(/^https:\/\//, '').replace(/\/$/, '');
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
  const size = state ?? { width: 1280, height: 800 };
  const { width, height } = size;
  const active = state?.tabs.find((item) => item.active);
  const tab = active && state ? state.inputId : null;
  const input = useBrowserInput({
    box,
    id: useCallback(() => tab, [tab]),
    size: useCallback(() => ({ width, height }), [width, height]),
    send: useCallback(
      (page, events) =>
        (mine ? teamApi.browserInput : teamApi.browserYield)(threadId, events, page),
      [mine, threadId],
    ),
    mode: !open ? 'idle' : mine ? 'owner' : 'watch',
    atOnce: 1,
    escStops,
  });

  return (
    <div className="bot-browser-stage">
      <div
        ref={box}
        className={`bot-browser-screen${mine ? ' is-mine' : open ? ' is-open' : ''}`}
        style={{ aspectRatio: `${size.width} / ${size.height}` }}
        {...input.pointer}
      >
        {children}
        {open && (
          <textarea
            key={tab}
            className="bot-browser-keys"
            aria-label={`Type into the page of ${name}`}
            {...input.keys}
          />
        )}
      </div>
      {input.offerKeys && (
        <button type="button" className="btn bot-browser-type" onClick={input.showKeyboard}>
          Open the keyboard
        </button>
      )}
    </div>
  );
}
