import os from 'node:os';
import { afterEach, expect, it, vi } from 'vitest';
import { readMachineCapacity } from './machineCapacity.js';

afterEach(() => vi.restoreAllMocks());

it.runIf(process.platform === 'win32')('lists each drive once, with the home drive', async () => {
  const labels = async (home: string, temp: string) => {
    vi.spyOn(os, 'homedir').mockReturnValue(home);
    vi.spyOn(os, 'tmpdir').mockReturnValue(temp);
    return (await readMachineCapacity('Q:\\bots\\data')).disks.map((d) => d.label);
  };
  const [data, home, temp] = [
    'ProjectBot data drive',
    'Home folder drive',
    'Temporary files drive',
  ];
  expect(await labels('R:\\Users\\mo', 'T:\\tmp')).toEqual([data, home, temp]);
  expect(await labels('R:\\Users\\mo', 'r:\\Temp')).toEqual([data, home]);
  expect(await labels('q:\\Users\\mo', 'Q:\\Temp')).toEqual([data]);
});
