import { useState, type ReactNode } from 'react';
import { ChevronRightIcon, FolderIcon } from '../components/icons';

/** The folders closed on this device, as "project:name". */
const CLOSED_KEY = 'pb.team.closedFolders';
function closedFolders(): string[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(CLOSED_KEY) ?? '[]');
    return Array.isArray(kept) ? kept.filter((k) => typeof k === 'string') : [];
  } catch {
    return [];
  }
}

/** Bots of one folder in the list. It stays closed until it is opened again. */
export function BotFolder({
  projectId,
  name,
  count,
  children,
}: {
  projectId: number;
  name: string;
  count: number;
  children: ReactNode;
}) {
  const key = `${projectId}:${name}`;
  const [open, setOpen] = useState(() => !closedFolders().includes(key));
  const keep = (now: boolean) => {
    // Also told when it is first drawn open.
    if (now === open) return;
    setOpen(now);
    const others = closedFolders().filter((k) => k !== key);
    try {
      localStorage.setItem(CLOSED_KEY, JSON.stringify(now ? others : [...others, key]));
    } catch {
      // Private window: it is closed until the page goes.
    }
  };
  return (
    <details
      className="team-hidden team-folder"
      open={open}
      onToggle={(e) => keep(e.currentTarget.open)}
    >
      <summary>
        <ChevronRightIcon size={14} className="changes-chevron" />
        <FolderIcon size={14} />
        <span className="truncate">{name}</span>
        <span className="team-folder-count">{count}</span>
      </summary>
      <ul>{children}</ul>
    </details>
  );
}
