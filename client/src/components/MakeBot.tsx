import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import type { AgentSession } from '../../../shared/types';
import { teamApi } from '../team/teamApi';

/** Goes on with a terminal's conversation as a bot in the chat. */
export function MakeBot({ session, onClose }: { session: AgentSession; onClose: () => void }) {
  // "/" separates a bot and its thread where one bot writes to another.
  const [name, setName] = useState(session.name.replaceAll('/', ' ').trim().slice(0, 60));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const bot = await teamApi.botFromSession(session.projectId, session.id, name);
      dialog.current?.close();
      void navigate(`/projects/${session.projectId}?tab=team&chat=${bot.threads[0]!.id}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="confirm-dialog"
      aria-labelledby={`${id}-heading`}
      onClose={onClose}
    >
      <form onSubmit={save}>
        <div className="dialog-body">
          <h2 id={`${id}-heading`}>Make it a bot</h2>
          <p>
            You go on in the chat, on the same login. The bot remembers this conversation, but the
            chat starts empty: to read what was said before, open a terminal from the bot’s menu.
          </p>
          <div className="field">
            <label htmlFor={`${id}-name`}>Name</label>
            <input
              id={`${id}-name`}
              className="input"
              required
              maxLength={60}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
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
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Starting…' : 'Make the bot'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
