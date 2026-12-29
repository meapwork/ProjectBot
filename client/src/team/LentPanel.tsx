import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import type { LendableSite, LendRequest, LentSignIn, LentText } from '../../../shared/lending';
import type { BrowserProfile } from '../../../shared/team';
import { ConfirmDelete } from '../components/ConfirmDelete';
import { Dropdown } from '../components/Dropdown';
import { GlobeIcon, MonitorIcon } from '../components/icons';
import { CopyField } from './CopyField';
import { teamApi } from './teamApi';

const day = (iso: string) =>
  new Date(iso).toLocaleDateString('en', { day: 'numeric', month: 'long' });

/** Sign-ins made in the bots' browser of one computer and used in that of another. */
export function LentPanel({ projectId }: { projectId: number }) {
  const [lent, setLent] = useState<LentSignIn[] | null>(null);
  const [open, setOpen] = useState<'bring' | 'send' | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(
    () => teamApi.lent(projectId).then(setLent, (e: Error) => setError(e.message)),
    [projectId],
  );
  useEffect(() => void load(), [load]);
  const close = () => {
    setOpen(null);
    void load();
  };
  return (
    <section className="panel" aria-label="Another computer">
      <div className="panel-header">
        <MonitorIcon size={16} className="team-head-icon" />
        <h2>Another computer</h2>
        <span className="actions">
          <button type="button" className="btn btn-sm" onClick={() => setOpen('send')}>
            Send one
          </button>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => setOpen('bring')}>
            Bring one here
          </button>
        </span>
      </div>
      <p className="muted">
        Sign in once at home and let the bots of a ProjectBot on a server use it, one website at a
        time. You choose the browser it goes to. A website that blocks the server’s own address will
        still block it.
      </p>
      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}
      <ul className="routines sign-ins">
        {lent?.map((l) => (
          <li key={l.id}>
            <div className="routine-words">
              <strong>{l.site}</strong>
              <span>
                {l.direction === 'received' ? 'From' : 'Sent to'} {l.other} on {day(l.at)}, until{' '}
                {day(l.until)}
                {l.profile && ` · ${l.profile}`}
              </span>
              {l.direction === 'sent' && (
                <span>To end it early, take it out there or sign out on the website.</span>
              )}
            </div>
            <ConfirmDelete
              label={`Remove ${l.site}`}
              heading={
                l.direction === 'received' ? `Sign the bots out of ${l.site}?` : 'Forget this line?'
              }
              message={
                l.direction === 'received'
                  ? `Its cookies and storage are removed from ${l.profile ? `the browser profile “${l.profile}”` : 'the bots’ browser'} here. Other websites stay signed in.`
                  : 'The other computer keeps the sign-in. Only this line goes.'
              }
              confirmLabel={l.direction === 'received' ? 'Sign out' : 'Forget'}
              onConfirm={async () => {
                await teamApi.removeLent(l.id);
                await load();
              }}
            />
          </li>
        ))}
      </ul>
      {open === 'bring' && <BringDialog projectId={projectId} onClose={close} />}
      {open === 'send' && <SendDialog projectId={projectId} onClose={close} />}
    </section>
  );
}

function Dialog({
  heading,
  error,
  action,
  onSubmit,
  onClose,
  children,
}: {
  heading: string;
  error: string;
  /** Null: there is nothing left to do but close it. */
  action: { label: string; disabled: boolean } | null;
  onSubmit: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="confirm-dialog team-dialog"
      aria-labelledby={id}
      onClose={onClose}
    >
      <form
        autoComplete="off"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (action) onSubmit();
          else dialog.current?.close();
        }}
      >
        <div className="dialog-body">
          <h2 id={id}>{heading}</h2>
          {children}
          {error && (
            <div className="error-banner" role="alert">
              {error}
            </div>
          )}
        </div>
        <div className="dialog-footer">
          {action && (
            <button type="button" className="btn" onClick={() => dialog.current?.close()}>
              Cancel
            </button>
          )}
          <button type="submit" className="btn btn-primary" disabled={action?.disabled}>
            {action?.label ?? 'Done'}
          </button>
        </div>
      </form>
    </dialog>
  );
}

function PasteField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <textarea
        id={id}
        className="input lent-paste"
        rows={3}
        required
        spellCheck={false}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

