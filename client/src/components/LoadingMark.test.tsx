// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { LoadingMark } from './LoadingMark';

it('reuses the masthead robot and leaves the announcement to the status caption', () => {
  const { container, rerender } = render(<LoadingMark />);
  const logo = container.querySelector('img')!;
  expect(logo.getAttribute('src')).toBe('/favicon.svg');
  expect(logo.getAttribute('alt')).toBe('');
  expect(logo.getAttribute('aria-hidden')).toBe('true');
  expect([logo.width, logo.height]).toEqual([56, 56]);
  rerender(<LoadingMark size={40} />);
  expect([logo.width, logo.height]).toEqual([40, 40]);
});
