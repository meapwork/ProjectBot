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
import { siteOrigin, tabsToClose } from '../../../shared/browserTabs';
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ChevronDownIcon,
  CloseIcon,
  GlobeIcon,
  HelpIcon,
  KeyIcon,
  PauseIcon,
  PinIcon,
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
  const [clearing, setClearing] = useState<{
    id: string;
    origin: string;
    view: string;
    confirmed?: boolean;
  } | null>(null);
  const [version, setVersion] = useState(0);
  const [focus, setFocus] = useState<{ view: string } | { tab: string } | null>(null);
  const handledFocus = useRef<typeof focus>(null);
  const screen = useRef<HTMLDivElement>(null);
  const addressBox = useRef<HTMLInputElement>(null);
  const reopenButton = useRef<HTMLButtonElement>(null);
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
      setClearing((pending) => {
        // Clearing closes the tabs first. Keep the result visible if deleting the data then fails.
        if (pending?.confirmed) return pending;
        if (!pending || frame.state.control !== 'owner' || pending.view !== frame.state.inputId)
          return null;
        const target = frame.state.tabs.find((t) => t.id === pending.id);
        return target && siteOrigin(target.url) === pending.origin ? pending : null;
      });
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
      setClearing(null);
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
      if (!state || !mine) return;
      const result = await teamApi.browserGo(threadId, move, state.inputId);
      if (move.action === 'new' || (move.action === 'close' && !result.tabs.length)) {
        setFocus({ view: result.inputId });
      } else if (move.action === 'reopen' && !state.tabs.length) {
        // The restored tab keeps its ID as the website replaces its first blank document.
        const opened = result.tabs.find((t) => t.active);
        if (opened) setFocus({ tab: opened.id });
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
  const hasTabs = tabs.length > 1 || (tabs.length === 1 && (mine || tabs[0]!.pinned));
  const panelId = hasTabs ? `browser-page-${threadId}` : undefined;
  const tabOwner = [
    name,
    profile && browserLabel(profile, name),
    mine ? 'You have control' : `${name} has control`,
  ]
    .filter(Boolean)
    .join(' · ');
  const stripTabs: StripTab[] = tabs.map((t) => ({
    id: t.id,
    title: t.title && t.title !== 'about:blank' ? t.title : shortUrl(t.url) || 'New page',
    pinned: t.pinned,
    showPinnedTitle: true,
    canDuplicate: t.canDuplicate,
    loading: t.loading,
    blank: t.url === 'about:blank',
    address: t.url === 'about:blank' ? null : t.url,
    site: siteOrigin(t.url) || undefined,
    description: tabOwner,
  }));
  const tabTitle = (tab: StripTab) => {
    const page = tab.pinned ? `${tab.title}, pinned` : tab.title;
    const movable = mine && tabs.some((t) => t.id !== tab.id && t.pinned === tab.pinned);
    return [
      page,
      siteOrigin(tab.address ?? ''),
      tabOwner,
      movable && 'Alt+Left or Alt+Right moves this tab',
    ]
      .filter(Boolean)
      .join('\n');
  };
  const tabMenu = (tab: StripTab, standard: TabMenuItem[]): TabMenuItem[] => [
    ...standard,
    {
      command: 'clear',
      label: 'Clear site data',
      icon: <TrashIcon />,
      divider: true,
      danger: true,
      disabled: !siteOrigin(tab.address ?? ''),
    },
  ];
  const tabCommand = (command: TabCommand, id: string) => {
    const tab = tabs.find((t) => t.id === id);
    if (!mine || !tab) return;
    if (command === 'new-right') go({ action: 'new', after: id });
    else if (command === 'reload' || command === 'close' || command === 'duplicate')
      go({ action: command, tab: id });
    else if (command === 'reopen' && state.reopen) go({ action: 'reopen', tab: state.reopen });
    else if (command === 'close-others' || command === 'close-left' || command === 'close-right') {
      const targets = tabsToClose(tabs, id, command).map((t) => t.id);
      if (targets.length) go({ action: command, tab: id, targets });
    } else if (command === 'copy')
      void navigator.clipboard?.writeText(tab.url).catch(() => undefined);
    else if (command === 'pin') go({ action: 'pin', tab: id, pinned: !tab.pinned });
    else if (command === 'clear') {
      const origin = siteOrigin(tab.url);
      if (origin) setClearing({ id, origin, view: state.inputId });
    }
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
  const newPage =
    mine &&
    state?.url === 'about:blank' &&
    !state.loading &&
    (!state.title || state.title === 'about:blank');
  // The reply and the first picture can arrive in either order. Use each request only once.
  useEffect(() => {
    // A command can finish while the feed reconnects. Wait for the view before consuming it.
    if (!focus || focus === handledFocus.current || !state?.inputId) return;
    if (mine && ('tab' in focus ? focus.tab !== activeTabId : focus.view !== state.inputId)) return;
    handledFocus.current = focus;
    if (!mine) return;
    if ('view' in focus && newPage) return addressBox.current?.focus();
    // The strip disappears with the last tab. Restore focus only if it was lost.
    if (document.activeElement !== document.body) return;
    if (activeTabId) document.getElementById(`preview-tab-${activeTabId}`)?.focus();
    else (reopenButton.current ?? addressBox.current)?.focus();
  }, [activeTabId, focus, mine, newPage, state?.inputId]);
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
              <ChevronDownIcon size={16} />
              <div>
                <strong>Tabs</strong>
                <span>
                  Take over to open up to {BROWSER_MAX_TABS} tabs. Use the arrow beside New tab to
                  find a page or pin it. Drag a tab or press Alt+Left or Alt+Right to move it. You
                  can reopen pages you close until you give the browser back.
                </span>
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
              <span className="truncate bot-browser-long-profile">
                {browserLabel(profile, name)}
              </span>
              <span className="truncate bot-browser-short-profile">
                {profile.current === 'project'
                  ? 'Project'
                  : profile.name || browserLabel(profile, name)}
              </span>
              <ChevronDownIcon size={14} />
            </button>
          )}
          {hasTabs && (
            <PreviewTabStrip
              className="bot-browser-tabs"
              label="Pages"
              panelId={panelId}
              view={state?.inputId}
              tabs={stripTabs}
              activeId={activeTabId}
              canReopen={!!state?.reopen}
              atCap={tabs.length >= BROWSER_MAX_TABS}
              readOnly={!mine}
              tabTitle={tabTitle}
              menuItems={tabMenu}
              icon={(tab) => (
                <span className="bot-browser-tab-icon" aria-hidden="true">
                  {tab.pinned ? <PinIcon size={13} /> : <GlobeIcon size={13} />}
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
          message={`This closes this site’s tabs and removes its cookies and data from ${profile ? browserLabel(profile, name) : 'the browser'}. It can sign out everyone who uses this profile on this site.`}
          confirmLabel="Clear site data"
          onDismiss={() => setClearing(null)}
          onConfirm={async () => {
            setClearing({ ...clearing, confirmed: true });
            await teamApi.browserGo(
              threadId,
              { action: 'clear', tab: clearing.id, origin: clearing.origin },
              clearing.view,
            );
          }}
        />
      )}
      {state?.loading && (
        <div className="bot-browser-loading" role="progressbar" aria-label="Loading" />
      )}
      <Screen
        threadId={threadId}
        panelId={panelId}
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
            {enabled && mine && !tabs.length && state.reopen && (
              <button
                ref={reopenButton}
                type="button"
                className="btn"
                onPointerDown={(e) => e.stopPropagation()}
                onPointerUp={(e) => e.stopPropagation()}
                onClick={() => go({ action: 'reopen', tab: state.reopen! })}
              >
                <RefreshIcon size={16} />
                Reopen closed tab
              </button>
            )}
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

/** Without what every address has; whole when it is about to be edited. */
function shortUrl(url: string, whole = false): string {
  if (url === 'about:blank') return '';
  // Keep plain HTTP visible, especially when a page is asking the owner to sign in.
  return whole ? url : url.replace(/^https:\/\//, '').replace(/\/$/, '');
}

/** The picture of the page. In the owner's hands it takes the mouse, the finger and the keyboard. */
function Screen({
  threadId,
  panelId,
  state,
  mine,
  open,
  escStops,
  name,
  children,
}: {
  threadId: number;
  panelId?: string;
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
    <div
      className="bot-browser-stage"
      id={panelId}
      role={panelId ? 'tabpanel' : undefined}
      aria-labelledby={panelId && active ? `preview-tab-${active.id}` : undefined}
    >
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
