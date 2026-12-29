import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { AppConnection, ConnectedApp } from '../../../shared/apps';
import type { TeamAgent } from '../../../shared/team';
import { ConfirmDelete } from '../components/ConfirmDelete';
import {
  AntigravityIcon,
  ClaudeIcon,
  CodexIcon,
  GrokIcon,
  LinkIcon,
  OpenCodeIcon,
  PlusIcon,
  TerminalIcon,
} from '../components/icons';
import { ServiceIcon } from '../components/ServiceIcon';
import { serialPoll } from '../lib/serialPoll';
import { CopyField } from './CopyField';
import { teamApi } from './teamApi';
import { whoWords } from './VaultPanel';
import { whenWords } from './words';

function appIcon(name: string) {
  const lower = name.toLowerCase();
  if (lower.includes('claude')) return <ClaudeIcon size={20} />;
  if (lower.includes('codex') || lower.includes('openai') || lower.includes('chatgpt'))
    return <CodexIcon size={20} />;
  if (lower.includes('grok')) return <GrokIcon size={20} />;
  if (lower.includes('antigravity')) return <AntigravityIcon size={20} />;
  if (lower.includes('opencode')) return <OpenCodeIcon size={20} />;
  if (lower.includes('cursor')) return <ServiceIcon name="cursor" size={20} />;
  return <TerminalIcon size={18} />;
}

/** Other programs on this computer that may write to chosen bots. */
export function AppsPanel({ projectId, agents }: { projectId: number; agents: TeamAgent[] }) {
  const [apps, setApps] = useState<ConnectedApp[] | null>(null);
  const [editing, setEditing] = useState<ConnectedApp | 'new' | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      setApps(await teamApi.apps(projectId));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, [projectId]);
  useEffect(() => serialPoll(load, 10_000, { pauseWhenHidden: true }), [load]);
  return (
    <section className="panel" aria-label="Other apps">
      <div className="panel-header">
        <LinkIcon size={16} className="team-head-icon" />
        <h1>Other apps</h1>
        <button type="button" className="btn btn-sm btn-primary" onClick={() => setEditing('new')}>
          <PlusIcon size={14} /> Add an app
        </button>
      </div>
      <p className="muted">
        Let another AI app on this computer, such as Claude Desktop or Cursor, write to your bots
        and read their answers. It sees nothing else of the project.
      </p>
      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}
      {apps?.length === 0 && (
        <div className="team-empty-card">
          <LinkIcon size={24} />
          <p>No other app can write to your bots.</p>
          <span className="muted">
            Add Claude Desktop, Cursor, or another local app to give it access to chosen bots.
          </span>
        </div>
      )}
      <ul className="routines sign-ins">
        {apps?.map((a) => (
          <li key={a.id}>
            <span className="tool-icon" aria-hidden="true">
              {appIcon(a.name)}
            </span>
            <div className="routine-words">
              <strong>{a.name}</strong>
              <span>
                {a.bots.length ? `Writes to ${whoWords(a.bots, agents)}` : 'Its bots were deleted'}{' '}
                · {a.usedAt ? `last used ${whenWords(a.usedAt)}` : 'not used yet'}
              </span>
            </div>
            <button
              type="button"
              className="btn btn-sm"
              aria-label={`Edit ${a.name}`}
              onClick={() => setEditing(a)}
            >
              Edit
            </button>
            <ConfirmDelete
              label={`Remove ${a.name}`}
              heading={`Remove ${a.name}?`}
              message="Its key stops working at once. What a bot is already working on goes on."
              confirmLabel="Remove"
              onConfirm={async () => {
                await teamApi.deleteApp(a.id);
                await load();
              }}
            />
          </li>
        ))}
      </ul>
      {editing && (
        <AppDialog
          projectId={projectId}
          agents={agents}
          app={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={load}
        />
      )}
    </section>
  );
}

function AppDialog({
  projectId,
  agents,
  app,
  onClose,
  onSaved,
}: {
  projectId: number;
  agents: TeamAgent[];
  app: ConnectedApp | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [name, setName] = useState(app?.name ?? '');
  const [bots, setBots] = useState<number[]>(app?.bots ?? []);
  const [connection, setConnection] = useState<AppConnection | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  const act = async (what: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await what();
      await onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const save = (event: FormEvent) => {
    event.preventDefault();
    void act(async () => {
      if (!app) return setConnection((await teamApi.addApp(projectId, { name, bots })).connection);
      await teamApi.saveApp(app.id, { name, bots });
      dialog.current?.close();
    });
  };
  const close = () => dialog.current?.close();
  return (
    <dialog
      ref={dialog}
      className="confirm-dialog team-dialog"
      aria-labelledby={`${id}-heading`}
      onClose={onClose}
    >
      {connection ? (
        <>
          <div className="dialog-body">
            <h2 id={`${id}-heading`}>Connect {name}</h2>
            <p>
              Paste this into the MCP settings of {name}. <strong>Copy it now:</strong> the key in
              it is not shown again.
            </p>
            <CopyField label="Settings" value={connection.config} lines={9} />
            <details className="vault-codes">
              <summary>It asks for an address and a key instead</summary>
              <CopyField label="Address" value={connection.address} />
              <CopyField label="Key" value={connection.key} />
              <p className="muted">
                The key goes in a header: <code>Authorization: Bearer …</code>. The address changes
                when ProjectBot starts on another port. The settings above follow it.
              </p>
            </details>
          </div>
          <div className="dialog-footer">
            <button type="button" className="btn btn-primary" onClick={close}>
              Done
            </button>
          </div>
        </>
      ) : (
        <form onSubmit={save} autoComplete="off">
          <div className="dialog-body">
            <h2 id={`${id}-heading`}>{app ? `Edit ${app.name}` : 'Add an app'}</h2>
            <div className="field">
              <label htmlFor={`${id}-name`}>Its name</label>
              <input
                id={`${id}-name`}
                className="input"
                required
                maxLength={40}
                placeholder="Claude Desktop"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <small className="muted">Bots see it with every message.</small>
            </div>
            <div className="field">
              <label id={`${id}-bots`}>Bots it may write to</label>
              <div className="bot-rules-who" role="group" aria-labelledby={`${id}-bots`}>
                {agents.map((a) => (
                  <label key={a.id}>
                    <input
                      type="checkbox"
                      checked={bots.includes(a.id)}
                      onChange={(e) =>
                        setBots(e.target.checked ? [...bots, a.id] : bots.filter((b) => b !== a.id))
                      }
                    />
                    {a.name}
                  </label>
                ))}
              </div>
            </div>
            <p className="team-notice is-inline">
              A bot does for the app whatever the bot itself may do. If that app also reads websites
              or emails, choose bots that may only read.
            </p>
            {app && (
              <p>
                Lost the key?{' '}
                <button
                  type="button"
                  className="link-button"
                  disabled={busy}
                  onClick={() =>
                    void act(async () =>
                      setConnection((await teamApi.newAppKey(app.id)).connection),
                    )
                  }
                >
                  Make a new one
                </button>
                . The old one stops working at once.
              </p>
            )}
            {error && (
              <div className="error-banner" role="alert">
                {error}
              </div>
            )}
          </div>
          <div className="dialog-footer">
            <button type="button" className="btn" onClick={close}>
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={busy || !name.trim() || !bots.length}
            >
              {app ? 'Save' : 'Add'}
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}
