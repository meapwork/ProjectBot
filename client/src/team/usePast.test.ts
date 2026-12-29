// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { MemoryRouter, useNavigate } from 'react-router';
import { afterEach, expect, it } from 'vitest';
import { usePast } from './usePast';

afterEach(cleanup);
const wrapper = ({ children }: { children: ReactNode }) =>
  createElement(MemoryRouter, null, children);
const box = (height: number, ids: number[]) => {
  const el = document.createElement('div');
  Object.defineProperty(el, 'scrollHeight', { value: height });
  el.scrollTo = ((o: ScrollToOptions) => (el.scrollTop = o.top!)) as typeof el.scrollTo;
  for (const id of ids) {
    const said = document.createElement('div');
    said.dataset.message = String(id);
    el.append(said);
  }
  return el;
};

it('asks for enough to show a found message, marks it once and then leaves the owner alone', () => {
  const { result, rerender } = renderHook(({ find }) => usePast(find, 1), {
    initialProps: { find: 31 as number | null },
    wrapper,
  });
  expect(result.current).toMatchObject({ from: 31, more: 20 });
  // Not loaded yet.
  expect(result.current.place(box(100, [900]), 900)).toBe(false);
  const el = box(100, [31, 32]);
  expect(result.current.place(el, 31)).toBe(true);
  expect(el.querySelector('.is-found')?.getAttribute('data-message')).toBe('31');
  expect(result.current.place(el, 31)).toBe(false);
  rerender({ find: 12 });
  expect(result.current.from).toBe(12);
});

it('goes to the same message again with every click on Show in chat, and only then', () => {
  const { result } = renderHook(() => ({ go: useNavigate(), past: usePast(31, 1) }), { wrapper });
  const el = box(100, [31]);
  expect(result.current.past.place(el, 31)).toBe(true);
  for (let i = 0; i < 2; i++) {
    act(() => void result.current.go('/', { state: { jump: true } }));
    expect(result.current.past.place(el, 31)).toBe(true);
    expect(result.current.past.place(el, 31)).toBe(false);
  }
  act(() => void result.current.go('/'));
  expect(result.current.past.place(el, 31)).toBe(false);
});

it('keeps the place on the screen when earlier messages come in above', () => {
  const { result } = renderHook(() => usePast(null, 1), { wrapper });
  expect(result.current.from).toBeNull();
  act(() => result.current.earlier(500, 1000));
  expect(result.current).toMatchObject({ from: 500, more: 200 });
  const el = box(3000, []);
  el.scrollTop = 40;
  expect(result.current.place(el, 500)).toBe(false);
  expect(result.current.place(el, 300)).toBe(true);
  expect(el.scrollTop).toBe(2040);
});
