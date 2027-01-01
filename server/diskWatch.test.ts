import { expect, it } from 'vitest';
import { DiskWatch, systemFileSize } from './diskWatch.js';

const GB = 1024 ** 3;
const folders = [
  { folder: 'S:\\bots\\data', holds: "ProjectBot's data" },
  { folder: 'C:\\Users\\mo', holds: 'your home folder' },
];

it('warns by drive, again when nearly nothing is left, and stops once there is room', async () => {
  let c = 5 * GB;
  const watch = new DiskWatch(
    folders,
    async (f) => ({ drive: f[0]!, free: f.startsWith('C') ? c : 90 * GB }),
    () => 0,
    'win32',
    async () => GB,
    32 * GB,
    async () => 0,
  );
  const at = async (free: number) => {
    c = free;
    await watch.refresh();
    return watch.trouble();
  };
  expect(await at(5 * GB)).toBeNull();
  expect(await at(1.9 * GB)).toMatch(/^Drive C: has less than 2 GB free\. When it is full/);
  // A little more room does not end it.
  expect(await at(2.1 * GB)).toContain('less than 2 GB');
  expect(watch.full()).toBe(false);
  expect(await at(0)).toContain('Drive C: has less than 500 MB');
  expect(watch.full()).toBe(true);
  expect(await at(0.55 * GB)).toContain('less than 500 MB');
  expect(await at(1 * GB)).toContain('less than 2 GB');
  expect(await at(3 * GB)).toBeNull();
  expect(watch.full()).toBe(false);
});

it('names one disk once, and what is there where drives have no letters', async () => {
  const watch = new DiskWatch(
    folders,
    async () => ({ drive: '1', free: GB }),
    () => 0,
    'linux',
  );
  await watch.refresh();
  expect(watch.trouble()).toMatch(
    /^The disk with ProjectBot's data has less than 2 GB free\. When/,
  );
});

it('answers at once, looks once a minute, and says nothing about a folder it cannot read', async () => {
  let now = 0;
  let looks = 0;
  const watch = new DiskWatch(
    folders.slice(0, 1),
    async () => {
      looks++;
      throw new Error('gone');
    },
    () => now,
  );
  expect(watch.trouble()).toBeNull();
  await new Promise((r) => setTimeout(r, 5));
  watch.trouble();
  expect(looks).toBe(1);
  now = 60_000;
  expect(watch.trouble()).toBeNull();
  await new Promise((r) => setTimeout(r, 5));
  expect(looks).toBe(2);
});

it('reads the size of the page file from a listing', () => {
  const listing = (line: string) =>
    ` Directory of C:\\\r\n\r\n${line}\r\n   1 File(s)  29340459008 bytes\r\n`;
  expect(systemFileSize(listing('12/29/2026  09:35 AM       29340459008 pagefile.sys'))).toBe(
    29340459008,
  );
  expect(systemFileSize(listing('29.12.2026  09:35    29340459008 pagefile.sys'))).toBe(
    29340459008,
  );
  expect(systemFileSize(listing('12/28/2026  11:17 PM       13709221888 hiberfil.sys'))).toBe(
    13709221888,
  );
  expect(systemFileSize('File Not Found')).toBe(0);
});

it('names the page file or the hibernation file of Windows where that is what fills the drive', async () => {
  const say = async (pages: () => Promise<number>, platform = 'win32', sleep = 0) => {
    const watch = new DiskWatch(
      folders.slice(1),
      async () => ({ drive: 'C', free: GB }),
      () => 0,
      platform,
      pages,
      32 * GB,
      async () => sleep,
    );
    await watch.refresh();
    return watch.trouble();
  };
  expect(await say(async () => 28 * GB)).toContain('The page file of Windows takes a large part');
  expect(await say(async () => 12 * GB)).not.toContain('page file');
  expect(await say(() => Promise.reject(new Error('EPERM')))).not.toContain('page file');
  expect(await say(async () => 28 * GB, 'linux', 13 * GB)).toMatch(
    /lost\. Free some space there\.$/,
  );
  expect(await say(async () => 0, 'win32', 12.8 * GB)).toMatch(
    /lost\. The hibernation file takes 13 GB\. .*"powercfg \/h off"/,
  );
  expect(await say(async () => 28 * GB, 'win32', 13 * GB)).toMatch(/page file.*hibernation file/);
  expect(await say(async () => 0, 'win32', 2 * GB)).not.toContain('hibernation');
});
