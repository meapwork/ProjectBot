import { useContext, useState } from 'react';
import { Link } from 'react-router';
import type { FileChange, FilePatch, TurnWork } from '../../../shared/team';
import { ChevronRightIcon } from '../components/icons';
import { ProjectOfChat } from '../components/namedFiles';
import { Lines, Patch } from './Patch';
import { teamApi } from './teamApi';

const WHY = {
  secret: 'Not shown: a file like this can hold a password or a key.',
  large: 'Too long to show here.',
  unknown: 'Its tool did not say what was changed in it.',
};
const KIND = { add: 'New', change: 'Changed', delete: 'Deleted' };
const outside = (path: string) => /^([a-z]:)?\//i.test(path);

/** Which files a bot changed for an answer, and what in them. */
export function Changes({ work }: { work: TurnWork | undefined }) {
  const project = useContext(ProjectOfChat);
  const [patches, setPatches] = useState<FilePatch[] | null>(null);
  const [error, setError] = useState('');
  if (!work) return null;
  const { changes } = work;
  const sum = (of: 'added' | 'removed') => changes.reduce((n, c) => n + c[of], 0);
  const load = () => {
    if (patches) return;
    teamApi.changes(work.id).then(
      (all) => {
        setPatches(all);
        setError('');
      },
      (e: Error) => setError(e.message),
    );
  };
  const shown = (c: FileChange) => {
    if (c.hidden) return <p className="muted">{WHY[c.hidden]}</p>;
    if (error) return <p role="alert">{error}</p>;
    const patch = patches?.find((p) => p.path === c.path)?.patch;
    return patch ? <Patch text={patch} /> : <p className="muted">Loading…</p>;
  };
  return (
    <details className="changes">
      <summary>
        <ChevronRightIcon size={14} className="changes-chevron" />
        {changes.length === 1 ? '1 file changed' : `${changes.length} files changed`}
        <Lines added={sum('added')} removed={sum('removed')} />
      </summary>
      <ul>
        {changes.map((c) => (
          <li key={c.path}>
            <details onToggle={(e) => e.currentTarget.open && load()}>
              <summary>
                <span className="change-path">{c.path}</span>
                {c.kind !== 'change' && <small className="muted">{KIND[c.kind]}</small>}
                <Lines added={c.added} removed={c.removed} />
              </summary>
              {shown(c)}
              {project !== null && c.kind !== 'delete' && !outside(c.path) && (
                <Link to={`/projects/${project}?tab=files&file=${encodeURIComponent(c.path)}`}>
                  Open the file
                </Link>
              )}
            </details>
          </li>
        ))}
      </ul>
      {work.commands && (
        <p className="muted">It ran commands as well. What those changed is not listed.</p>
      )}
    </details>
  );
}
