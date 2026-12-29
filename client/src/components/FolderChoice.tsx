import { useState } from 'react';
import type { DirectoryListing } from '../../../shared/types';
import { FolderBrowser } from './FolderBrowser';

/** One folder, for a setting. */
export function FolderChoice({
  other = null,
  onChosen,
}: {
  /** A choice without a folder. */
  other?: string | null;
  onChosen: (folder: string | null) => void;
}) {
  const [listing, setListing] = useState<DirectoryListing | null>(null);
  return (
    <div className="backups-choice">
      <FolderBrowser onListing={setListing} />
      {listing && (
        <div className="backups-use">
          <code>{listing.path}</code>
          <span className="actions">
            {other && (
              <button type="button" className="btn btn-sm" onClick={() => onChosen(null)}>
                {other}
              </button>
            )}
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => onChosen(listing.path)}
            >
              Use this folder
            </button>
          </span>
        </div>
      )}
    </div>
  );
}
