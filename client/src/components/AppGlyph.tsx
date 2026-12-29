import type { CSSProperties, ReactNode } from 'react';
import { SkillIcon, SubagentIcon } from './icons';

type Kind =
  | 'ads'
  | 'board'
  | 'books'
  | 'calendar'
  | 'chart'
  | 'chat'
  | 'code'
  | 'data'
  | 'design'
  | 'document'
  | 'files'
  | 'form'
  | 'flow'
  | 'globe'
  | 'mail'
  | 'people'
  | 'recording'
  | 'slides'
  | 'table'
  | 'tasks';

export type BrandTone =
  'red' | 'orange' | 'amber' | 'green' | 'teal' | 'blue' | 'indigo' | 'purple' | 'pink' | 'text';

/** Drawings of our own for skills, subagents and a server the owner added. A service shows its real icon (ServiceIcon.tsx). */
const DRAWN: Record<Kind, ReactNode> = {
  ads: <path d="M3 9.5v5h3.5L16 19V5L6.5 9.5zM7 14.5 8.5 20h2.5l-1.3-4.2M19 9.5a4 4 0 0 1 0 5" />,
  board: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2.5" />
      <path d="M8 8v8M12 8v4.5M16 8v6.5" />
    </>
  ),
  books: (
    <path d="M12 6.5C10 5 7 4.5 3.5 4.5v13.5c3.5 0 6.5.5 8.5 2 2-1.5 5-2 8.5-2V4.5C17 4.5 14 5 12 6.5zM12 6.5V20" />
  ),
  calendar: (
    <>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
      <path d="M3.5 10h17M8 3v4M16 3v4M8 14h.01M12 14h.01M16 14h.01M8 17h.01M12 17h.01" />
    </>
  ),
  chart: <path d="M4 4v14a2 2 0 0 0 2 2h14M8.5 16v-4M12.5 16V7.5M16.5 16v-6" />,
  chat: (
    <path d="M20.5 11.5c0 4-3.8 7-8.5 7-1.2 0-2.3-.2-3.3-.5L4 19.5l1.3-3.7a6.3 6.3 0 0 1-1.8-4.3c0-4 3.8-7 8.5-7s8.5 3 8.5 7zM8.5 11.5h.01M12 11.5h.01M15.5 11.5h.01" />
  ),
  code: <path d="m8 7-5 5 5 5M16 7l5 5-5 5M13.5 4.5l-3 15" />,
  data: (
    <>
      <ellipse cx="12" cy="5.5" rx="7.5" ry="2.8" />
      <path d="M4.5 5.5v13c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8v-13M4.5 12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8" />
    </>
  ),
  design: (
    <path d="M4 20l1.2-4.8L16 4.4a2 2 0 0 1 2.8 0l.8.8a2 2 0 0 1 0 2.8L8.8 18.8zM13.5 7l3.5 3.5M13 20.5h7.5" />
  ),
  document: (
    <path d="M6.5 3H14l5 5v11a2 2 0 0 1-2 2H6.5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM14 3v5h5M8.5 12.5h7M8.5 16.5h5" />
  ),
  files: (
    <path d="M3 7a2 2 0 0 1 2-2h4.5l2 2.5H19a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
  ),
  flow: (
    <>
      <circle cx="5.5" cy="12" r="2.5" />
      <circle cx="18.5" cy="5.5" r="2.5" />
      <circle cx="18.5" cy="18.5" r="2.5" />
      <path d="M8 12h3.5M16 5.5h-1a3.5 3.5 0 0 0-3.5 3.5v6a3.5 3.5 0 0 0 3.5 3.5h1" />
    </>
  ),
  form: (
    <>
      <rect x="4" y="3" width="16" height="18" rx="2.5" />
      <path d="m7.5 8.5 1 1 2-2M7.5 15l1 1 2-2M13 8.5h3.5M13 15h3.5" />
    </>
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3c5 5.5 5 12.5 0 18-5-5.5-5-12.5 0-18z" />
    </>
  ),
  mail: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <path d="m4 7 8 6 8-6" />
    </>
  ),
  people: (
    <path d="M9 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 19.5c.4-3.3 3-5 6.5-5s6.1 1.7 6.5 5M16 4.8a3.5 3.5 0 0 1 0 6.4M18 14.8c2 .7 3.2 2.3 3.5 4.7" />
  ),
  recording: (
    <>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" />
    </>
  ),
  slides: (
    <>
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M12 16v2.5M8 21l4-2.5 4 2.5M10.5 7.5v5l4-2.5z" />
    </>
  ),
  table: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2.5" />
      <path d="M3 9.5h18M3 14.75h18M9.5 9.5V20" />
    </>
  ),
  tasks: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="m8 12.3 2.8 2.7L16 9.3" />
    </>
  ),
};

