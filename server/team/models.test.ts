import { expect, it } from 'vitest';
import type { ProviderLimits } from '../../shared/limits.js';
import type { ModelTarget } from '../../shared/team.js';
import { ModelChooser } from './models.js';

const target: ModelTarget = {
  providerId: 'claude',
  model: null,
  reasoningEffort: null,
  accountId: null,
};
const MINUTE = 60_000;

it('waits longer for each limit in a row that states no end, until one works', () => {
  let now = Date.parse('2026-12-25T10:00:00Z');
  const chooser = new ModelChooser(
    () => null,
    () => now,
  );
  const waits = [];
  for (let i = 0; i < 7; i++) {
    chooser.hold(target, 'usage_limit', null);
    const until = Date.parse(chooser.held(target)!.until!);
    waits.push(Math.floor((until - now) / MINUTE));
    now = until + 1;
  }
  expect(waits).toEqual([10, 20, 40, 80, 160, 240, 240]);
  chooser.clear(target);
  chooser.hold(target, 'usage_limit', null);
  expect(Math.floor((Date.parse(chooser.held(target)!.until!) - now) / MINUTE)).toBe(10);
});

it('ends such a wait on a later reading with quota left, and a stated one only in its time', () => {
  let now = Date.parse('2026-12-25T10:00:00Z');
  let limits: ProviderLimits | null = null;
  const chooser = new ModelChooser(
    () => limits,
    () => now,
  );
  const reading = () => {
    limits = {
      providerId: 'claude',
      asOf: new Date(now).toISOString(),
      source: '',
      windows: [{ label: '5-hour', windowMinutes: 300, usedPercent: 40, resetsAt: null }],
    };
  };
  chooser.hold(target, 'usage_limit', null);
  reading(); // The one that came with the refusal.
  expect(chooser.held(target)).not.toBeNull();
  now += 5 * MINUTE;
  reading();
  expect(chooser.held(target)).toBeNull();
  chooser.hold(target, 'usage_limit', new Date(now + 60 * MINUTE).toISOString());
  now += 5 * MINUTE;
  reading();
  expect(chooser.held(target)).not.toBeNull();
});

it('leaves a model at the mark, and takes it again only when it is clear of it or has reset', () => {
  let now = Date.parse('2026-12-25T10:00:00Z');
  let ends = now + 60 * MINUTE;
  let used = 70;
  const chooser = new ModelChooser(
    () => ({
      providerId: 'claude',
      asOf: new Date(now).toISOString(),
      source: '',
      windows: [
        {
          label: '5-hour',
          windowMinutes: 300,
          usedPercent: used,
          resetsAt: new Date(ends).toISOString(),
        },
      ],
    }),
    () => now,
  );
  expect(chooser.low(target, 25)).toBe(false);
  used = 75;
  expect(chooser.low(target, 25)).toBe(true);
  used = 74;
  expect(chooser.low(target, 25)).toBe(true);
  used = 64;
  expect(chooser.low(target, 25)).toBe(false);
  used = 75;
  expect(chooser.low(target, 25)).toBe(true);
  now += 61 * MINUTE;
  ends += 300 * MINUTE;
  used = 74;
  expect(chooser.low(target, 25)).toBe(false);
});

it('takes a full window without a stated end seriously while the reading is new', () => {
  let now = Date.parse('2026-12-25T10:00:00Z');
  const asOf = new Date(now).toISOString();
  const full = { label: 'Weekly', windowMinutes: 10_080, usedPercent: 100, resetsAt: null };
  const chooser = new ModelChooser(
    () => ({ providerId: 'grok', asOf, source: '', windows: [full] }),
    () => now,
  );
  expect(chooser.held(target)).toMatchObject({ until: null });
  now += 11 * MINUTE;
  expect(chooser.held(target)).toBeNull();
});

it('forgets what was held against a login that was renewed, and only against that', () => {
  const chooser = new ModelChooser(() => null);
  const on = (accountId: number | null, providerId = 'claude') => ({
    ...target,
    providerId,
    accountId,
    model: 'opus',
  });
  const all = [on(null), on(1), on(12), on(1, 'codex')];
  const hold = () => {
    for (const t of all) chooser.hold(t, 'model_unavailable', null);
  };
  const held = () => all.map((t) => chooser.held(t) !== null);
  hold();
  chooser.renewed('claude', 1);
  expect(held()).toEqual([true, false, true, true]);
  // A variable of the tool counts for every login of it.
  hold();
  chooser.renewed('claude');
  expect(held()).toEqual([false, false, false, true]);
});

it('ends a stated limit early only when the window that was full has room again', () => {
  let now = Date.parse('2026-12-25T10:00:00Z');
  const until = new Date(now + 3 * 24 * 60 * MINUTE).toISOString();
  const windows = { Weekly: 40, '5-hour': 10 };
  let asOf = now;
  const chooser = new ModelChooser(
    () => ({
      providerId: 'claude',
      asOf: new Date(asOf).toISOString(),
      source: '',
      windows: Object.entries(windows).map(([label, usedPercent]) => ({
        label,
        windowMinutes: 300,
        usedPercent,
        resetsAt: until,
      })),
    }),
    () => now,
  );
  const later = (weekly: number) => {
    now += 10 * MINUTE;
    asOf = now;
    windows.Weekly = weekly;
    return chooser.held(target) !== null;
  };
  // A limit of one model, say, which no window of the reading shows.
  chooser.hold(target, 'usage_limit', until);
  expect(later(40)).toBe(true);
  expect(later(100)).toBe(true);
  expect(later(0)).toBe(false);
  // What was seen of the last limit says nothing about the next.
  chooser.hold(target, 'usage_limit', until);
  expect(later(0)).toBe(true);
});

it('waits for the login that is free first, and not at all for one that only failed', () => {
  const now = Date.parse('2026-12-25T10:00:00Z');
  const chooser = new ModelChooser(
    () => null,
    () => now,
  );
  const other = { ...target, accountId: 1 };
  const inHours = (n: number) => new Date(now + n * 60 * MINUTE).toISOString();
  chooser.hold(target, 'usage_limit', inHours(72));
  expect(chooser.blocked([target, other]).until).toBeNull();
  chooser.hold(other, 'usage_limit', inHours(1));
  // With a moment for the provider to start the next window.
  const wait = Date.parse(chooser.blocked([target, other]).until!) - now;
  expect(Math.floor(wait / MINUTE)).toBe(60);
});
