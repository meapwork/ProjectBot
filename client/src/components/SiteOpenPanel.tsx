import { useCallback, useEffect, useState } from 'react';
import type { SiteOpenStatus } from '../../../shared/siteLink';
import { formatRelative } from '../format';
import { serialPoll } from '../lib/serialPoll';
import { ConfirmDelete } from './ConfirmDelete';
import { siteOpenApi } from './siteLinkApi';

/**
 * Settings, Access, Your account, for a linked computer (docs/WEB-APP.md): whether it can be opened from the
 * owner's account on the site. Off until turned on here. Answered on this computer only.
 */
export function SiteOpenPanel({
  host,
  email,
  onError,
}: {
  host: string;
  /** The account's address. Whoever reads its mail can open this computer, and the owner is told so. */
  email: string | null;
  onError: (message: string) => void;
}) {
  const [status, setStatus] = useState<SiteOpenStatus | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setStatus(await siteOpenApi.status());
    } catch (e) {
      onError((e as Error).message);
    }
  }, [onError]);
  useEffect(() => serialPoll(load, 15_000, { pauseWhenHidden: true }), [load]);

  async function act(run: () => Promise<SiteOpenStatus>) {
    setBusy(true);
    try {
      setStatus(await run());
      // The connection to the site is made a moment after it is turned on.
      window.setTimeout(() => void load(), 1500);
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (!status) return null;
  return (
    <div style={{ display: 'grid', gap: 10, marginTop: 14 }}>
      <div className="panel-header" style={{ margin: 0 }}>
        <h3 style={{ margin: 0, fontSize: 14 }}>Open this computer from the site</h3>
        <span className="meta">
          {status.state === 'on'
            ? status.connected
              ? 'on, connected'
              : 'on, not connected'
            : 'off'}
        </span>
      </div>
      {status.problem && (
        <div className="error-banner" role="alert">
          {status.problem}
        </div>
      )}

      {status.state === 'off' && (
        <>
          <p className="muted" style={{ margin: 0 }}>
            A browser that is signed in to your account at {host} then shows ProjectBot as it is
            here: your folders, your bots and their terminals. The site passes the connection on and
            does not read it.
          </p>
          <p className="muted" style={{ margin: 0 }}>
            Signing in is all it takes. So whoever gets into {email ?? 'your mail'} can use this
            computer as you do. Protect that mailbox with a second step of its own.
          </p>
          <div>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => void act(() => siteOpenApi.turnOn())}
            >
              Let me open it from the site
            </button>
          </div>
        </>
      )}

      {status.state === 'on' && (
        <>
          <p className="muted" style={{ margin: 0 }}>
            In your account at {host}, this computer has an Open button.{' '}
            {status.connected
              ? 'A browser that opens it for the first time shows in your inbox here.'
              : 'It cannot be reached right now: the connection to the site is being made again.'}
          </p>
          {status.fingerprint && (
            <p style={{ margin: 0 }}>
              Letters of this computer&apos;s key: <code>{status.fingerprint}</code>
              <span className="faint">
                {' '}
                A browser remembers them, and does not connect if they change.
              </span>
            </p>
          )}
          {status.devices.length > 0 && (
            <ul
              aria-label="Browsers that opened this computer"
              style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 6 }}
            >
              {status.devices.map((device) => (
                <li
                  key={device.id}
                  style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}
                >
                  <span style={{ flex: '1 1 200px', minWidth: 0, overflowWrap: 'anywhere' }}>
                    <strong>{device.label}</strong>{' '}
                    {device.isNew && <span className="badge">new</span>}{' '}
                    <span className="faint">
                      first here {formatRelative(device.createdAt)}, last here{' '}
                      {formatRelative(device.seenAt)}
                    </span>
                  </span>
                  {device.isNew && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={busy}
                      onClick={() => void act(() => siteOpenApi.known(device.id))}
                    >
                      That was me
                    </button>
                  )}
                  <ConfirmDelete
                    label={`Sign out ${device.label}`}
                    text="Sign out"
                    icon={null}
                    small
                    heading={`Sign out ${device.label}?`}
                    message={`What it has open here ends, and so does its sign-in at ${host}. To come back it has to sign in again.`}
                    confirmLabel="Sign out"
                    onConfirm={() => act(() => siteOpenApi.signOut(device.id))}
                  />
                </li>
              ))}
            </ul>
          )}
          <div>
            <ConfirmDelete
              label="Turn off"
              text="Turn off"
              heading="Turn off opening from the site?"
              message="Every browser that has this computer open is sent away. This computer stays in your list."
              confirmLabel="Turn off"
              onConfirm={() => act(() => siteOpenApi.off())}
            />
          </div>
        </>
      )}
    </div>
  );
}
