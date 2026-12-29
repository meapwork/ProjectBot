import { describe, expect, it } from 'vitest';
import { processEnv } from './proc.js';
import {
  applyFreshWindowsPath,
  expandWindowsVars,
  freshWindowsPath,
  pathFromRegQuery,
  registryPathEntries,
} from './windowsPath.js';

describe('fresh Windows path', () => {
  it('keeps the launch folders and adds one that appeared later', () => {
    expect(freshWindowsPath('C:\\launch;C:\\also', ['C:\\added'])).toBe(
      'C:\\launch;C:\\also;C:\\added',
    );
  });

  it('drops a folder the registry still lists, ignoring case', () => {
    expect(freshWindowsPath('C:\\Launch', ['c:\\launch', 'C:\\new'])).toBe('C:\\Launch;C:\\new');
  });

  it('leaves an explicit PATH as given', () => {
    const env = { Path: 'C:\\launch', PATH: 'C:\\from-extra' };
    applyFreshWindowsPath(env, { PATH: 'C:\\only-this' }, ['C:\\added']);
    expect(env).toEqual({ PATH: 'C:\\only-this' });
  });

  it('writes the fresh path when the caller did not set one', () => {
    const env = { Path: 'C:\\launch' };
    applyFreshWindowsPath(env, {}, ['C:\\added']);
    expect(env).toEqual({ Path: 'C:\\launch;C:\\added' });
  });

  it('reads a registry value and expands a folder name', () => {
    const text = [
      '',
      'HKEY_CURRENT_USER\\Environment',
      '    Path    REG_EXPAND_SZ    %USERPROFILE%\\bin;C:\\tools',
      '',
    ].join('\r\n');
    expect(pathFromRegQuery(text)).toBe('%USERPROFILE%\\bin;C:\\tools');
    expect(expandWindowsVars('%USERPROFILE%\\bin', { USERPROFILE: 'C:\\Users\\me' })).toBe(
      'C:\\Users\\me\\bin',
    );
  });

  it('skips a hive that has no Path value', () => {
    const entries = registryPathEntries((key) => {
      if (key.startsWith('HKCU')) {
        return 'HKEY_CURRENT_USER\\Environment\r\n    Path    REG_SZ    C:\\user\r\n';
      }
      throw new Error('missing');
    });
    expect(entries).toEqual(['C:\\user']);
  });

  it('keeps an explicit PATH through processEnv', () => {
    const env = processEnv({ PATH: 'C:\\only-this' });
    expect(env.PATH).toBe('C:\\only-this');
    expect(env.Path).toBeUndefined();
  });
});
