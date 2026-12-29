import { expect, it } from 'vitest';
import { keepSame } from './keepSame';

it('keeps what did not change, down to the parts', () => {
  const was = [
    { id: 1, files: ['a'] },
    { id: 2, files: ['b'], note: null },
  ];
  const again = structuredClone(was);
  expect(keepSame(was, again)).toBe(was);
  const next = [...structuredClone(was), { id: 3, files: [] }];
  next[1]!.files.push('c');
  const kept = keepSame(was, structuredClone(next));
  expect(kept).toEqual(next);
  expect(kept[0]).toBe(was[0]);
  expect(kept[1]).not.toBe(was[1]);
});

it('notices what is gone, new or of another kind', () => {
  for (const [was, now] of [
    [{ a: 1, b: 2 }, { a: 1 }],
    [{ a: 1 }, { a: 1, b: undefined }],
    [{ a: undefined }, { b: undefined }],
    [[1, 2], [1]],
    [[], {}],
    [null, { a: 1 }],
    [{ a: 1 }, null],
  ])
    expect(keepSame(was, now)).toBe(now);
});
