// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isRemoteClient, isSiteClient } from './remote';

afterEach(() => {
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

describe('isRemoteClient', () => {
  it('treats loopback names as this computer and anything else as another device', () => {
    for (const host of ['127.0.0.1', 'localhost', '[::1]'])
      expect(isRemoteClient(host)).toBe(false);
    for (const host of ['192.168.101.4', 'desk.local']) expect(isRemoteClient(host)).toBe(true);
  });
});

describe('isSiteClient', () => {
  it('is true only in the frame of the site page that opens a computer', () => {
    expect(isSiteClient()).toBe(false);
    vi.stubGlobal('parent', { location: { pathname: '/__pb/open' } });
    expect(isSiteClient()).toBe(true);
    vi.stubGlobal('parent', { location: { pathname: '/' } });
    expect(isSiteClient()).toBe(false);
  });

  it('is false in a frame of another website, which may not be read', () => {
    vi.stubGlobal('parent', {
      get location(): never {
        throw new Error('cross-origin');
      },
    });
    expect(isSiteClient()).toBe(false);
  });
});
