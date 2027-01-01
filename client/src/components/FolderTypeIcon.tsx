import type { ReactNode } from 'react';
import type { TypeGroup } from './folderRules';

const SYMBOLS: Record<Exclude<TypeGroup, 'folder'>, ReactNode> = {
  image: (
    <>
      <rect x="2" y="2" width="12" height="12" rx="2" />
      <circle cx="5.5" cy="5.5" r="1" />
      <path d="m2.2 11.3 3.1-3.1 2.7 2.7 2.8-2.7 2.9 2.9" />
    </>
  ),
  video: (
    <>
      <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
      <path d="M5.2 2.5v11M10.8 2.5v11M2 6.3h3.2M2 9.7h3.2M10.8 6.3H14M10.8 9.7H14" />
    </>
  ),
  audio: (
    <>
      <path d="M6.2 11.2V4.4l6.6-1.4v6.8" />
      <ellipse cx="4" cy="11.5" rx="2" ry="1.5" />
      <ellipse cx="11" cy="10" rx="2" ry="1.5" />
    </>
  ),
  document: (
    <>
      <path d="M4.4 1.8h4.4l2.8 2.8v9.6H4.4zM8.8 1.8v2.8h2.8M6.2 7.3h3.6M6.2 9.7h3.6M6.2 12.1h2.7" />
    </>
  ),
  code: <path d="m5.3 4.4-3.7 3.6 3.7 3.6m5.4-7.2 3.7 3.6-3.7 3.6M9.3 2.8l-1.9 10.4" />,
  data: (
    <>
      <ellipse cx="8" cy="3.5" rx="5.5" ry="2" />
      <path d="M2.8 3.8v8.4c0 1 2.3 1.8 5.2 1.8s5.2-.8 5.2-1.8V3.8M2.8 8c0 1 2.3 1.8 5.2 1.8s5.2-.8 5.2-1.8" />
    </>
  ),
  archive: (
    <>
      <rect x="1.5" y="2" width="13" height="3" rx="1" />
      <path d="M3.4 5.4v8.2h9.2V5.4M6.3 8.5h3.4" />
    </>
  ),
  other: (
    <>
      <circle cx="3" cy="8" r="1" />
      <circle cx="8" cy="8" r="1" />
      <circle cx="13" cy="8" r="1" />
    </>
  ),
};

export function FolderTypeIcon({ type }: { type: Exclude<TypeGroup, 'folder'> }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {SYMBOLS[type]}
    </svg>
  );
}
