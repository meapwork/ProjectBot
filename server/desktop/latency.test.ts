import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, expect, it, vi } from 'vitest';
import { slowCall } from './helper.js';
import { ScreenLatency } from './latency.js';

const dir = mkdtempSync(path.join(os.tmpdir(), 'pb-times-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const file = path.join(dir, 'screen-use-times.jsonl');

it('separates the helper queue, owner wait, Windows work and remaining time without logging content', () => {
  const reply = {
    queued: 700,
    ms: 900,
    ownerMs: 600,
    ok: 'Private window',
    error: 'Private content',
  };
  expect(slowCall('press', 1750, reply)).toBe(
    '[screen use] press took 1750 ms (helper queue 700, waiting for owner 600, Windows work 300, outside helper 150)',
  );
  expect(slowCall('Private command', 1750, reply)).not.toContain('Private');
  expect(slowCall('read', 499, { queued: 0, ms: 20, ownerMs: 0 })).toBeNull();
  expect(slowCall('read', 700, {})).toBeNull();
  vi.stubEnv('NODE_ENV', 'production');
  try {
    expect(slowCall('press', 1750, reply)).toBeNull();
  } finally {
    vi.unstubAllEnvs();
  }
});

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
    stages: [{ stage: 'act', count: 10, median: 500, slow: 900 }],
  });
  expect(read.kinds.find((k) => k.kind === 'microphone')).toMatchObject({ count: 0, stages: [] });
  expect(read.newest[0]).toMatchObject({ kind: 'plain' });
});

it('reports Fast control separately from historical bot samples and counts model calls', () => {
  const times = new ScreenLatency(dir);
  const at = '2026-12-31T10:00:00Z';
  times.add({ at, kind: 'bot', trips: 4, done: 4600 });
  times.add({ at, kind: 'fast', trips: 2, done: 830, answer: 200, model: 185, act: 630 });
  times.add({ at, kind: 'fast', trips: 1, done: 560, answer: 150, prepare: 0 });
  const { kinds } = new ScreenLatency(dir).report(3);
  expect(kinds.find((k) => k.kind === 'fast')).toMatchObject({
    count: 2,
    stages: expect.arrayContaining([
      { stage: 'prepare', count: 1, median: 0, slow: 0 },
      { stage: 'trips', count: 2, median: 1, slow: 2 },
      { stage: 'answer', count: 2, median: 150, slow: 200 },
      { stage: 'model', count: 1, median: 185, slow: 185 },
      { stage: 'act', count: 1, median: 630, slow: 630 },
      { stage: 'done', count: 2, median: 560, slow: 830 },
    ]),
  });
  expect(kinds.find((k) => k.kind === 'bot')?.count).toBe(1);
});

it('uses the nearest rank for each stage over only the requested entries', () => {
  const times = new ScreenLatency(dir);
  for (let i = 1; i <= 54; i++)
    times.add({ at: '2026-12-31T10:00:00Z', kind: 'bot', done: i, act: i % 2 ? i : undefined });
  expect(times.report(54).kinds.find((k) => k.kind === 'bot')?.stages).toEqual([
    { stage: 'act', count: 27, median: 27, slow: 49 },
    { stage: 'after', count: 27, median: 0, slow: 0 },
    { stage: 'withAction', count: 27, median: 27, slow: 49 },
    { stage: 'done', count: 54, median: 27, slow: 49 },
  ]);
});

it('measures the time after the first action within each run, including old entries', () => {
  const times = new ScreenLatency(dir);
  const at = '2026-12-31T10:00:00Z';
  times.add({ at, kind: 'bot', act: 100, done: 900 });
  times.add({ at, kind: 'bot', act: 300, done: 400 });
  times.add({ at, kind: 'bot', act: 400, done: 600 });
  times.add({ at, kind: 'bot', done: 240 });
  times.add({ at, kind: 'bot', act: 123 });
  times.add({ at, kind: 'bot', act: 777, done: 700 });
  times.add({ at, kind: 'fast', act: 0, done: 58 });
  times.add({ at, kind: 'plain', act: 640, done: 640 });
  const report = new ScreenLatency(dir).report(8);
  const after = (kind: string) =>
    report.kinds.find((k) => k.kind === kind)?.stages.find((s) => s.stage === 'after');
  expect(after('bot')).toEqual({ stage: 'after', count: 3, median: 200, slow: 800 });
  expect(after('fast')).toEqual({ stage: 'after', count: 1, median: 58, slow: 58 });
  expect(after('plain')).toBeUndefined();
  const paired = (kind: string) =>
    report.kinds.find((k) => k.kind === kind)?.stages.find((s) => s.stage === 'withAction');
  expect(paired('bot')).toEqual({ stage: 'withAction', count: 3, median: 600, slow: 900 });
  expect(paired('fast')).toEqual({ stage: 'withAction', count: 1, median: 58, slow: 58 });
  expect(paired('plain')).toBeUndefined();
  expect(report.newest.every((t) => !('after' in t) && !('withAction' in t))).toBe(true);
});

it('does not grow without end', () => {
  const times = new ScreenLatency(dir);
  for (let i = 0; i < 1_100; i++) times.add({ at: 'x', kind: 'plain', done: i });
  const lines = readFileSync(file, 'utf8').trim().split('\n');
  expect(lines.length).toBeLessThanOrEqual(1_000);
  expect(JSON.parse(lines.at(-1)!)).toMatchObject({ done: 1_099 });
});
