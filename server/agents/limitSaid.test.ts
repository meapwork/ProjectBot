import { expect, it } from 'vitest';
import { limitSaid, resetsIn } from './limitSaid.js';

const SAID =
  'Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 25h44m54s.';

it('takes a limit as the last words of an answer for what it is', () => {
  expect(limitSaid(`⚠ ${SAID}`)).toEqual({ before: '', text: SAID });
  expect(limitSaid(`I read the file.\n\n⚠ ${SAID}\n`)).toEqual({
    before: 'I read the file.',
    text: SAID,
  });
  const thirdParty =
    '5-hour third-party usage limit reached. Switch to Gemini models or wait for your limit to reset. Resets in 2h15m47s.';
  expect(limitSaid(`⚠ ${thirdParty}`)).toEqual({ before: '', text: thirdParty });
  expect(resetsIn(thirdParty, 0)).toBe('1970-01-01T02:15:47.000Z');
});

it('leaves an answer alone that only speaks of one', () => {
  for (const answer of [
    SAID,
    `The log says "⚠ ${SAID}"`,
    `⚠ ${SAID}\n\nThat is what the log says.`,
    '⚠ This changes the database.',
  ])
    expect(limitSaid(answer)).toBeNull();
});

it('reads when it is over', () => {
  expect(resetsIn(SAID, 0)).toBe('1970-01-02T01:44:54.000Z');
  expect(resetsIn('Resets in 33m38s.', 0)).toBe('1970-01-01T00:33:38.000Z');
  expect(resetsIn('It resets in the morning')).toBeNull();
});
