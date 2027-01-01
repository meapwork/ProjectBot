import { projectsAdded } from '../lib/projectAdditions';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { BulkAddResult, DirectoryListing, ProjectDetail } from '../../../shared/types';
import { api } from '../api';
import { FolderBrowser } from './FolderBrowser';
import { CheckIcon, CloseIcon } from './icons';

/** localStorage key for the dialog's memory: where the last tracked folder lives. */
const LAST_DIR_KEY = 'pm-track-dialog-dir';

const lastPlace = (): string | null => {
  try {
    return localStorage.getItem(LAST_DIR_KEY);
  } catch {
    return null;
  }
};

/** Parent folder of an absolute path, tolerating both separators and both roots. */
function parentDir(folder: string): string | null {
  const trimmed = folder.replace(/[/\\]+$/, '');
  if (!trimmed) return null;
  const cut = trimmed.replace(/[/\\][^/\\]*$/, '');
  if (!cut) return trimmed.startsWith('/') ? '/' : null;
  if (/^[A-Za-z]:$/.test(cut)) return `${cut}\\`;
  return cut;
}

/** Adds a folder of this computer as a project, or several at once. */
export function AddProjectDialog({
  open,
  onClose,
  onAdded,
  onAddedMany,
}: {
  open: boolean;
  onClose: () => void;
  onAdded: (project: ProjectDetail) => void;
  onAddedMany?: (result: BulkAddResult) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [listing, setListing] = useState<DirectoryListing | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  /** Remember a browsed location for the next visit. */
  function rememberLocation(folder: string) {
    try {
      localStorage.setItem(LAST_DIR_KEY, folder);
    } catch {
      // Storage unavailable (e.g. private mode): the dialog still works.
    }
  }

  /** Remember the added folder's parent for the next visit. */
  function rememberDir(folder: string) {
    const parent = parentDir(folder);
    if (!parent) return;
    rememberLocation(parent);
  }

  /** Where the owner went is where it opens again. Adding one saves the folder around it instead. */
  const onListing = useCallback((now: DirectoryListing) => {
    setListing(now);
    rememberLocation(now.path);
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      setError(null);
      setListing(null);
      setSelected([]);
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  function toggleSelected(folder: string, isTracked?: boolean) {
    if (isTracked) return;
    setSelected((prev) =>
      prev.some((p) => p.toLowerCase() === folder.toLowerCase())
        ? prev.filter((p) => p.toLowerCase() !== folder.toLowerCase())
        : [...prev, folder],
    );
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (selected.length > 1) {
        const result = await api.addProjects(selected);
        if (result.added.length === 0) {
          setError(result.skipped[0]?.reason ?? 'None of these folders could be added.');
          return;
        }
        rememberDir(result.added[result.added.length - 1]!.path);
        projectsAdded(result.added);
        if (onAddedMany) {
          onAddedMany(result);
        } else {
          // Fall back to single-callback usage: open the first project added.
          onAdded(result.added[0]! as ProjectDetail);
        }
        if (result.skipped.length > 0) {
          setError(
            `Skipped ${result.skipped.length}: ${result.skipped.map((s) => `${s.path} (${s.reason})`).join('; ')}`,
          );
        }
      } else {
        const single = chosen[0];
        if (!single) return;
        const created = await api.addProject(single);
        rememberDir(created.path);
        projectsAdded([created]);
        onAdded(created);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  // A whole drive or the owner's own folder is where projects are, and never one.
  const tooWide = !listing?.parent || listing.path === listing.home;
  const already = !selected.length && !!listing?.trackedAs;
  const chosen = selected.length ? selected : listing && !tooWide ? [listing.path] : [];
  const isTicked = (folder: string) =>
    selected.some((p) => p.toLowerCase() === folder.toLowerCase());
  const nameOf = (folder: string) =>
    folder
      .replace(/[/\\]+$/, '')
      .split(/[/\\]/)
      .at(-1);
  const primaryLabel = saving
    ? 'Adding…'
    : chosen.length > 1
      ? `Add ${chosen.length} projects`
      : chosen.length === 1
        ? `Add “${nameOf(chosen[0]!)}”`
        : 'Add project';

  return (
    <dialog ref={dialogRef} onClose={onClose} aria-labelledby="add-project-title">
      <form onSubmit={submit}>
        <div className="dialog-body">
          <h2 id="add-project-title">Add a project</h2>
          <p className="muted" style={{ margin: 0 }}>
            Go to the folder of your project, or tick it. Tick several to add them all.
          </p>
          {open && (
            <FolderBrowser
              start={lastPlace()}
              onListing={onListing}
              before={(entry) => (
                <input
                  type="checkbox"
                  aria-label={
                    entry.isTracked ? `${entry.name} is added already` : `Tick ${entry.name}`
                  }
                  checked={entry.isTracked || isTicked(entry.path)}
                  disabled={entry.isTracked}
                  onChange={() => toggleSelected(entry.path, entry.isTracked)}
                />
              )}
              badge={(entry) =>
                entry.isTracked ? (
                  <span className="badge badge-tracked" title="It is in ProjectBot already">
                    <CheckIcon size={12} /> added
                  </span>
                ) : (
                  entry.isGitRepo && <span className="badge">git</span>
                )
              }
            />
          )}
          {listing?.trackedAs && (
            <div className="notice" role="status">
              <span>
                This folder is here already, as <b>{listing.trackedAs}</b>.
              </span>
            </div>
          )}

          {selected.length > 0 && (
            <div className="field">
              <label>
                Ticked ({selected.length})
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  style={{ marginLeft: 8 }}
                  onClick={() => setSelected([])}
                >
                  Clear
                </button>
              </label>
              <div className="selected-list" aria-label="Ticked folders">
                {selected.map((s) => (
                  <span key={s} className="chip mono" title={s}>
                    <span className="truncate" style={{ maxWidth: 380 }}>
                      {s}
                    </span>
                    <button
                      type="button"
                      className="chip-x"
                      aria-label={`Remove ${s}`}
                      onClick={() => toggleSelected(s)}
                    >
                      <CloseIcon size={12} />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}

          {error && (
            <div className="error-banner" role="alert">
              {error}
            </div>
          )}
        </div>
        <div className="dialog-footer">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={saving || already || !chosen.length}
          >
            {saving && <span className="spinner" />}
            {primaryLabel}
          </button>
        </div>
      </form>
    </dialog>
  );
}
