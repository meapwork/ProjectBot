import { statfs } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { CpuBudget, MachineCapacity } from '../../shared/types.js';

async function diskCapacity(directory: string): Promise<MachineCapacity | null> {
  try {
    const { blocks, bfree, bavail, bsize } = await statfs(directory);
    const free = Math.max(0, bavail);
    const totalBytes = (Math.max(0, blocks - bfree) + free) * bsize;
    return totalBytes > 0 ? { totalBytes, freeBytes: free * bsize } : null;
  } catch {
    return null;
  }
}

const rootOf = (directory: string) => path.parse(path.resolve(directory)).root.toLowerCase();

export async function readMachineCapacity(
  dataDir: string,
): Promise<NonNullable<CpuBudget['machine']>> {
  const disks = [{ label: 'ProjectBot data drive', directory: dataDir }];
  // The AI tools keep their logins and logs in the home folder.
  if (process.platform === 'win32')
    for (const one of [
      { label: 'Home folder drive', directory: os.homedir() },
      { label: 'Temporary files drive', directory: os.tmpdir() },
    ])
      if (!disks.some((d) => rootOf(d.directory) === rootOf(one.directory))) disks.push(one);
  return {
    memory: { totalBytes: os.totalmem(), freeBytes: os.freemem() },
    disks: await Promise.all(
      disks.map(async ({ label, directory }) => ({
        label,
        capacity: await diskCapacity(directory),
      })),
    ),
  };
}
