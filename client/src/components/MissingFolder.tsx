import { useState } from 'react';
import type { ProjectDetail } from '../../../shared/types';
import { api } from '../api';
import { isRemoteClient } from '../remote';
import { FolderChoice } from './FolderChoice';

/** Its folder was renamed or moved, or the project came from another computer (docs/SERVER.md). */
export function MissingFolder({
  project,
  onMoved,
}: {
  project: ProjectDetail;
  onMoved: () => void;
}) {
  const [choosing, setChoosing] = useState(false);
  const [error, setError] = useState('');
  return (
    <section className="panel" aria-label="Folder missing">
      <div className="panel-header">
        <h2>The folder is not there</h2>
        {!isRemoteClient() && (
          <button
            type="button"
            className="btn btn-sm"
            aria-expanded={choosing}
            onClick={() => setChoosing((v) => !v)}
          >
            {choosing ? 'Close' : 'Choose its folder'}
          </button>
        )}
      </div>
      <p className="muted">
        It was at <code>{project.path}</code>. Bots cannot work in it until it is back or you choose
        where it is now. The board and the chats are not affected.
      </p>
      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}
      {choosing && (
        <FolderChoice
          onChosen={(folder) => {
            if (folder)
              api.moveProject(project.id, folder).then(onMoved, (e: Error) => setError(e.message));
          }}
        />
      )}
    </section>
  );
}
