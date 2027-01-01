import { describe, expect, it } from 'vitest';
import { browserUserAgent } from './chromium.js';

describe('browserUserAgent', () => {
  it('presents the regular Chrome of the installed version, never HeadlessChrome', () => {
    const agent = browserUserAgent('HeadlessChrome/131.0.6778.0')!;
    expect(agent.userAgent).toContain('Chrome/131.0.0.0');
    expect(agent.userAgent).not.toContain('Headless');
    expect(agent.userAgentMetadata.platform).toBe(
      process.platform === 'darwin' ? 'macOS' : process.platform === 'linux' ? 'Linux' : 'Windows',
    );
    expect(agent.userAgentMetadata.mobile).toBe(false);
  });

  it('builds the grease brand the way real Chrome does, by major version', () => {
    // Even majors put the grease brand first; odd majors put Chromium first (OpenBot does the same).
    for (const major of [128, 129, 130, 131, 132]) {
      const agent = browserUserAgent(`Chrome/${major}.0.0.0`)!;
      const brands = agent.userAgentMetadata.brands;
      expect(brands).toHaveLength(3);
      expect(brands.map((b) => b.version)).toEqual(
        major % 2 === 0
          ? [expect.any(String), String(major), String(major)]
          : [String(major), expect.any(String), String(major)],
      );
      const grease = brands.find((b) => b.brand.startsWith('Not'))!;
      expect(grease.brand).toMatch(/^Not\D?A\D?Brand$/);
      expect(['8', '99', '24']).toContain(grease.version);
      const full = agent.userAgentMetadata.fullVersionList.find((b) => b.brand === grease.brand)!;
      expect(full.version).toBe(`${grease.version}.0.0.0`);
    }
  });

  it('names Edge and Brave products as themselves', () => {
    expect(browserUserAgent('Edg/131.0.0.0')!.userAgent).toContain(' Edg/131.0.0.0');
    expect(browserUserAgent('Edg/131.0.0.0')!.userAgentMetadata.brands).toContainEqual({
      brand: 'Microsoft Edge',
      version: '131',
    });
    expect(browserUserAgent('Brave/131.0.0.0')!.userAgentMetadata.brands).toContainEqual({
      brand: 'Brave',
      version: '131',
    });
  });

  it('returns nothing for a product it cannot read', () => {
    expect(browserUserAgent('')).toBeNull();
    expect(browserUserAgent('Safari/605.1.15')).toBeNull();
  });
});
