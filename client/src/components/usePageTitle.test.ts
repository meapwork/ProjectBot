// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { usePageTitle } from './usePageTitle';

afterEach(cleanup);

it('names the tab after the page, and lets go of it', () => {
  const { rerender, unmount } = renderHook(({ name }) => usePageTitle(name, 'Bots'), {
    initialProps: { name: undefined as string | undefined },
  });
  expect(document.title).toBe('Bots · ProjectBot');
  rerender({ name: 'garden' });
  expect(document.title).toBe('garden · Bots · ProjectBot');
  unmount();
  expect(document.title).toBe('ProjectBot');
});