export function AppGlyph({
  kind,
  size = 24,
  style,
}: {
  kind: Kind;
  size?: number;
  style?: CSSProperties;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={style}
      aria-hidden="true"
    >
      {DRAWN[kind]}
    </svg>
  );
}

type ExtraGlyph = 'bug' | 'release' | 'review' | 'search' | 'shield';
type BadgeGlyph = Kind | ExtraGlyph;

const EXTRA_DRAWN: Record<ExtraGlyph, ReactNode> = {
  bug: (
    <>
      <rect x="8" y="8" width="8" height="10" rx="4" />
      <path d="M12 8v10M9 8V6a3 3 0 0 1 6 0v2M4 13h4M16 13h4M5.5 9l2.5 1.5M18.5 9 16 10.5M5.5 17l2.5-1.5M18.5 17 16 15.5" />
    </>
  ),
  release: (
    <path d="M4.5 12.5 12 5h6.5a.5.5 0 0 1 .5.5V12l-7.5 7.5a2 2 0 0 1-2.8 0l-4.2-4.2a2 2 0 0 1 0-2.8zM15.5 8.5h.01" />
  ),
  review: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5M8.5 11l1.8 1.8 3.7-3.6" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </>
  ),
  shield: <path d="M12 3 5 6v5.5c0 4.6 3 8.1 7 9.5 4-1.4 7-4.9 7-9.5V6l-7-3zM9 12l2 2 4-4" />,
};

const SKILL_BADGES: Record<string, { glyph: BadgeGlyph; tone: BrandTone }> = {
  release: { glyph: 'release', tone: 'indigo' },
  'fix a bug': { glyph: 'bug', tone: 'red' },
  'review a change': { glyph: 'review', tone: 'blue' },
  'look at a page': { glyph: 'design', tone: 'purple' },
  'plain words': { glyph: 'document', tone: 'teal' },
  'research with sources': { glyph: 'globe', tone: 'blue' },
  'understand a table': { glyph: 'table', tone: 'green' },
  'split into cards': { glyph: 'board', tone: 'orange' },
  'answer a customer': { glyph: 'chat', tone: 'pink' },
  'rebuild from a look': { glyph: 'flow', tone: 'amber' },
};

const SUBAGENT_BADGES: Record<string, { glyph: BadgeGlyph; tone: BrandTone }> = {
  illustrator: { glyph: 'design', tone: 'pink' },
  'second opinion': { glyph: 'review', tone: 'indigo' },
  finder: { glyph: 'search', tone: 'blue' },
  'test runner': { glyph: 'tasks', tone: 'green' },
  'fact checker': { glyph: 'shield', tone: 'teal' },
  summariser: { glyph: 'document', tone: 'orange' },
  translator: { glyph: 'globe', tone: 'purple' },
  'table maker': { glyph: 'table', tone: 'amber' },
};

function BadgeSvg({
  glyph,
  tone,
  size = 24,
}: {
  glyph: BadgeGlyph;
  tone: BrandTone;
  size?: number;
}) {
  const color = tone === 'text' ? 'var(--text)' : `var(--brand-${tone})`;
  if (glyph in EXTRA_DRAWN) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.7}
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{ color }}
        aria-hidden="true"
      >
        {EXTRA_DRAWN[glyph as ExtraGlyph]}
      </svg>
    );
  }
  return <AppGlyph kind={glyph as Kind} size={size} style={{ color }} />;
}

export function SkillBadgeIcon({ name, size = 24 }: { name: string; size?: number }) {
  const badge = SKILL_BADGES[name.toLowerCase()];
  return badge ? (
    <BadgeSvg glyph={badge.glyph} tone={badge.tone} size={size} />
  ) : (
    <SkillIcon size={size} />
  );
}

export function SubagentBadgeIcon({ name, size = 24 }: { name: string; size?: number }) {
  const badge = SUBAGENT_BADGES[name.toLowerCase()];
  return badge ? (
    <BadgeSvg glyph={badge.glyph} tone={badge.tone} size={size} />
  ) : (
    <SubagentIcon size={size} />
  );
}
