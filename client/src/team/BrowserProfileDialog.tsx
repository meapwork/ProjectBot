import { useEffect, useId, useRef, useState } from 'react';
import type { BrowserChoice } from '../../../shared/browser';
import { GlobeIcon } from '../components/icons';
import { SignedIn } from './BotRules';
import { teamApi } from './teamApi';

export function browserLabel(profile: BrowserChoice, bot: string): string {
  if (profile.current === 'own') return `Only ${bot}`;
  if (profile.current === 'temporary') return 'Temporary';
  return profile.current === 'project' ? 'Project browser' : `Profile · ${profile.name}`;
}

/** Only the browser changes. A bot can keep following its project's other rules. */
export function BrowserProfileDialog({
  threadId,
  name,
  busy,
  onSaved,
  onClose,
}: {
  threadId: number;
  name: string;
  busy: string;
  onSaved: (profile: BrowserChoice) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const [before, setBefore] = useState<BrowserChoice | null>(null);
  const [choice, setChoice] = useState<BrowserChoice['current'] | null>(null);
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
    let current = true;
    void teamApi.browserProfile(threadId).then(
      (profile) => {
        if (!current) return;
        setBefore(profile);
        setChoice(profile.source === 'project' ? null : profile.current);
      },
      (e: Error) => {
        if (current) setError(e.message);
      },
    );
    return () => {
      current = false;
    };
  }, [threadId]);
  const changed = before && choice !== (before.source === 'project' ? null : before.current);
  const switching = before && (choice ?? before.projectDefault) !== before.current;
  const allowed = before && changed && !creating && !saving && !(switching && busy);
  const save = async () => {
    if (!before || !allowed) return;
    setSaving(true);
    setError('');
    try {
      const result = await teamApi.changeBrowser(threadId, before, choice);
      onSaved(result);
      dialog.current?.close();
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  };
  return (
    <dialog
      ref={dialog}
      className="confirm-dialog team-dialog browser-choice"
      aria-labelledby={heading}
      onClose={onClose}
    >
      <div className="dialog-body">
        <h2 id={heading}>
          <GlobeIcon size={16} className="team-head-icon" />
          Browser for {name}
        </h2>
        {before && (
          <>
            <p>
              <strong>{browserLabel(before, name)}</strong>
              {before.source === 'project' ? ' is the project default.' : ' is selected now.'}
            </p>
            <SignedIn
              projectId={before.projectId}
              alone
              value={choice ?? before.projectDefault}
              disabled={saving}
              onChange={setChoice}
              onAdding={setCreating}
              showSharing={name}
              follow={
                before.source === 'custom'
                  ? undefined
                  : { active: choice === null, choose: () => setChoice(null) }
              }
            />
            {busy ? (
              <p>{busy}</p>
            ) : (
              switching &&
              !creating && (
                <p>
                  Switching closes {name}’s tabs in every chat.{' '}
                  {before.current === 'temporary'
                    ? 'This clears the temporary sign-ins.'
                    : 'Sign-ins stay in the old browser. You can switch back later.'}
                </p>
              )
            )}
          </>
        )}
        {!before && !error && <p>Loading browser settings…</p>}
        {error && (
          <div className="error-banner" role="alert">
            {error}
          </div>
        )}
      </div>
      <div className="dialog-footer">
        <button type="button" className="btn" onClick={() => dialog.current?.close()}>
          Cancel
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={!allowed}
          onClick={() => void save()}
        >
          {switching ? 'Switch browser' : 'Save'}
        </button>
      </div>
    </dialog>
  );
}
