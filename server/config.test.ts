import { expect, it, vi } from 'vitest';
import { ownHost } from './config.js';

it('listens on this computer only, whatever HOST asks for, and says so', () => {
  const warn = vi.fn();
  for (const same of [undefined, '', '127.0.0.1', 'localhost', '::1'])
    expect(ownHost(same, warn)).toBe('127.0.0.1');
  expect(warn).not.toHaveBeenCalled();
  for (const wide of ['0.0.0.0', '::', '192.168.1.20', 'desk.local'])
    expect(ownHost(wide, warn)).toBe('127.0.0.1');
  expect(warn).toHaveBeenCalledTimes(4);
});
