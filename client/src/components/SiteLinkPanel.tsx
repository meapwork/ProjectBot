import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import { SITE_LINK_NAME_MAX, type SiteLinkStatus } from '../../../shared/siteLink';
import { formatRelative } from '../format';
import { serialPoll } from '../lib/serialPoll';
import { askSitePage, isRemoteClient, isSiteClient } from '../remote';
import { ConfirmDelete } from './ConfirmDelete';
import { KeyIcon } from './icons';
import { siteLinkApi, siteOpenApi } from './siteLinkApi';
import { SiteOpenPanel } from './SiteOpenPanel';

const box = {
  padding: 12,
  borderRadius: 'var(--radius)',
  border: '1px solid var(--border)',
  background: 'var(--surface-2)',
} as const;

/**
 * Settings, Access, Your account (docs/WEB-APP.md): this computer in the owner's list at projectbot.me. Linking
 * starts here and ends here, with a yes to the address that typed the code. Answered on this computer only.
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
          You opened this computer from your account at projectbot.me. Linking it, and who may open
          it, are managed in Settings on the computer running ProjectBot.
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
          Linking this computer to an account at projectbot.me is done in Settings on the computer
          running ProjectBot.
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
  // Whether the yes that links this computer also lets it be opened from the site.
  const [opens, setOpens] = useState(true);
  const id = useId();
  const state = status?.state;

  const load = useCallback(async () => {
    try {
      setStatus(await siteLinkApi.status());
    } catch (e) {
      onError((e as Error).message);
    }
  }, [onError]);
  // While a code is out, the site's answer shows within seconds.
  const quick = state === 'waiting' || state === 'approved';
  useEffect(
    () => serialPoll(load, quick ? 2000 : 30_000, { pauseWhenHidden: true }),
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
    // The tab is opened in the press itself, or the browser would hold it back. It gets its address once the
    // site has given a code, which travels after the #, where no server sees it.
    const tab = window.open('', '_blank');
    void act(async () => {
      try {
        const next = await siteLinkApi.begin(name.trim());
        if (tab && next.page && next.code) tab.location.replace(`${next.page}#${next.code}`);
        else tab?.close();
        return next;
      } catch (e) {
        tab?.close();
        throw e;
      }
    });
  }
  /** The last yes. With the box ticked it also lets this computer be opened, which is one step fewer. */
  async function link(): Promise<SiteLinkStatus> {
    const next = await siteLinkApi.confirm();
    if (opens && next.state === 'linked')
      await siteOpenApi.turnOn().catch((e: Error) => onError(e.message));
    return next;
  }

  const host = status ? new URL(status.site).host : 'projectbot.me';
  return (
    <section className="panel" aria-label="Your account">
      <div className="panel-header">
        <h2>
          <KeyIcon size={16} className="panel-title-icon" />
          <span>Your account</span>
        </h2>
        <span className={`panel-status-pill${state === 'linked' ? ' is-on' : ''}`}>
          {!status ? 'loading…' : state === 'linked' ? 'linked' : 'not linked'}
        </span>
      </div>
      <p className="muted" style={{ margin: '0 0 12px' }}>
        Sign in at {host} with Google or a code by email, and this computer stands in a list with
        your others, where you can open it from any browser. This computer only connects out to the
        site. Nothing here is opened to the internet.
      </p>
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

      {state === 'waiting' && status?.code && status.page && (
        <div role="status" style={{ ...box, display: 'grid', gap: 8 }}>
          <span>
            Sign in in the tab that opened, and say yes there. No tab? Open{' '}
            <a href={`${status.page}#${status.code}`} target="_blank" rel="noreferrer">
              {host}/link
            </a>{' '}
            and type this code:
          </span>
          <strong style={{ fontSize: 24, letterSpacing: 3 }}>{status.code}</strong>
          <span className="faint">
            It works until{' '}
            {new Date(status.expiresAt ?? 0).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            })}
            . This computer asks you once more before it joins the account.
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

      {state === 'approved' && (
        <div
          role="alertdialog"
          aria-label="Link this computer?"
          style={{ ...box, display: 'grid', gap: 8 }}
        >
          <span>
            <strong>{status?.email}</strong> signed in. Link this computer to that account?
          </span>
          <span className="faint">
            Say yes only if this is your own address. Whoever signs in with it sees this computer in
            their list.
          </span>
          <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
            <input
              type="checkbox"
              checked={opens}
              onChange={(e) => setOpens(e.target.checked)}
              style={{ marginTop: 4 }}
            />
            <span>
              Let me open this computer from the site.{' '}
              <span className="faint">
                Then signing in to that account is all it takes to use this computer as you do here.
                Protect that mailbox with a second step of its own.
              </span>
            </span>
          </label>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => void act(link)}
            >
              Yes, link it
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => void act(() => siteLinkApi.cancel())}
            >
              No
            </button>
          </div>
        </div>
      )}

      {state === 'linked' && (
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
          <span style={{ flex: '1 1 240px', minWidth: 0, overflowWrap: 'anywhere' }}>
            Linked to <strong>{status?.email}</strong>
            {status?.name ? (
              <>
                {' '}
                as <strong>{status.name}</strong>
              </>
            ) : null}
            .{' '}
            <span className="faint">
              {status?.lastSeen
                ? `The site heard from it ${formatRelative(status.lastSeen)}.`
                : 'The site has not heard from it since ProjectBot started.'}
            </span>
          </span>
          <a className="btn" href={`${status?.site}/app`} target="_blank" rel="noreferrer">
            Open your account
          </a>
          <ConfirmDelete
            label="Unlink"
            heading="Unlink this computer?"
            message={`It leaves your list at ${host}. Nothing else on this computer changes.`}
            confirmLabel="Unlink"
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
