// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { forgetKept, useKept } from './useKept';

afterEach(() => {
  cleanup();
  forgetKept();
});
const open = () =>
  renderHook(({ key }) => useKept<string[]>(key), { initialProps: { key: 'thread 1' } });

it('shows a chat at once when it was seen before, and never the words of another', () => {
  const { result, rerender } = open();
  expect(result.current[0]).toBeNull();
  act(() => result.current[1](['one']));
  expect(result.current[0]).toEqual(['one']);
  const late = result.current[1];

  rerender({ key: 'thread 2' });
  expect(result.current[0]).toBeNull();
  act(() => result.current[1](['two']));
  // The answer for the chat that was left comes last.
  act(() => late(['one', 'more']));
  expect(result.current[0]).toEqual(['two']);

  rerender({ key: 'thread 1' });
  expect(result.current[0]).toEqual(['one', 'more']);
});

it('is still there after the view was closed, and drops the ones not seen for longest', () => {
  const first = open();
  act(() => first.result.current[1](['one']));
  first.unmount();
  const again = open();
  expect(again.result.current[0]).toEqual(['one']);
  for (let i = 0; i < 60; i++) {
    again.rerender({ key: `other ${i}` });
    act(() => again.result.current[1]([]));
  }
  again.rerender({ key: 'thread 1' });
  expect(again.result.current[0]).toBeNull();
});
