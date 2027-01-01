// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { TeamThread } from '../../../shared/team';
import { PageCard } from './Conversation';

afterEach(() => {
  cleanup();
});

const emptyPage: NonNullable<TeamThread['browser']> = {
  title: '',
  url: '',
  control: 'bot',
  asked: null,
  wantsSignIn: false,
  signIn: null,
  press: null,
  mark: null,
};

it('shows fallback text when a browser tab has no title or url yet', () => {
  render(
    <PageCard
      threadId={1}
      name="Forge"
      page={emptyPage}
      browsing={false}
      onOpen={vi.fn()}
      onSaveSignIn={vi.fn()}
      act={async (action) => void (await action())}
    />,
  );
  expect(screen.getByText('Browser')).toBeTruthy();
  expect(screen.getByText('Opening a page…')).toBeTruthy();
  expect(screen.getByRole('button', { name: /Watch/ })).toBeTruthy();
});

it('shows the page title and url when present', () => {
  render(
    <PageCard
      threadId={1}
      name="Forge"
      page={{ ...emptyPage, title: 'TiệmNet', url: 'https://tiemnet.pro/en' }}
      browsing={false}
      onOpen={vi.fn()}
      onSaveSignIn={vi.fn()}
      act={async (action) => void (await action())}
    />,
  );
  expect(screen.getByText('TiệmNet')).toBeTruthy();
  expect(screen.getByText('https://tiemnet.pro/en')).toBeTruthy();
});
