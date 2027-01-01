import { expect, it, vi } from 'vitest';
import type { UsageWindow } from '../../shared/limits.js';
import { grokWindows, PROBES } from './probe.js';
import { FRESH_MS, GOOGLE_VERIFICATION, RESET_GRACE_MS, UsageBook, usedUp } from './usage.js';

const START = Date.parse('2026-12-27T10:00:00Z');
const HOUR = 3_600_000;

it('keeps a login with remaining credits available to new sessions', () => {
  const limits = {
    providerId: 'codex',
    asOf: new Date(START).toISOString(),
    source: 'test',
    windows: [window(100, START + HOUR)],
  };
  expect(usedUp(limits, START)).toBe(true);
  expect(usedUp({ ...limits, creditsAvailable: true }, START)).toBe(false);
});
const window = (usedPercent: number, resetsAt: number | null): UsageWindow => ({
  label: '5-hour',
  windowMinutes: 300,
  usedPercent,
  resetsAt: resetsAt === null ? null : new Date(resetsAt).toISOString(),
});

function book(answer: () => { windows: UsageWindow[] } | { error: string; soon?: boolean }) {
  const clock = { now: START };
  const ask = vi.fn(async () => answer());
  const b = new UsageBook(ask, { load: () => ({}), save: () => undefined }, () => clock.now);
  b.start();
  /** What a screen sees, once the provider has answered. */
  const look = async () => {
    b.get('claude', null);
    await vi.waitFor(() => expect(b['waiting'].size).toBe(0));
    return b.get('claude', null)?.windows[0]?.usedPercent;
  };
  return { b, ask, clock, look };
}

it('asks the provider at most every 4 minutes, and at once when a window has started anew', async () => {
  let used = 90;
  const { ask, clock, look } = book(() => ({ windows: [window(used, START + 60_000)] }));
  expect(await look()).toBe(90);
  used = 3;
  clock.now += 60_000 + RESET_GRACE_MS - 1;
  expect(await look()).toBe(90);
  clock.now += 1;
  expect(await look()).toBe(3);
  // The provider still names the old end: that is no reason to ask without a pause.
  expect(await look()).toBe(3);
  expect(ask).toHaveBeenCalledTimes(2);
  clock.now += FRESH_MS;
  await look();
  expect(ask).toHaveBeenCalledTimes(3);
});

it('keeps the last answer after a failure and waits longer each time', async () => {
  let fail = false;
  const { b, ask, clock, look } = book(() =>
    fail ? { error: 'No answer' } : { windows: [window(40, START + HOUR)] },
  );
  await look();
  fail = true;
  clock.now += FRESH_MS;
  expect(await look()).toBe(40);
  expect(b.note('claude', null).error).toBe('No answer');
  clock.now += 4 * 60_000;
  await look();
  expect(ask).toHaveBeenCalledTimes(2);
  clock.now += 60_000;
  await look();
  expect(ask).toHaveBeenCalledTimes(3);
  clock.now += 9 * 60_000;
  await look();
  expect(ask).toHaveBeenCalledTimes(3);
});

it('asks a tool that gave nothing again soon, but never more often than one that works', async () => {
  const { b, clock, look } = book(() => ({ error: 'Nothing this time', soon: true }));
  const waits = [];
  for (let i = 0; i < 5; i++) {
    await look();
    const { nextAt } = b.note('claude', null);
    waits.push((nextAt - clock.now) / 60_000);
    clock.now = nextAt;
  }
  expect(waits).toEqual([1, 2, 4, 4, 4]);
});

it('reads the credits of Grok, or its spending, and knows an account without either', () => {
  const currentPeriod = { type: 'USAGE_PERIOD_TYPE_WEEKLY', end: '2027-01-02T20:14:53+00:00' };
  expect(grokWindows({ config: { creditUsagePercent: 54, currentPeriod } })).toEqual([
    {
      label: 'Weekly',
      windowMinutes: 10_080,
      usedPercent: 54,
      resetsAt: '2027-01-02T20:14:53.000Z',
    },
  ]);
  expect(
    grokWindows({ config: { onDemandCap: { val: 20 }, onDemandUsed: { val: 5 }, currentPeriod } }),
  ).toMatchObject([{ label: 'On-demand', usedPercent: 25 }]);
  expect(grokWindows({ config: { onDemandCap: { val: 0 }, currentPeriod } })).toEqual([]);
  expect(grokWindows(null)).toEqual([]);
});

