// Gives a test run a temp folder of its own and deletes it afterwards. Many tests leave theirs behind, and a
// few days of runs filled 4.7 GB of a disk.
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const NAMES = ['TEMP', 'TMP', 'TMPDIR'];

export default function setup() {
  const before = NAMES.map((name) => process.env[name]);
  const folder = mkdtempSync(path.join(os.tmpdir(), 'pb-tests-'));
  for (const name of NAMES) process.env[name] = folder;
  return () => {
    NAMES.forEach((name, i) => {
      if (before[i] === undefined) delete process.env[name];
      else process.env[name] = before[i];
    });
    try {
      rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
    } catch (error) {
      // A program that a test started may still be ending. The tests are not at fault.
      console.warn(`[tests] could not delete ${folder}: ${error.message}`);
    }
  };
}