function BringDialog({ projectId, onClose }: { projectId: number; onClose: () => void }) {
  const [request, setRequest] = useState<LendRequest | null>(null);
  const [text, setText] = useState('');
  const [replaces, setReplaces] = useState('');
  const [done, setDone] = useState<{ received: LentSignIn; leftOut: boolean } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const asked = useRef(false);
  const browsers = useBrowsers(projectId).filter((b) => b.usedBy.length);
  const [picked, setPicked] = useState<string | null>(null);
  const target = browsers.find((b) => keyOf(b.id) === picked) ?? browsers[0];
  const ask = useCallback(
    () =>
      teamApi.askForSignIn(projectId).then(
        (r) => {
          setRequest(r);
          setText('');
          setError('');
        },
        (e: Error) => setError(e.message),
      ),
    [projectId],
  );
  useEffect(() => {
    // A second code would make the first one worthless.
    if (asked.current) return;
    asked.current = true;
    void ask();
  }, [ask]);
  const bring = async () => {
    setBusy(true);
    setError('');
    try {
      const answer = await teamApi.receiveSignIn(projectId, {
        text,
        replace: !!replaces,
        profile: target?.id ?? null,
      });
      if ('replaces' in answer) setReplaces(answer.replaces);
      else setDone(answer);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (done)
    return (
      <Dialog
        heading={`${done.received.site} is here`}
        error=""
        action={null}
        onSubmit={() => undefined}
        onClose={onClose}
      >
        <p>
          {target?.usedBy.length
            ? `Signed in there: ${target.usedBy.join(', ')}`
            : 'The bots are signed in there'}
          , until {day(done.received.until)}. Some websites notice the new address and ask to sign
          in again.
        </p>
        {done.leftOut && (
          <p className="team-notice is-inline">A part of it could not be taken over.</p>
        )}
      </Dialog>
    );
  return (
    <Dialog
      heading="Bring a sign-in here"
      error={error}
      action={{
        label: busy ? 'Bringing it here' : replaces ? 'Replace it' : 'Bring it here',
        disabled: busy || !text.trim(),
      }}
      onSubmit={() => void bring()}
      onClose={onClose}
    >
      {request && (
        <>
          <CopyField label="1. Copy this code" value={request.code} />
          <p>
            2. In ProjectBot on the other computer, open the vault, choose <b>Send one</b> under
            Another computer, and paste it. Both show{' '}
            <strong className="lent-check">{request.check}</strong>.
          </p>
          <PasteField
            label="3. Paste what it gives you"
            value={text}
            onChange={(value) => {
              setText(value);
              setReplaces('');
            }}
          />
          {browsers.length > 1 && (
            <div className="field">
              <label>For the browser</label>
              <Dropdown
                label="For the browser"
                value={keyOf(target!.id)}
                options={browsers.map((b) => ({
                  value: keyOf(b.id),
                  label: b.name || SHARED,
                  sub: `Used by ${b.usedBy.join(', ')}`,
                }))}
                onChange={(value) => {
                  setPicked(value);
                  setReplaces('');
                }}
              />
            </div>
          )}
          <p className="muted">
            The code works once, for 10 minutes.{' '}
            <button type="button" className="link-button" onClick={() => void ask()}>
              Show a new one
            </button>
          </p>
        </>
      )}
      {replaces && (
        <p className="team-notice is-inline" role="status">
          The bots’ browser already has something from {replaces}. Bringing this one here replaces
          it.
        </p>
      )}
    </Dialog>
  );
}

const SHARED = 'Together with the bots of this project';
const keyOf = (id: number | null) => String(id ?? 'project');
const siteKey = (s: LendableSite) => `${keyOf(s.profile)} ${s.site}`;
function useBrowsers(projectId: number): BrowserProfile[] {
  const [browsers, setBrowsers] = useState<BrowserProfile[]>([]);
  useEffect(() => {
    teamApi.browsers(projectId).then(setBrowsers, () => undefined);
  }, [projectId]);
  return browsers;
}

const DAYS = [
  { value: '1', label: 'One day' },
  { value: '7', label: 'One week' },
  { value: '30', label: 'One month' },
];

function SendDialog({ projectId, onClose }: { projectId: number; onClose: () => void }) {
  const [sites, setSites] = useState<LendableSite[] | null>(null);
  const [site, setSite] = useState('');
  const [days, setDays] = useState('7');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState<LentText | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    teamApi.lendable(projectId).then(
      (found) => {
        setSites(found);
        setSite(found[0] ? siteKey(found[0]) : '');
      },
      (e: Error) => setError(e.message),
    );
  }, [projectId]);
  const browsers = useBrowsers(projectId);
  const chosen = sites?.find((s) => siteKey(s) === site);
  const covers = chosen?.covers ?? [];
  const send = async () => {
    setBusy(true);
    setError('');
    try {
      const { site: address, profile } = chosen!;
      setSent(
        await teamApi.sendSignIn(projectId, { code, site: address, days: Number(days), profile }),
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (sent)
    return (
      <Dialog
        heading={`Take ${chosen?.site} along`}
        error=""
        action={null}
        onSubmit={() => undefined}
        onClose={onClose}
      >
        <p>
          For {sent.other}. It must show <strong className="lent-check">{sent.check}</strong>. If it
          does not, do not use this.
        </p>
        <CopyField label="Paste this there" value={sent.text} lines={4} />
        <p className="muted">Only that ProjectBot can open it.</p>
        {sent.leftOut && (
          <p className="team-notice is-inline">
            The website keeps more than fits. The largest parts were left out.
          </p>
        )}
      </Dialog>
    );
  return (
    <Dialog
      heading="Send a sign-in"
      error={error}
      action={
        sites && !sites.length
          ? null
          : { label: busy ? 'Sealing it' : 'Seal it', disabled: busy || !chosen || !code.trim() }
      }
      onSubmit={() => void send()}
      onClose={onClose}
    >
      {sites?.length === 0 && (
        <p>
          No website is open. Open a bot’s browser, take over, sign in to the website, and come back
          while it is open. A bot with a browser of its own does not count, and your own Chrome is
          never read.
        </p>
      )}
      {!!sites?.length && (
        <>
          <div className="field">
            <label>Website open in a bot’s browser</label>
            <Dropdown
              label="Website open in a bot’s browser"
              value={site}
              options={sites.map((s) => ({
                value: siteKey(s),
                label: s.site,
                sub: browsers.find((b) => b.id !== null && b.id === s.profile)?.name,
              }))}
              onChange={setSite}
            />
            {covers.length > 0 && (
              <small className="muted">
                Its cookies also count for the other addresses of{' '}
                {new Intl.ListFormat('en').format(covers)}.
              </small>
            )}
          </div>
          <div className="field">
            <label>For how long</label>
            <Dropdown label="For how long" value={days} options={DAYS} onChange={setDays} />
          </div>
          <PasteField label="Code from the other computer" value={code} onChange={setCode} />
          <p className="team-notice is-inline">
            Whoever made that code gets into this account. Paste only one that you just made
            yourself. The bots of that project can use the sign-in.
          </p>
        </>
      )}
    </Dialog>
  );
}

/** Browsers that chosen bots share. They are made where a bot gets one, and removed here. */
export function BrowsersPanel({ projectId }: { projectId: number }) {
  const [browsers, setBrowsers] = useState<BrowserProfile[]>([]);
  const load = useCallback(
    () => teamApi.browsers(projectId).then(setBrowsers, () => undefined),
    [projectId],
  );
  useEffect(() => void load(), [load]);
  const named = browsers.filter((b) => b.id !== null);
  if (!named.length) return null;
  return (
    <section className="panel" aria-label="Browser profiles">
      <div className="panel-header">
        <GlobeIcon size={16} className="team-head-icon" />
        <h2>Browser profiles</h2>
      </div>
      <p className="muted">
        Browsers with their own sign-ins, for the bots you chose. Pick one for a bot under “What it
        may do”.
      </p>
      <ul className="routines sign-ins">
        {named.map((b) => (
          <li key={b.id}>
            <div className="routine-words">
              <strong>{b.name}</strong>
              <span>
                {b.usedBy.length ? `Used by ${b.usedBy.join(', ')}` : 'No bot browses in it'}
              </span>
            </div>
            <ConfirmDelete
              label={`Remove ${b.name}`}
              heading={`Remove “${b.name}”?`}
              message="Every sign-in in this browser is deleted. This cannot be undone. A profile that a bot still has cannot be removed."
              confirmLabel="Remove"
              onConfirm={async () => {
                await teamApi.removeBrowserProfile(projectId, b.id!);
                await load();
              }}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}