it('never signs in to Grok to ask, and stops Antigravity when it wants a sign-in', () => {
  const sent: object[] = [];
  const grok = PROBES.grok!;
  expect(grok.read({ id: 1, result: {} }, (m) => sent.push(m))).toBeNull();
  expect(JSON.stringify([...grok.hello, ...sent])).not.toContain('authenticate');
  expect(sent).toMatchObject([{ method: '_x.ai/billing' }]);
  const agy = PROBES.antigravity!;
  expect(agy.stop!('Authentication required. Open https://example.com')).toBe('Not logged in');
  expect(agy.stop!('Your account is not eligible for Antigravity.')).toBe(GOOGLE_VERIFICATION);
  expect(agy.stop!('{"status":')).toBeNull();
  const bucket = {
    window: '5h',
    remaining_fraction: 0.63,
    description: 'x',
    reset_time: '2026-12-27T12:00:00Z',
  };
  const data = { groups: [{ name: 'Gemini Models', buckets: [bucket] }] };
  expect(
    agy.whole!(JSON.stringify({ status: 'SUCCESS', command: { name: 'usage', data } })),
  ).toMatchObject({ windows: [{ label: '5-hour', usedPercent: 37 }] });
  expect(agy.whole!('nothing')).toMatchObject({ error: expect.any(String) });
});

it('keeps a Google refusal through a timeout, separately for each login, until it answers', async () => {
  let clock = START;
  const ask = vi
    .fn()
    .mockResolvedValueOnce({ windows: [window(25, null)] })
    .mockResolvedValueOnce({ error: GOOGLE_VERIFICATION })
    .mockResolvedValueOnce({ error: 'Timed out', soon: true })
    .mockResolvedValueOnce({ windows: [window(0, null)] });
  const b = new UsageBook(ask, { load: () => ({}), save: () => undefined }, () => clock);
  const read = () => b.refresh('antigravity', 2);
  const first = read();
  expect(b.pending('antigravity', 2)).toBe(true);
  await first;
  expect(b.pending('antigravity', 2)).toBe(false);
  clock += 60_000;
  expect((await read()).limits).toBeNull();
  expect(b.needsVerification('antigravity', null)).toBe(false);
  expect(b.needsVerification('antigravity', 2)).toBe(true);
  await read();
  expect(ask).toHaveBeenCalledTimes(2);
  clock += 60_000;
  await read();
  expect(b.needsVerification('antigravity', 2)).toBe(true);
  clock += 120_000;
  expect((await read()).limits?.windows[0]?.usedPercent).toBe(0);
  expect(b.needsVerification('antigravity', 2)).toBe(false);
});

it('ignores stale in-flight reads after reset and keeps failure backoff on manual refresh', async () => {
  let resolveAsk!: (v: { windows: UsageWindow[] }) => void;
  const clock = { now: START };
  let fail = false;
  const ask = vi.fn(
    () =>
      new Promise<{ windows: UsageWindow[] } | { error: string }>((resolve) => {
        if (fail) resolve({ error: 'rate limited' });
        else resolveAsk = resolve;
      }),
  );
  const b = new UsageBook(ask, { load: () => ({}), save: () => undefined }, () => clock.now);
  b.start();
  b.get('claude', 1);
  await vi.waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
  b.reset('claude', 1);
  resolveAsk({ windows: [window(99, START + HOUR)] });
  await new Promise((r) => setTimeout(r, 20));
  expect(b.get('claude', 1)).toBeNull();

  // Manual refresh does not bypass backoff after a failure.
  fail = true;
  clock.now += FRESH_MS;
  await b.refresh('claude', 2);
  expect(b.note('claude', 2).failures).toBe(1);
  const callsAfterFail = ask.mock.calls.length;
  await b.refresh('claude', 2);
  expect(ask.mock.calls.length).toBe(callsAfterFail);
});

it('decodes Codex creditsAvailable from rateLimits', () => {
  const sent: object[] = [];
  const codex = PROBES.codex!;
  expect(codex.read({ id: 1, result: {} }, (m) => sent.push(m))).toBeNull();
  const ans = codex.read(
    {
      id: 2,
      result: {
        rateLimits: {
          planType: 'free',
          primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: 1800000000 },
          credits: { hasCredits: true, unlimited: false, balance: 5 },
        },
      },
    },
    (m) => sent.push(m),
  );
  expect(ans).toMatchObject({
    accountPlan: 'Free',
    creditsAvailable: true,
    windows: [{ usedPercent: 100 }],
  });
});

it('drops stale #0 keys loaded from saved usage notes', () => {
  const b = new UsageBook(
    async () => ({ windows: [] }),
    {
      load: () => ({
        'codex#0': {
          limits: null,
          error: 'Account not found.',
          failures: 1,
          triedAt: 1,
          nextAt: 2,
        },
        'codex#': {
          limits: {
            providerId: 'codex',
            asOf: new Date(START).toISOString(),
            source: 'test',
            windows: [window(25, START + HOUR)],
          },
          error: null,
          failures: 0,
          triedAt: START,
          nextAt: START + FRESH_MS,
        },
      }),
      save: () => undefined,
    },
    () => START,
  );
  expect(b.note('codex', 0).error).toBeNull();
  expect(b.get('codex', null)?.windows[0]?.usedPercent).toBe(25);
});
