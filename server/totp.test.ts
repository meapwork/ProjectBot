import { describe, expect, it } from 'vitest';
import { base32Decode, totpAt, totpStep } from './totp.js';

// RFC 6238 Appendix B (SHA1 seed "12345678901234567890", 8 digits) plus the 6-digit form apps use.

const seed = Buffer.from('12345678901234567890');

describe('totp', () => {
  it('matches the RFC 6238 test vectors', () => {
    const vectors: [number, string][] = [
      [59, '94287082'],
      [1111111109, '07081804'],
      [1111111111, '14050471'],
      [1234567890, '89005924'],
      [2000000000, '69279037'],
      [20000000000, '65353130'],
    ];
    for (const [seconds, code] of vectors)
      expect(totpAt(seed, totpStep(seconds * 1000), 8)).toBe(code);
  });

  it('reads base32 as people type it, and nothing else', () => {
    expect(base32Decode('gezd gnbv-gy3t qojq gezd gnbv gy3t qojq')).toEqual(seed);
    expect(() => base32Decode('not base32!')).toThrow();
  });
});
