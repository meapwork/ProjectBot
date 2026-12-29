// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { TeamAgent } from '../../../shared/team';
import { teamApi } from './teamApi';
import { VaultPanel } from './VaultPanel';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('shows counted filter pills, switches sections, and filters sign-ins and keys live', async () => {
  vi.spyOn(teamApi, 'vault').mockResolvedValue([
    {
      id: 1,
      projectId: 1,
      name: 'GitHub Login',
      origin: 'https://github.com',
      username: 'octocat',
      codes: false,
      hint: '',
      ask: false,
      usedBy: 'all',
      lastUse: null,
    },
    {
      id: 2,
      projectId: 1,
      name: 'Docs Site',
      origin: 'https://docs.example.org',
      username: 'reader',
      codes: false,
      hint: '',
      ask: true,
      usedBy: [1],
      lastUse: null,
    },
  ]);
  vi.spyOn(teamApi, 'vaultKeys').mockResolvedValue([
    {
      id: 10,
      projectId: 1,
      name: 'Search API',
      hint: '',
      variable: 'SEARCH_API_KEY',
      usedBy: 'all',
    },
  ]);
  vi.spyOn(teamApi, 'lent').mockResolvedValue([]);
  vi.spyOn(teamApi, 'browsers').mockResolvedValue([]);

  const agents = [{ id: 1, name: 'Atlas' } as TeamAgent];
  render(<VaultPanel projectId={1} agents={agents} />);

  const allPill = await screen.findByRole('button', { name: 'All 3' });
  expect(allPill.getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('button', { name: 'Sign-ins 2' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Keys 1' })).toBeTruthy();
  expect(screen.getByText('GitHub Login')).toBeTruthy();
  expect(screen.getByText('Search API')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Keys 1' }));
  expect(screen.queryByText('GitHub Login')).toBeNull();
  expect(screen.getByText('Search API')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'All 3' }));
  const search = screen.getByRole('searchbox', { name: 'Search vault' });
  fireEvent.change(search, { target: { value: 'octocat' } });
  expect(screen.getByText('GitHub Login')).toBeTruthy();
  expect(screen.queryByText('Docs Site')).toBeNull();
  expect(screen.queryByText('Search API')).toBeNull();

  fireEvent.change(search, { target: { value: 'SEARCH_API' } });
  expect(screen.queryByText('GitHub Login')).toBeNull();
  expect(screen.getByText('Search API')).toBeTruthy();

  fireEvent.change(search, { target: { value: 'nonexistent-item' } });
  expect(await screen.findByText(/No sign-ins or keys match/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
  await waitFor(() => expect(screen.getByText('GitHub Login')).toBeTruthy());
});
