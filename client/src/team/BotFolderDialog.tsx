import { compareNames } from '../../../shared/names';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { TeamAgent } from '../../../shared/team';
import { Dropdown } from '../components/Dropdown';
import { teamApi } from './teamApi';

// A folder may have any name, so its value starts with a mark of its own.
const NONE = '';
const NEW = 'new';
const keyOf = (folder: string | null | undefined) => (folder ? `in:${folder}` : NONE);

export function BotFolderDialog({
  agent,
  agents,
  onChanged,
  onClose,
}: {
  agent: TeamAgent;
  agents: TeamAgent[];
  onChanged: () => Promise<void>;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  const folders = [...new Set(agents.flatMap((a) => (a.folder ? [a.folder] : [])))].sort((a, b) =>
    compareNames(a, b),
  );
  const now = keyOf(agent.folder);
  // Without a folder to choose, the name is the only thing to ask for.
  const [choice, setChoice] = useState(folders.length ? now : NEW);
  const [name, setName] = useState('');
  const typed = name.trim();
  // "reviews" is the folder Reviews, not a second one.
  const known = folders.find((f) => f.toLocaleLowerCase() === typed.toLocaleLowerCase());
  const target = choice === NEW ? (known ?? typed) : choice.slice('in:'.length);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      await teamApi.setFolder(agent.id, target);
      await onChanged();
      dialog.current?.close();
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  }
  return (
    <dialog ref={dialog} className="confirm-dialog" aria-labelledby={id} onClose={onClose}>
      <form onSubmit={save}>
        <div className="dialog-body">
          <h2 id={id}>Move {agent.name} to a folder</h2>
          {folders.length > 0 && (
            <div className="field">
              <label htmlFor={id + '-folder'}>Folder</label>
              <Dropdown
                id={id + '-folder'}
                label="Folder"
                value={choice}
                options={[
                  { value: NONE, label: 'No folder' },
                  ...folders.map((f) => ({ value: keyOf(f), label: f })),
                  { value: NEW, label: 'New folder' },
                ]}
                onChange={setChoice}
              />
            </div>
          )}
          {choice === NEW && (
            <div className="field">
              <label htmlFor={id + '-name'}>Name of the new folder</label>
              <input
                className="input"
                id={id + '-name'}
                value={name}
                maxLength={60}
                autoFocus
                onChange={(e) => setName(e.target.value)}
              />
            </div>
          )}
          {agent.place === 'pinned' && (
            <p className="muted">Unpin {agent.name} to see it in the folder.</p>
          )}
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
            type="submit"
            className="btn btn-primary"
            disabled={saving || (choice === NEW && !typed) || keyOf(target) === now}
          >
            Save
          </button>
        </div>
      </form>
    </dialog>
  );
}
