import { useEffect, useId, useRef, useState } from 'react';
import type { Routine, RoutineHook } from '../../../shared/routines';
import { CopyField } from './CopyField';
import { teamApi } from './teamApi';
import { whenWords } from './words';

/** Where to call a routine, the secret that proves who calls, and what came in. */
export function HookDialog({ routine, onClose }: { routine: Routine; onClose: () => void }) {
  const [hook, setHook] = useState<RoutineHook | null>(null);
  const [secret, setSecret] = useState('');
  const [filtersText, setFiltersText] = useState('');
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const asked = useRef(false);
  const id = useId();
  const act = async (what: () => Promise<void>) => {
    try {
      setError('');
      await what();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const apply = (next: RoutineHook) => {
    setHook(next);
    setFiltersText((next.filters ?? []).join(', '));
  };
  const renew = () =>
    act(async () => {
      const made = await teamApi.newRoutineSecret(routine.id);
      apply(made);
      setSecret(made.secret);
    });
  const saveFilters = () =>
    act(async () => {
      const filters = filtersText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      apply(await teamApi.saveRoutineHook(routine.id, { filters }));
    });
  const toggleInternet = (internet: boolean) =>
    act(async () => {
      apply(await teamApi.saveRoutineHook(routine.id, { internet }));
    });
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
    if (asked.current) return;
    asked.current = true;
    void act(async () => {
      const now = await teamApi.routineHook(routine.id);
      apply(now);
      if (!now.path) await renew();
    });
  });
  return (
    <dialog
      ref={dialog}
      className="confirm-dialog team-dialog"
      aria-labelledby={`${id}-heading`}
      onClose={onClose}
    >
      <div className="dialog-body">
        <h2 id={`${id}-heading`}>Call {routine.title}</h2>
        <p className="muted">Another program starts it by sending JSON to its address.</p>
        {hook?.path && (
          <CopyField
            label="Address on this computer"
            value={new URL(hook.path, window.location.origin).href}
          />
        )}
        {secret && (
          <>
            <CopyField label="Secret" value={secret} />
            <p>
              <strong>Copy the secret now.</strong> It is not shown again. A program on this
              computer sends it as <code>Authorization: Bearer …</code>
            </p>
          </>
        )}
        {hook?.path && !secret && (
          <p>
            Lost the secret?{' '}
            <button type="button" className="link-button" onClick={() => void renew()}>
              Make a new one
            </button>
            . The old one stops working at once.
          </p>
        )}
        {hook?.path && (
          <>
            <div className="field">
              <label htmlFor={`${id}-filters`}>Only for these events</label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                <input
                  id={`${id}-filters`}
                  className="input"
                  placeholder="Optional, e.g. push, pull_request"
                  value={filtersText}
                  onChange={(e) => setFiltersText(e.target.value)}
                  style={{ flex: '1 1 200px', minWidth: 0 }}
                />
                <button type="button" className="btn" onClick={() => void saveFilters()}>
                  Save filter
                </button>
              </div>
              <p className="muted">
                Leave blank for any event. Matches X-Event or X-GitHub-Event. ping is always
                answered.
              </p>
            </div>
            <div className="field">
              <label className="routine-review">
                <input
                  type="checkbox"
                  checked={Boolean(hook.internet)}
                  disabled={!hook.internetReady && !hook.internet}
                  onChange={(e) => void toggleInternet(e.target.checked)}
                />
                Allow from the internet
              </label>
              {!hook.internetReady && !hook.internet && (
                <p className="muted">
                  First link this computer to your account at projectbot.me, under Settings, Access.
                </p>
              )}
              {hook.internet && !hook.publicUrl && (
                <p className="muted">
                  This computer is not connected to projectbot.me now, so nothing arrives from the
                  internet.
                </p>
              )}
              {hook.internet && hook.publicUrl && (
                <>
                  <CopyField label="Public address" value={hook.publicUrl} />
                  <p className="muted">
                    GitHub: paste this address and the secret, and choose application/json. Anything
                    else signs what it sends with the secret, and never sends the secret itself. It
                    works while this computer is on.
                  </p>
                </>
              )}
            </div>
          </>
        )}
        {!!hook?.events.length && (
          <>
            <h3>What came in</h3>
            <ul className="hook-events">
              {hook.events.map((e) => (
                <li key={e.id}>
                  {e.kind}, {whenWords(e.at)}
                  {e.waiting && ' (waits for the run before it)'}
                </li>
              ))}
            </ul>
          </>
        )}
        {error && (
          <div className="error-banner" role="alert">
            {error}
          </div>
        )}
      </div>
      <div className="dialog-footer">
        <button type="button" className="btn btn-primary" onClick={() => dialog.current?.close()}>
          Done
        </button>
      </div>
    </dialog>
  );
}
