// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { BOT_COLORS, type ProjectTeam } from '../../../shared/team';
import { botAccent, READABLE_ACCENT_CONTRAST, TeamAvatar, TeamPictures } from './AgentAvatar';

afterEach(cleanup);

it('looks up the saved portrait by bot ID even when other projects have the same name', () => {
  const image = 'data:image/png;base64,AAAA';
  const teams = [
    { agents: [{ id: 1, name: 'Iris', avatar: 0, color: BOT_COLORS[3] }] },
    { agents: [{ id: 2, name: 'Iris', avatar: 6, avatarImage: image }] },
  ] as unknown as ProjectTeam[];
  const { container } = render(
    <TeamPictures teams={teams}>
      <TeamAvatar id={1} size={24} />
      <TeamAvatar id={2} size={24} />
      <TeamAvatar id={19} size={24} />
    </TeamPictures>,
  );
  const faces = container.querySelectorAll<HTMLElement>('.agent-avatar');
  expect(faces[0]!.style.backgroundPosition).toBe('0% 0%');
  expect(faces[0]!.style.boxShadow).toContain('2px');
  expect(faces[1]!.getAttribute('src')).toBe(image);
  expect(faces[2]!.style.backgroundPosition).toBe('100% 50%');
});

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const linear = (c: number) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return (
    0.2126 * linear((n >> 16) & 255) + 0.7152 * linear((n >> 8) & 255) + 0.0722 * linear(n & 255)
  );
}

function accentContrast(hex: string, ink: string): number {
  const lum = luminance(hex);
  return ink.includes('pale') ? (lum + 0.05) / 0.05 : 1.05 / (lum + 0.05);
}

function hexRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

it('keeps text legible on light and dark bot colours, including custom greys at the crossover', () => {
  expect(botAccent(null)).toBeUndefined();
  for (const color of ['#ffffff', '#767676', BOT_COLORS[1], BOT_COLORS[4]]) {
    const made = botAccent(color) as Record<string, string>;
    expect(made['--bot-ink']).toBe('var(--on-pale)');
    expect(accentContrast(made['--bot-accent']!, made['--bot-ink']!)).toBeGreaterThanOrEqual(
      READABLE_ACCENT_CONTRAST,
    );
  }
  for (const color of ['#000000', '#757575', BOT_COLORS[0], BOT_COLORS[6]]) {
    const made = botAccent(color) as Record<string, string>;
    expect(made['--bot-ink']).toBe('var(--on-deep)');
    expect(accentContrast(made['--bot-accent']!, made['--bot-ink']!)).toBeGreaterThanOrEqual(
      READABLE_ACCENT_CONTRAST,
    );
  }
});

it('gives every preset and any custom accent the same readable contrast', () => {
  for (const color of [...BOT_COLORS, '#123456', '#abcdef', '#ff8800']) {
    const made = botAccent(color) as Record<string, string>;
    expect(accentContrast(made['--bot-accent']!, made['--bot-ink']!)).toBeGreaterThanOrEqual(
      READABLE_ACCENT_CONTRAST,
    );
  }
});

function themeHexes(styles: string, selector: string): Record<string, string> {
  const at = styles.indexOf(selector);
  const body = styles.slice(at, styles.indexOf('\n}', at));
  const found: Record<string, string> = {};
  for (const m of body.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})\s*;/gi)) found[m[1]!] = m[2]!;
  return found;
}

function mixHex(a: string, b: string, share: number): string {
  const ca = parseInt(a.slice(1), 16);
  const cb = parseInt(b.slice(1), 16);
  const channel = (shift: number) =>
    Math.round(((ca >> shift) & 255) * share + ((cb >> shift) & 255) * (1 - share));
  return `#${[16, 8, 0].map((s) => channel(s).toString(16).padStart(2, '0')).join('')}`;
}

it('keeps owner bubble text readable on a soft tint of any accent in both themes', () => {
  const chat = readFileSync('client/src/team/team.css', 'utf8');
  const bubble =
    /\.team-chat\.has-bot-accent \.team-bubble \{[^}]*background:\s*color-mix\(in srgb, var\(--bot-accent\) (\d+)%, var\(--surface\)\)/;
  const quote =
    /\.team-chat\.has-bot-accent \.team-bubble \.message-quote \{[^}]*background:\s*color-mix\(in srgb, var\(--bot-accent\) (\d+)%, var\(--surface-2\)\)/;
  const bubbleShare = Number(bubble.exec(chat)?.[1]) / 100;
  const quoteShare = Number(quote.exec(chat)?.[1]) / 100;
  expect(bubbleShare).toBeGreaterThan(0);
  expect(quoteShare).toBeGreaterThan(0);
  const styles = readFileSync('client/src/styles.css', 'utf8');
  const themes = [themeHexes(styles, ':root {'), themeHexes(styles, ":root[data-theme='dark'] {")];
  for (const color of [...BOT_COLORS, '#000000', '#ffffff', '#123456', '#ff8800']) {
    const made = botAccent(color) as Record<string, string>;
    const accent = made['--bot-accent']!;
    for (const theme of themes) {
      const ground = mixHex(accent, theme['surface']!, bubbleShare);
      const quoted = mixHex(accent, theme['surface-2']!, quoteShare);
      expect(
        hexRatio(ground, theme['text']!),
        `${color} on bubble ${ground}`,
      ).toBeGreaterThanOrEqual(READABLE_ACCENT_CONTRAST);
      expect(
        hexRatio(quoted, theme['text']!),
        `${color} on quote ${quoted}`,
      ).toBeGreaterThanOrEqual(READABLE_ACCENT_CONTRAST);
      expect(
        hexRatio(theme['surface']!, theme['text']!),
        `${color} on table`,
      ).toBeGreaterThanOrEqual(READABLE_ACCENT_CONTRAST);
    }
  }
});
