import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import type { DirectoryEntry, DirectoryListing } from '../../../shared/types';
import { api } from '../api';
import { SERVER_NAME } from '../onServer';
import { AppGlyph } from './AppGlyph';
import './folder-browser.css';

/** "C:\Code\shop" as places to go to: C:, Code, shop. */
export function stepsTo(folder: string): { name: string; path: string }[] {
  const share = /^\\\\[^\\]+\\[^\\]+/.exec(folder)?.[0];
  const sep = share || /^[A-Za-z]:/.test(folder) ? '\\' : '/';
  const root = share ?? (sep === '/' ? '/' : folder.slice(0, 2));
  const steps = [{ name: root, path: share || sep === '/' ? root : `${root}\\` }];
  let at = sep === '/' ? '' : root;
  for (const name of folder.slice(root.length).split(sep).filter(Boolean))
    steps.push({ name, path: (at += `${sep}${name}`) });
  return steps;
}
/** Beyond this many a list is searched and not read. */
const MANY = 12;

/**
 * Choosing a folder: in the computer's own window where there is one, or by opening folders here. A path can be
 * pasted, but nobody has to know one.
 */
export function FolderBrowser({
  start,
  onListing,
  before,
  badge,
}: {
  /** Where it opens. One that is gone is no error: it begins in the owner's own folder. */
  start?: string | null;
  /** The folder that is open now. */
  onListing: (listing: DirectoryListing) => void;
  /** Put before each folder, such as a box to tick. */
  before?: (entry: DirectoryEntry) => ReactNode;
  badge?: (entry: DirectoryEntry) => ReactNode;
}) {
  const [listing, setListing] = useState<DirectoryListing | null>(null);
  const [error, setError] = useState('');
  const [words, setWords] = useState('');
  const [pasting, setPasting] = useState(false);
  const [typed, setTyped] = useState('');
  const [asking, setAsking] = useState(false);
  const [opening, setOpening] = useState(false);
  const live = useRef({ turn: 0, window: null as AbortController | null });
  const list = useRef<HTMLDivElement>(null);

  const show = useCallback(
    async (folder?: string | null, orHome = false): Promise<boolean> => {
      const mine = ++live.current.turn;
      setOpening(true);
      try {
        const now = await api.browse(folder ?? undefined).catch((e: Error) => {
          if (orHome) return api.browse();
          throw e;
        });
        // A slower answer must not take the owner back.
        if (mine !== live.current.turn) return false;
        setListing(now);
        setError('');
        setWords('');
        list.current?.scrollTo?.({ top: 0 });
        onListing(now);
        return true;
      } catch (e) {
        if (mine !== live.current.turn) return false;
        setError((e as Error).message);
        return false;
      } finally {
        if (mine === live.current.turn) setOpening(false);
      }
    },
    [onListing],
  );
  const first = useRef(start);
  useEffect(() => {
    const now = live.current;
    void show(first.current, true);
    return () => {
      now.turn++;
      now.window?.abort();
    };
  }, [show]);

  /** Only its own answer puts the box away: another folder may still be opening while the owner writes. */
  const paste = async () => {
    if (typed.trim() && (await show(unquoted(typed)))) setPasting(false);
  };
  const ask = async () => {
    const stop = new AbortController();
    live.current.window = stop;
    setAsking(true);
    setError('');
    try {
      const { path } = await api.askFolder(listing?.path ?? '', stop.signal);
      if (path) await show(path);
    } catch (e) {
      if (!stop.signal.aborted) setError((e as Error).message);
    } finally {
      if (!stop.signal.aborted) setAsking(false);
    }
  };

  if (!listing)
    return error ? (
      <div className="error-banner" role="alert">
        {error}
      </div>
    ) : (
      <div className="folder-list skeleton" aria-busy="true" aria-label="Loading folders" />
    );
  const steps = stepsTo(listing.path);
  const shown = listing.entries.filter((e) =>
    e.name.toLowerCase().includes(words.trim().toLowerCase()),
  );
  return (
    <div className="folder-browser">
      {/* A server's window would open where nobody sits. */}
      {listing.window && !SERVER_NAME && (
        <div className="folder-window">
          <button type="button" className="btn" disabled={asking} onClick={() => void ask()}>
            {asking ? 'Choose it in the window…' : 'Choose in a window'}
          </button>
          <span className="muted" role="status">
            {asking ? 'It is open on this computer.' : 'Or open it here:'}
          </span>
        </div>
      )}
      <nav className="folder-steps" aria-label="Where you are">
        {steps.map((s, i) => (
          <span key={s.path}>
            {i > 0 && <span aria-hidden="true">›</span>}
            <button
              type="button"
              aria-current={i === steps.length - 1 ? 'location' : undefined}
              onClick={() => void show(s.path)}
            >
              {s.name}
            </button>
          </span>
        ))}
      </nav>
      <div className="folder-places">
        <button type="button" className="btn btn-sm" onClick={() => void show(listing.home)}>
          Home
        </button>
        {listing.roots.length > 1 &&
          listing.roots.map((root) => (
            <button type="button" key={root} className="btn btn-sm" onClick={() => void show(root)}>
              {root.replace(/\\$/, '')}
            </button>
          ))}
        {listing.entries.length > MANY && (
          <input
            type="search"
            className="input"
            aria-label="Search in this folder"
            placeholder="Search in this folder"
            value={words}
            onChange={(e) => setWords(e.target.value)}
            onKeyDown={(e) => {
              // The form around it would add the project.
              if (e.key !== 'Enter') return;
              e.preventDefault();
              if (shown.length === 1) void show(shown[0]!.path);
            }}
          />
        )}
      </div>
      <div ref={list} className="folder-list" role="list" aria-label="Folders" aria-busy={opening}>
        {!shown.length && (
          <p className="faint">{words ? 'No folder with that name.' : 'No folders in here.'}</p>
        )}
        {shown.map((entry) => (
          <div key={entry.path} role="listitem" className="folder-row">
            {before?.(entry)}
            <button
              type="button"
              className="folder-name"
              title={entry.path}
              onClick={() => void show(entry.path)}
            >
              <AppGlyph kind="files" size={20} />
              <span className="truncate">{entry.name}</span>
              {badge?.(entry)}
            </button>
          </div>
        ))}
      </div>
      {pasting ? (
        <div className="path-row">
          <input
            className="input mono"
            aria-label="Path of the folder"
            autoFocus
            spellCheck={false}
            autoComplete="off"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              e.preventDefault();
              void paste();
            }}
          />
          <button
            type="button"
            className="btn"
            disabled={!typed.trim()}
            onClick={() => void paste()}
          >
            Open
          </button>
        </div>
      ) : (
        <button
          type="button"
          className="link-button"
          onClick={() => {
            setTyped('');
            setPasting(true);
          }}
        >
          Paste a path instead
        </button>
      )}
      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}
/** Windows copies a path with quotes around it. */
const unquoted = (path: string) => path.trim().replace(/^"(.*)"$/, '$1');
