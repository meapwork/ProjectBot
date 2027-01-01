import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('./styles.css', import.meta.url), 'utf8');

function tokens(selector: string): Record<string, string> {
  const at = css.indexOf(selector);
  const end = css.indexOf('\n}', at);
  const body = css.slice(at, end);
  const found: Record<string, string> = {};
  for (const m of body.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})\s*;/gi)) found[m[1]!] = m[2]!;
  return found;
}

function channel(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  return (
    0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255)
  );
}

function ratio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const light = tokens(':root {');
const dark = tokens(":root[data-theme='dark']");

const body = [
  ['text', 4.5],
  ['text-2', 4.5],
  ['text-3', 4.5],
  ['accent', 4.5],
  ['danger', 4.5],
  ['good', 4.5],
  ['warn', 4.5],
] as const;
const surfaces = ['bg', 'surface', 'surface-raised', 'surface-2'] as const;

describe.each([
  ['light', light],
  ['dark', dark],
])('%s theme token contrast', (_name, theme) => {
  it('body text clears 4.5:1 on every surface', () => {
    for (const [ink, min] of body) {
      for (const ground of surfaces) {
        const value = ratio(theme[ink]!, theme[ground]!);
        expect(value, `${ink} on ${ground}`).toBeGreaterThanOrEqual(min);
      }
    }
  });

  it('text on filled accents and inverse controls clears 4.5:1', () => {
    for (const [ink, fill] of [
      ['on-accent', 'accent'],
      ['accent-text', 'accent'],
      ['on-inverse', 'inverse'],
      ['danger-text', 'danger'],
      ['on-red', 'red-strong'],
    ] as const) {
      const value = ratio(theme[ink]!, theme[fill]!);
      expect(value, `${ink} on ${fill}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('control outlines and focus rings clear 3:1', () => {
    for (const [line, ground] of [
      ['border-control', 'surface'],
      ['border-control', 'surface-2'],
      ['focus', 'surface'],
      ['focus', 'surface-2'],
    ] as const) {
      const value = ratio(theme[line]!, theme[ground]!);
      expect(value, `${line} on ${ground}`).toBeGreaterThanOrEqual(3);
    }
  });
});
