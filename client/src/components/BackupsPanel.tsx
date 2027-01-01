import { useEffect, useState } from 'react';
import type { Backup, BackupState } from '../../../shared/backup';
import { api } from '../api';
import { formatBytes } from '../format';
import { FolderChoice } from './FolderChoice';
import { ConfirmDelete } from './ConfirmDelete';
import { ArchiveIcon } from './icons';
import './backups.css';

const WHY: Record<Backup['why'], string> = {
  day: 'Daily',
  hand: 'By hand',
  before: 'Before another one was put back',
  came: 'From another computer',
};
const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** Settings, Backups: copies of the bots, chats, boards and settings, and putting one back. */
export function BackupsPanel() {
  const [state, setState] = useState<BackupState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [asked, setAsked] = useState<string | null>(null);
  const [starting, setStarting] = useState<'itself' | 'owner' | null>(null);

  useEffect(() => {
    let on = true;
    api.backups().then(
      (s) => on && setState(s),
      (e: Error) => on && setError(e.message),
    );
    return () => {
      on = false;
    };
  }, []);

  const act = async (run: () => Promise<BackupState>) => {
    setBusy(true);
    setError(null);
    try {
      setState(await run());
    } catch (e) {
      setError((e as Error).message);
      await api.backups().then(setState, () => undefined);
    } finally {
      setBusy(false);
    }
  };

  const putBack = async (b: Backup) => {
    setBusy(true);
    setError(null);
    try {
      const before = await startedAt();
      const { restarts } = await api.putBackupBack(b.id);
      setStarting(restarts ? 'itself' : 'owner');
      if (restarts) await untilBack(before);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  if (starting)
    return (
      <section className="panel" aria-label="Backups">
        <h2>{starting === 'itself' ? 'Putting the backup back…' : 'Start ProjectBot again'}</h2>
        <p role="status">
          {starting === 'itself'
            ? 'ProjectBot starts again by itself. This page loads when it is ready.'
            : 'The backup is put back when ProjectBot starts. Close its window and start it again.'}
        </p>
      </section>
    );

  return (
    <section className="panel" aria-label="Backups">
      <div className="panel-header">
        <h2>
          <ArchiveIcon size={16} className="panel-title-icon" />
          <span>Backups</span>
        </h2>
        <button
          type="button"
          className="btn btn-sm"
          disabled={!state || busy}
          onClick={() => void act(api.makeBackup)}
        >
          {busy ? 'Working…' : 'Back up now'}
        </button>
      </div>
      <p className="muted">
        Your bots, chats, boards, skills and settings, with the files in them. Your projects&rsquo;
        own folders and the AI providers&rsquo; sign-ins are not part of it.
      </p>
      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}
      {!state ? (
        !error && <div className="skeleton" style={{ height: 120 }} />
      ) : (
        <>
          {state.failed && !error && (
            <div className="error-banner" role="alert">
              {state.failed}
            </div>
          )}
          <label className="backups-daily">
            <input
              type="checkbox"
              role="switch"
              checked={state.daily}
              disabled={busy}
              onChange={(e) => {
                const daily = e.target.checked;
                void act(() => api.setBackups({ daily }));
              }}
            />
            Make one every day
          </label>
          <div className="backups-place">
            <span>
              Kept in <code>{state.into}</code>
              {state.folder === null && (
                <small>
                  This is the same disk as the app. Choose a folder on another one to be safe when
                  this disk fails.
                </small>
              )}
            </span>
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              aria-expanded={choosing}
              onClick={() => setChoosing((v) => !v)}
            >
              {choosing ? 'Close' : 'Change'}
            </button>
          </div>
          {choosing && (
            <FolderChoice
              other={state.folder === null ? null : 'Use the data folder'}
              onChosen={(folder) => {
                setChoosing(false);
                void act(() => api.setBackups({ folder }));
              }}
            />
          )}
          {state.backups.length === 0 ? (
            <div className="empty-card">
              <ArchiveIcon size={24} />
              <p>No backup yet.</p>
              <span className="muted">
                Turn on daily backups above, or press Back up now to save a copy.
              </span>
            </div>
          ) : (
            <ul className="list backups-list">
              {state.backups.map((b) => (
                <li key={b.id}>
                  <span>
                    <strong>{when(b.madeAt)}</strong>
                    <small>
                      {WHY[b.why]}, {formatBytes(b.bytes)}
                      {b.folder !== state.into && `, in ${b.folder}`}
                    </small>
                    {b.tooNew && <small>A newer ProjectBot made it. Update this one first.</small>}
                  </span>
                  <span className="actions">
                    <button
                      type="button"
                      className="btn btn-sm"
                      aria-label={`Put back the backup of ${when(b.madeAt)}`}
                      disabled={busy || b.tooNew}
                      onClick={() => setAsked(b.id)}
                    >
                      Put back
                    </button>
                    <ConfirmDelete
                      label="Put back"
                      hideTrigger
                      open={asked === b.id}
                      onDismiss={() => setAsked(null)}
                      tone="primary"
                      heading="Put this backup back?"
                      message={`Everything is as it was on ${when(b.madeAt)}. What is there now is backed up first. Bots and terminals that run are stopped, and ProjectBot starts again. Files in your projects do not change.`}
                      confirmLabel="Put back"
                      onConfirm={() => putBack(b)}
                    />
                    <ConfirmDelete
                      label={`Delete the backup of ${when(b.madeAt)}`}
                      small
                      disabled={busy}
                      heading="Delete this backup?"
                      message={`The backup of ${when(b.madeAt)} is deleted for good.`}
                      onConfirm={() => act(() => api.deleteBackup(b.id))}
                    />
                  </span>
                </li>
              ))}
            </ul>
          )}
          {state.damaged.length > 0 && (
            <p>
              The damaged database that was replaced is still in{' '}
              <code>{state.damaged.join(', ')}</code>. Messages you delete stay in it, so delete the
              folder when you no longer need it.
            </p>
          )}
          <p className="faint">
            The newest five are kept, then one for each of seven days and four weeks. Anyone who can
            open the folder can read your chats in it. Saved passwords are locked, and open only
            with the key in this computer&rsquo;s data folder.
          </p>
        </>
      )}
    </section>
  );
}

/** When the app that answers now was started. null: none answers. */
const startedAt = () =>
  fetch('/api/health').then(
    async (r) => ((await r.json()) as { since?: number }).since ?? null,
    () => null,
  );

/** Waits until another start of the app answers, then loads it. */
async function untilBack(before: number | null): Promise<void> {
  for (;;) {
    await new Promise((r) => setTimeout(r, 1000));
    const now = await startedAt();
    if (now !== null && now !== before) return location.reload();
  }
}
