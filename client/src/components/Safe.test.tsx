// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { isOldCode, Safe } from './Safe';

let broken = true;
function Part() {
  if (broken) throw new Error('no such value');
  return <p>Drawn</p>;
}
beforeEach(() => {
  broken = true;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('keeps what is around a part that fails, and tries again', () => {
  render(
    <>
      <nav>Menu</nav>
      <Safe>
        <Part />
      </Safe>
    </>,
  );
  expect(screen.getByText('Menu')).toBeTruthy();
  expect(screen.getByRole('alert').textContent).toContain('no such value');
  broken = false;
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(screen.getByText('Drawn')).toBeTruthy();
});

it('starts anew when something else is shown', () => {
  const view = render(
    <Safe at="a">
      <Part />
    </Safe>,
  );
  broken = false;
  view.rerender(
    <Safe at="a">
      <Part />
    </Safe>,
  );
  expect(screen.queryByText('Drawn')).toBeNull();
  view.rerender(
    <Safe at="b">
      <Part />
    </Safe>,
  );
  expect(screen.getByText('Drawn')).toBeTruthy();
});

it('knows code that is gone from a fault, in the words of three browsers', () => {
  for (const words of [
    'Failed to fetch dynamically imported module: http://x/assets/a.js',
    'error loading dynamically imported module: http://x/assets/a.js',
    'Importing a module script failed.',
  ])
    expect(isOldCode(new TypeError(words))).toBe(true);
  expect(isOldCode(new TypeError('Failed to fetch'))).toBe(false);
});
