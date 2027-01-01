import { useCallback, useEffect, useState } from 'react';
import type { SiteOpenStatus } from '../../../shared/siteLink';
import { formatRelative } from '../format';
import { serialPoll } from '../lib/serialPoll';
import { ConfirmDelete } from './ConfirmDelete';
import { siteOpenApi } from './siteLinkApi';

/**
 * Settings, Access, Your account, for a signed-in computer (docs/WEB-APP.md): whether it can be opened from the
 * owner's account on the site, and which browsers have opened it. Answered on this computer only.
 */
export function SiteOpenPanel({
  host,
  email,
  onError,
}: {
  host: string;
  /** The account's address. Whoever signs in to it can open this computer while this switch is on. */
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
      // The connection to the site comes up a moment after turning it on.
      window.setTimeout(() => void load(), 1500);
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (!status) return null;

  const isOn = status.state === 'on';
  const summary = isOn
    ? status.connected
      ? `Connected. Open this computer from any browser signed in to ${email ?? host}.`
      : `Reconnecting to ${host}…`
    : `Off. Turn on to open this computer from any browser signed in to ${email ?? host}.`;

  return (
    <div style={{ display: 'grid', gap: 10, marginTop: 14 }}>
      {status.problem && (
        <div className="error-banner" role="alert">
          {status.problem}
        </div>
      )}

      <div className="settings-card">
        <label className="settings-row">
          <span className="settings-row-words">
            <b>Open from {host}</b>
            <span className="muted">{summary}</span>
          </span>
          <input
            type="checkbox"
            role="switch"
            aria-label={`Open from ${host}`}
            checked={isOn}
            disabled={busy}
            onChange={(e) =>
              void act(() => (e.target.checked ? siteOpenApi.turnOn() : siteOpenApi.off()))
            }
          />
        </label>
      </div>

      {isOn && status.devices.length > 0 && (
        <div style={{ display: 'grid', gap: 6 }}>
          <span className="faint" style={{ fontSize: 12 }}>
            Signed-in browsers
          </span>
          <ul
            aria-label="Browsers that opened this computer"
            style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 6 }}
          >
            {status.devices.map((device) => (
              <li
                key={device.id}
                style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}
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
        </div>
      )}

      {isOn && status.fingerprint && (
        <details className="faint" style={{ fontSize: 12.5 }}>
          <summary style={{ cursor: 'pointer' }}>Connection key</summary>
          <p style={{ margin: '6px 0 0' }}>
            <code>{status.fingerprint}</code> A browser remembers these letters and refuses a
            changed key.
          </p>
        </details>
      )}
    </div>
  );
}
