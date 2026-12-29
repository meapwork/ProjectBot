import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { ScreenLatency } from './latency.js';

const dir = mkdtempSync(path.join(os.tmpdir(), 'pb-times-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const file = path.join(dir, 'screen-use-times.jsonl');

it('gives the usual and the slow time of each part, also after a restart', () => {
  const at = '2026-12-28T10:00:00Z';
  // The last line was cut off when the app ended.
  writeFileSync(file, `${JSON.stringify({ at, kind: 'bot', act: 100 })}\n{"at":"20\n`);
  const times = new ScreenLatency(dir);
  for (let i = 2; i <= 10; i++) times.add({ at, kind: 'bot', act: i * 100, answer: undefined });
  times.add({ at, kind: 'plain', act: 30, done: 30 });
  const read = new ScreenLatency(dir).report();
  expect(read.kinds.find((k) => k.kind === 'bot')).toEqual({
    kind: 'bot',
    count: 10,
    stages: [{ stage: 'act', median: 500, slow: 900 }],
  });
  expect(read.kinds.find((k) => k.kind === 'microphone')).toMatchObject({ count: 0, stages: [] });
  expect(read.newest[0]).toMatchObject({ kind: 'plain' });
});

it('does not grow without end', () => {
  const times = new ScreenLatency(dir);
  for (let i = 0; i < 1_100; i++) times.add({ at: 'x', kind: 'plain', done: i });
  const lines = readFileSync(file, 'utf8').trim().split('\n');
  expect(lines.length).toBeLessThanOrEqual(1_000);
  expect(JSON.parse(lines.at(-1)!)).toMatchObject({ done: 1_099 });
});
