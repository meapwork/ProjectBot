import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import { type RemoteServer, type RemoteServers, SERVER_NAME_MAX } from '../../../shared/servers';
import { api } from '../api';
import { SERVER_NAME } from '../onServer';
import { serialPoll } from '../lib/serialPoll';
import { isRemoteClient } from '../remote';
import { ConfirmDelete } from './ConfirmDelete';
import { Dropdown } from './Dropdown';
import { MonitorIcon } from './icons';

const STATE = { off: 'Not connected', connecting: 'Connecting…', on: 'Connected' };
/** The backups of the ProjectBot there. */
const backupsOf = (url: string) => {
  const at = new URL(url);
  at.pathname = '/settings';
  at.searchParams.set('tab', 'backups');
  return at.href;
};
const blank = { host: '', name: '', port: '5480' };

/** Settings, Access: a ProjectBot on a server, opened over the owner's own SSH (docs/SERVER.md). */
export function ServersPanel() {
  const [all, setAll] = useState<RemoteServers | null>(null);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState(blank);
  /** Typed, and not one of the names in the SSH settings. */
  const [other, setOther] = useState(false);
  const [error, setError] = useState('');
  const [asked, setAsked] = useState<number | null>(null);
  const [copied, setCopied] = useState<number | null>(null);
  const id = useId();
  // On a server's own page this list would be of the server's servers, which open only there.
  const elsewhere = isRemoteClient() || SERVER_NAME !== null;
  const load = useCallback(async () => {
    try {
      setAll(await api.servers());
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(
    () => (elsewhere ? undefined : serialPoll(load, 5000, { pauseWhenHidden: true })),
    [load, elsewhere],
  );
  if (elsewhere) return null;
  const act = async (run: () => Promise<unknown>) => {
    setError('');
    try {
      await run();
    } catch (e) {
      setError((e as Error).message);
    }
    await load();
  };
  const connect = (server: RemoteServer) => {
    // Opened now: a browser blocks a page that comes seconds after the click.
    const page = window.open('', '_blank');
    if (page) page.opener = null;
    setAll(
      (a) =>
        a && {
          ...a,
          servers: a.servers.map((s) =>
            s.id === server.id ? { ...s, state: 'connecting', problem: null } : s,
          ),
        },
    );
    void act(async () => {
      try {
        const { url } = await api.connectServer(server.id);
        if (page && url) page.location.href = url;
      } catch (e) {
        page?.close();
        throw e;
      }
    });
  };
  const send = async (server: RemoteServer) => {
    setAsked(null);
    setCopied(null);
    const sending = act(async () => {
      await api.sendToServer(server.id);
      setCopied(server.id);
    });
    // Its first "Copying" shows at once.
    void load();
    await sending;
  };
  const known = all?.known ?? [];
  const typed = other || !known.length;
  const start = () => {
    setDraft({ ...blank, host: known[0] ?? '', name: known[0] ?? '' });
    setOther(false);
    setAdding(true);
  };
  const add = (event: FormEvent) => {
    event.preventDefault();
    void act(async () => {
      await api.addServer({
        host: draft.host,
        name: draft.name.trim() || draft.host.slice(0, SERVER_NAME_MAX),
        port: Number(draft.port),
      });
      setAdding(false);
    });
  };
  return (
    <section className="panel servers" aria-label="Your servers">
      <div className="panel-header">
        <h2>
          <MonitorIcon size={16} className="panel-title-icon" />
          <span>Your servers</span>
        </h2>
        <span className="meta">ProjectBot on another computer, over SSH</span>
        {!adding && all && (
          <button type="button" className="btn btn-sm" onClick={start}>
            Add a server
          </button>
        )}
      </div>
      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}
      {all && !all.servers.length && !adding && (
        <p className="muted">
          Bots on a server work while this computer is off. The README says how to install it there.
        </p>
      )}
      <ul>
        {all?.servers.map((s) => (
          <li key={s.id}>
            <span className="server-name">
              <strong>{s.name}</strong>
              {s.host !== s.name && <small className="truncate">{s.host}</small>}
              <small role="status">
                {s.sent !== null
                  ? `Copying, ${Math.round(s.sent * 100)}%`
                  : (s.problem ?? STATE[s.state])}
              </small>
              {copied === s.id && s.url && (
                <small>
                  The copy is there.{' '}
                  <a href={backupsOf(s.url)} target="_blank" rel="noreferrer">
                    Put it back there
                  </a>
                </small>
              )}
            </span>
            {s.url ? (
              <a className="btn btn-sm btn-primary" href={s.url} target="_blank" rel="noreferrer">
                Open
              </a>
            ) : (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={s.state === 'connecting'}
                aria-label={`Connect to ${s.name}`}
                onClick={() => connect(s)}
              >
                Connect
              </button>
            )}
            {s.url && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={s.sent !== null}
                aria-label={`Copy my bots to ${s.name}`}
                onClick={() => setAsked(s.id)}
              >
                Copy my bots there
              </button>
            )}
            <ConfirmDelete
              label="Copy"
              hideTrigger
              open={asked === s.id}
              onDismiss={() => setAsked(null)}
              tone="primary"
              heading={`Copy your bots to ${s.name}?`}
              message="A backup of your bots, chats, boards and settings goes there. Nothing changes there until you put it back, and nothing changes here. Your projects’ folders, sign-ins and saved passwords do not go along."
              confirmLabel="Copy"
              onConfirm={() => void send(s)}
            />
            {s.state !== 'off' && (
              <button
                type="button"
                className="btn btn-sm"
                aria-label={`Disconnect ${s.name}`}
                onClick={() => void act(() => api.disconnectServer(s.id))}
              >
                Disconnect
              </button>
            )}
            {s.state === 'off' && (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                aria-label={`Take ${s.name} off the list`}
                onClick={() => void act(() => api.removeServer(s.id))}
              >
                Remove
              </button>
            )}
          </li>
        ))}
      </ul>
      {adding && (
        <form onSubmit={add}>
          {!!known.length && (
            <div className="field">
              <label>Server</label>
              <Dropdown
                label="Server"
                value={other ? '' : draft.host}
                options={[
                  ...known.map((n) => ({ value: n, label: n })),
                  { value: '', label: 'Another address' },
                ]}
                onChange={(host) => {
                  setOther(!host);
                  setDraft((d) => ({ ...d, host, name: host }));
                }}
              />
            </div>
          )}
          {typed && (
            <div className="field">
              <label htmlFor={`${id}-host`}>Address, as for ssh</label>
              <input
                id={`${id}-host`}
                className="input"
                required
                maxLength={200}
                placeholder="you@203.0.113.7"
                autoCapitalize="none"
                spellCheck={false}
                value={draft.host}
                onChange={(e) => setDraft({ ...draft, host: e.target.value })}
              />
            </div>
          )}
          <div className="field">
            <label htmlFor={`${id}-name`}>Name</label>
            <input
              id={`${id}-name`}
              className="input"
              maxLength={SERVER_NAME_MAX}
              placeholder="My server"
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor={`${id}-port`}>Port of ProjectBot there</label>
            <input
              id={`${id}-port`}
              className="input"
              type="number"
              required
              min={1}
              max={65535}
              value={draft.port}
              onChange={(e) => setDraft({ ...draft, port: e.target.value })}
            />
          </div>
          <div className="actions">
            <button type="button" className="btn" onClick={() => setAdding(false)}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary">
              Add
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
