import { createContext, useContext, useMemo, type CSSProperties, type ReactNode } from 'react';
import {
  BOT_COLORS,
  CREW_AVATAR_COUNT,
  type ProjectTeam,
  type TeamAgent,
} from '../../../shared/team';
import crew from '../assets/crew-chibi.webp';

const COLUMNS = 4;
const ROWS = CREW_AVATAR_COUNT / COLUMNS;

// Saved choices are indices into the sheet, in reading order.
export const PORTRAITS = [
  'Kettle',
  'Desk lamp',
  'Radio',
  'Alarm clock',
  'Toolbox',
  'Watering can',
  'Blender',
  'Fan',
  'Toaster',
  'Microscope',
  'Cooking pot',
  'Sewing machine',
] as const;

/** Each portrait's accent, as an index into BOT_COLORS: kettle blue, lamp amber, radio red, clock purple,
    toolbox pink, watering can green, blender yellow, fan teal, toaster orange, microscope grey, pot black,
    sewing machine brown. */
export const PORTRAIT_ACCENTS = [8, 4, 2, 9, 10, 6, 5, 7, 3, 11, 0, 1] as const;

export const accentForPortrait = (index: number) => BOT_COLORS[PORTRAIT_ACCENTS[index]!];

export const portraitForAccent = (hex: string) =>
  PORTRAIT_ACCENTS.findIndex((color) => BOT_COLORS[color] === hex);

export const portraitIndex = (id: number) =>
  ((id % CREW_AVATAR_COUNT) + CREW_AVATAR_COUNT) % CREW_AVATAR_COUNT;

type Rgb = [number, number, number];

const channelLinear = (value: number) => {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const luminance = ([r, g, b]: Rgb) =>
  0.2126 * channelLinear(r) + 0.7152 * channelLinear(g) + 0.0722 * channelLinear(b);
const contrast = (rgb: Rgb, ink: 'var(--on-pale)' | 'var(--on-deep)') =>
  ink === 'var(--on-pale)' ? (luminance(rgb) + 0.05) / 0.05 : 1.05 / (luminance(rgb) + 0.05);

function parseHex(color: string): Rgb | null {
  const m = /^#([0-9a-f]{6})$/i.exec(color);
  if (!m) return null;
  const n = parseInt(m[1]!, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function hslToRgb(h: number, s: number, l: number): Rgb {
  const k = (n: number) => (n + h * 12) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => 255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)));
  return [f(0), f(8), f(4)];
}

function rgbToHsl([r, g, b]: Rgb): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const d = max - min;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  let h: number;
  if (max === rn) h = ((gn - bn) / d) % 6;
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [((h * 60 + 360) % 360) / 360, s, l];
}

const toHex = (rgb: Rgb) =>
  `#${rgb
    .map((v) =>
      Math.round(Math.max(0, Math.min(255, v)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;

/** A message must read comfortably on a bot's colour: at least 7:1 for normal text. */
export const READABLE_ACCENT_CONTRAST = 7;

/**
 * Pick black or white ink by contrast, then nudge the accent's lightness the short way until the
 * text reaches 7:1, so every accent (the twelve presets and any custom colour) stays easy to read.
 */
export function readableAccent(color: string): {
  accent: string;
  ink: 'var(--on-pale)' | 'var(--on-deep)';
} {
  const rgb = parseHex(color);
  if (!rgb) return { accent: color, ink: 'var(--on-pale)' };
  const black = contrast(rgb, 'var(--on-pale)');
  const white = contrast(rgb, 'var(--on-deep)');
  const ink = black >= white ? 'var(--on-pale)' : 'var(--on-deep)';
  if (contrast(rgb, ink) >= READABLE_ACCENT_CONTRAST) return { accent: color, ink };
  const [h, s, l] = rgbToHsl(rgb);
  let lightness = l;
  let rounded = rgb;
  for (let step = 0; step < 200; step++) {
    lightness += ink === 'var(--on-pale)' ? 0.005 : -0.005;
    lightness = Math.max(0, Math.min(1, lightness));
    // The tokens store 8-bit hex, so check the rounded colour the page will draw.
    rounded = parseHex(toHex(hslToRgb(h, s, lightness)))!;
    if (contrast(rounded, ink) >= READABLE_ACCENT_CONTRAST) break;
    if (lightness === 0 || lightness === 1) break;
  }
  return { accent: toHex(rounded), ink };
}

/** The bot's colour for the owner's bubble and send button, with ink that reads on it. */
export function botAccent(color?: string | null): CSSProperties | undefined {
  if (!color) return;
  const { accent, ink } = readableAccent(color);
  return {
    '--bot-accent': accent,
    '--bot-ink': ink,
    '--bot-shade': ink === 'var(--on-pale)' ? 'var(--on-deep)' : 'var(--on-pale)',
  } as CSSProperties;
}

const Pictures = createContext<ReadonlyMap<number, TeamAgent> | null>(null);

/** Channels, routines and live steps name bots by ID. Use the team we already loaded. */
export function TeamPictures({ teams, children }: { teams: ProjectTeam[]; children: ReactNode }) {
  const byId = useMemo(
    () => new Map(teams.flatMap((t) => t.agents.map((a) => [a.id, a] as const))),
    [teams],
  );
  return <Pictures.Provider value={byId}>{children}</Pictures.Provider>;
}

export function useTeamPicture(id?: number) {
  const pictures = useContext(Pictures);
  return id === undefined ? undefined : pictures?.get(id);
}

export function TeamAvatar({ id, size }: { id: number; size: number }) {
  const agent = useTeamPicture(id);
  return (
    <AgentAvatar
      id={id}
      size={size}
      avatar={agent?.avatar}
      image={agent?.avatarImage}
      color={agent?.color}
    />
  );
}

/** A workshop portrait or an uploaded picture, optionally ringed in the bot's colour. */
export function AgentAvatar({
  id,
  size = 48,
  avatar,
  image,
  color,
}: {
  id: number;
  size?: number;
  avatar?: number | null;
  image?: string | null;
  color?: string | null;
}) {
  const ring: CSSProperties = color ? { boxShadow: `0 0 0 2px ${color}` } : {};
  if (image) {
    return (
      <img
        className="agent-avatar is-photo"
        src={image}
        alt=""
        width={size}
        height={size}
        aria-hidden="true"
        style={{ width: size, height: size, ...ring }}
      />
    );
  }
  const at = portraitIndex(avatar ?? id);
  const x = ((at % COLUMNS) / (COLUMNS - 1)) * 100;
  const y = (Math.floor(at / COLUMNS) / (ROWS - 1)) * 100;
  return (
    <span
      className="agent-avatar"
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        backgroundImage: `url(${crew})`,
        backgroundPosition: `${x}% ${y}%`,
        ...ring,
      }}
    />
  );
}
