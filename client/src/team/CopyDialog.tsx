import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useProjectNames } from './useProjectNames';

/** To which other projects something goes as well. The copies are separate from then on. */
export function CopyDialog({
  name,
  projectId,
  note,
  copy,
  onClose,
}: {
  name: string;
  /** Where it is now. */
  projectId: number;
  note: string;
  /** What came of it, in sentences. */
  copy: (projects: number[]) => Promise<(string | 0 | false)[]>;
  onClose: () => void;
}) {
  const projects = useProjectNames(true)?.filter((p) => p.id !== projectId);
  const [picked, setPicked] = useState<number[]>([]);
  const [done, setDone] = useState<(string | 0 | false)[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      setDone(await copy(picked));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="confirm-dialog team-dialog"
      aria-labelledby={`${id}-heading`}
      onClose={onClose}
    >
      <form onSubmit={submit}>
        <div className="dialog-body">
          <h2 id={`${id}-heading`}>Copy {name}</h2>
          {done ? (
            <div role="status">
              {done.filter(Boolean).map((line) => (
                <p key={String(line)}>{line}</p>
              ))}
            </div>
          ) : (
            <>
              <p className="muted">{note}</p>
              {projects?.length === 0 && <p>There is no other project yet.</p>}
              <div className="skill-projects" role="group" aria-label="Projects">
                {projects?.map((p) => (
                  <label key={p.id}>
                    <input
                      type="checkbox"
                      checked={picked.includes(p.id)}
                      onChange={(e) =>
                        setPicked((was) =>
                          e.target.checked ? [...was, p.id] : was.filter((x) => x !== p.id),
                        )
                      }
                    />
                    <span>{p.name}</span>
                  </label>
                ))}
              </div>
            </>
          )}
          {error && (
            <div className="error-banner" role="alert">
              {error}
            </div>
          )}
        </div>
        <div className="dialog-footer">
          <span />
          <div className="actions">
            <button type="button" className="btn" onClick={() => dialog.current?.close()}>
              {done ? 'Close' : 'Cancel'}
            </button>
            {!done && (
              <button
                type="submit"
                className="btn btn-primary"
                disabled={busy || picked.length === 0}
              >
                Copy
              </button>
            )}
          </div>
        </div>
      </form>
    </dialog>
  );
}
