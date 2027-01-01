import { expect, it } from 'vitest';
import type { UsageWindow } from '../../shared/limits.js';
import { poolMember, poolOrder } from './pool.js';

const now = Date.parse('2026-12-30T04:00:00Z');
const window = (usedPercent: number, minutes: number | null, windowMinutes = 300): UsageWindow => ({
  label: 'Plan',
  usedPercent,
  windowMinutes,
  resetsAt: minutes === null ? null : new Date(now + minutes * 60_000).toISOString(),
});
const member = (id: number | null, ...windows: UsageWindow[]) =>
  poolMember(
    id,
    'codex',
    null,
    { providerId: 'codex', windows, asOf: new Date(now).toISOString(), source: 'test' },
    now,
  );
const none = new Map();

it('keeps a chat within ten minutes of the first long reset, including the computer login', () => {
  const a = member(1, window(12, 23), window(70, 200, 10_080));
  const b = member(null, window(10, 2), window(4, 209, 10_080));
  const c = member(3, window(20, 210, 10_080));
  expect(poolOrder([b, a], 'order', {}, none)).toEqual([null, 1]);
  expect(poolOrder([c, b, a], 'order', { current: null }, none)).toEqual([null, 1, 3]);
  expect(poolOrder([c, b, a], 'order', { current: 3 }, none)).toEqual([1, null, 3]);
  expect(poolOrder([member(null), member(1)], 'order', { current: 1 }, none)).toEqual([1, null]);
});

it('reserves 15, 5 and 10 points for short, long and unnamed windows', () => {
  expect(member(1, window(85, 5, 1440)).room).toBe(0);
  expect(member(1, window(95, 5, 1441)).room).toBe(0);
  expect(member(1, window(90, 5, 0)).room).toBe(0);
  expect(member(1, window(80, 5), window(92, 15, 10_080)).room).toBe(3);
  expect(member(1, window(100, 0))).toMatchObject({ room: 85, peak: 0, reset: Infinity });
  expect(member(1, { ...window(100, 10), resetSinceReport: true }).room).toBe(85);
});

it.each(['order', 'spread'] as const)(
  '%s tries open paid and unknown plans before known Free, then the least spent',
  (mode) => {
    const free = { ...member(null, window(0, 10)), free: true };
    const unknown = member(1, window(80, 55));
    const near = member(2, window(86, 12));
    const alsoNear = member(3, window(86, 30));
    const full = member(4, window(100, 10));
    expect(poolOrder([free, near, unknown], mode, { current: null }, none)).toEqual([1, null, 2]);
    expect(poolOrder([free, near, unknown], mode, { held: (id) => id === 1 }, none)).toEqual([
      null,
      2,
      1,
    ]);
    expect(poolOrder([full, near, alsoNear], mode, { current: 3 }, none)).toEqual([3, 2, 4]);
  },
);

it('Spread compares room per bot and needs more than a 25 percent gain to move', () => {
  const a = member(1, window(5, 10));
  const b = member(2, window(35, 10));
  const assigned = new Map([[1, 1]]);
  expect(poolOrder([a, b], 'spread', {}, assigned)).toEqual([2, 1]);
  expect(poolOrder([a, b], 'spread', { current: 1 }, assigned)).toEqual([1, 2]);
  expect(poolOrder([a, member(2, window(34, 10))], 'spread', { current: 1 }, assigned)).toEqual([
    2, 1,
  ]);
  expect(poolOrder([member(1), member(2)], 'spread', {}, assigned)).toEqual([2, 1]);
});

it('Spread uses the mean only from eligible accounts of the same tier', () => {
  const a = member(1, window(45, 10));
  const b = member(2, window(31, 10));
  const held = member(3, window(84, 10));
  const free = { ...member(4, window(84, 10)), free: true };
  const unread = member(null);
  const order = poolOrder(
    [a, b, held, free, unread],
    'spread',
    { held: (id) => id === 3 },
    new Map([[2, 1]]),
  );
  expect(order).toEqual([null, 1, 2, 4, 3]);
});
