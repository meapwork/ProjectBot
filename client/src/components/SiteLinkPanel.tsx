import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import { SITE_LINK_NAME_MAX, type SiteLinkStatus } from '../../../shared/siteLink';
import { formatRelative } from '../format';
import { serialPoll } from '../lib/serialPoll';
import { askSitePage, isRemoteClient, isSiteClient } from '../remote';
import { ConfirmDelete } from './ConfirmDelete';
import { KeyIcon } from './icons';
import { siteLinkApi } from './siteLinkApi';
import { SiteOpenPanel } from './SiteOpenPanel';

const box = {
  padding: 12,
  borderRadius: 'var(--radius)',
  border: '1px solid var(--border)',
  background: 'var(--surface-2)',
} as const;

/**
 * Settings, Access, Your account (docs/WEB-APP.md): sign in with your projectbot.me account to add this computer
 * and open it from any browser. No pairing codes. Answered on this computer only.
 */
export function SiteLinkPanel({ onError }: { onError: (message: string) => void }) {
  if (isSiteClient()) {
    return (
      <section className="panel" aria-label="Your account">
        <div className="panel-header">
          <h2>
            <KeyIcon size={16} className="panel-title-icon" />
            <span>Your account</span>
          </h2>
          <span className="panel-status-pill is-on">opened from the site</span>
        </div>
        <p className="faint" style={{ margin: '0 0 12px', fontSize: 12.5 }}>
          You opened this computer from your account at projectbot.me. Account sign-in and remote
          access are managed in Settings on the computer running ProjectBot.
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button type="button" className="btn" onClick={() => askSitePage('account')}>
            Your computers
          </button>
          <ConfirmDelete
            label="Sign this browser out"
            text="Sign this browser out"
            icon={null}
            heading="Close this computer in this browser?"
            message="This computer closes in this browser. You stay signed in to your account, so whoever uses this browser can open it again from there. On a computer that is not yours, sign out of the account too."
            confirmLabel="Sign out"
            onConfirm={() => askSitePage('leave')}
          />
        </div>
      </section>
    );
  }
  if (isRemoteClient()) {
    return (
      <section className="panel" aria-label="Your account">
        <div className="panel-header">
          <h2>
            <KeyIcon size={16} className="panel-title-icon" />
            <span>Your account</span>
          </h2>
          <span className="panel-status-pill">managed on the computer</span>
        </div>
        <p className="faint" style={{ margin: 0, fontSize: 12.5 }}>
          Signing this computer in to an account at projectbot.me is done in Settings on the
          computer running ProjectBot.
        </p>
      </section>
    );
  }
  return <LocalSiteLinkPanel onError={onError} />;
}

function LocalSiteLinkPanel({ onError }: { onError: (message: string) => void }) {
  const [status, setStatus] = useState<SiteLinkStatus | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const id = useId();
  const state = status?.state;

  const load = useCallback(async () => {
    try {
      setStatus(await siteLinkApi.status());
    } catch (e) {
      onError((e as Error).message);
    }
  }, [onError]);
  // While signing in, pick up the completed connection right away.
  const quick = state === 'waiting' || state === 'approved';
  useEffect(
    () => serialPoll(load, quick ? 1500 : 30_000, { pauseWhenHidden: true }),
    [load, quick],
  );

  async function act(run: () => Promise<SiteLinkStatus>) {
    setBusy(true);
    try {
      setStatus(await run());
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function begin(event: FormEvent) {
    event.preventDefault();
    // Open the tab inside the click handler so the browser allows it, then point it to the one-time connect URL.
    const tab = window.open('', '_blank');
    void act(async () => {
      try {
        const next = await siteLinkApi.begin(name.trim());
        if (tab && next.connectUrl) tab.location.replace(next.connectUrl);
        else tab?.close();
        return next;
      } catch (e) {
        tab?.close();
        throw e;
      }
    });
  }

  const host = status ? new URL(status.site).host : 'projectbot.me';
  const pill = !status
    ? 'loading…'
    : state === 'linked'
      ? 'signed in'
      : state === 'waiting' || state === 'approved'
        ? 'signing in…'
        : 'signed out';

  return (
    <section className="panel" aria-label="Your account">
      <div className="panel-header">
        <h2>
          <KeyIcon size={16} className="panel-title-icon" />
          <span>Your account</span>
        </h2>
        <span className={`panel-status-pill${state === 'linked' ? ' is-on' : ''}`}>{pill}</span>
      </div>
      {state !== 'linked' && (
        <p className="muted" style={{ margin: '0 0 12px' }}>
          Sign in with your account at {host} to add this computer and open it from any browser.
          ProjectBot only connects out to {host}; nothing on this computer is opened to the
          internet.
        </p>
      )}
      {status?.problem && (
        <div className="error-banner" role="alert" style={{ marginBottom: 12 }}>
          {status.problem}
        </div>
      )}

      {state === 'off' && (
        <form onSubmit={begin} style={{ display: 'grid', gap: 8 }}>
          <label htmlFor={`${id}-name`}>Name of this computer in the list</label>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <input
              id={`${id}-name`}
              className="input"
              maxLength={SITE_LINK_NAME_MAX}
              autoComplete="off"
              placeholder="Leave empty for the computer's own name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              style={{ flex: '1 1 240px', minWidth: 0 }}
            />
            <button type="submit" className="btn btn-primary" disabled={busy}>
              Sign in
            </button>
          </div>
        </form>
      )}

      {state === 'waiting' && status?.connectUrl && (
        <div role="status" style={{ ...box, display: 'grid', gap: 8 }}>
          <span>
            Finish signing in with your account in the browser tab that opened, then confirm this
            computer.
          </span>
          <span className="faint">
            Works until{' '}
            {new Date(status.expiresAt ?? 0).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            })}
            . This computer connects automatically as soon as you confirm on {host}.
          </span>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <a
              className="btn btn-primary"
              href={status.connectUrl}
              target="_blank"
              rel="noreferrer"
            >
              Open sign-in page
            </a>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => void act(() => siteLinkApi.cancel())}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {state === 'approved' && (
        <div role="status" style={{ ...box, display: 'grid', gap: 8 }}>
          <span>
            Signed in as <strong>{status?.email ?? host}</strong>. Connecting this computer…
          </span>
          <div>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => void act(() => siteLinkApi.cancel())}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {state === 'linked' && (
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
          <span style={{ flex: '1 1 240px', minWidth: 0, overflowWrap: 'anywhere' }}>
            Signed in as <strong>{status?.email}</strong>
            {status?.name ? (
              <>
                {' '}
                · <strong>{status.name}</strong>
              </>
            ) : null}{' '}
            <span className="faint">
              {status?.lastSeen
                ? `Synced ${formatRelative(status.lastSeen)}.`
                : 'Connecting to your account…'}
            </span>
          </span>
          <a className="btn btn-sm" href={`${status?.site}/app`} target="_blank" rel="noreferrer">
            Your computers
          </a>
          <ConfirmDelete
            label="Sign out"
            text="Sign out"
            icon={null}
            small
            heading="Sign out of your account?"
            message={`This computer leaves your list at ${host} and stops remote access. Nothing else on this computer changes.`}
            confirmLabel="Sign out"
            onConfirm={() => act(() => siteLinkApi.unlink())}
          />
        </div>
      )}
      {state === 'linked' && (
        <SiteOpenPanel host={host} email={status?.email ?? null} onError={onError} />
      )}
    </section>
  );
}
