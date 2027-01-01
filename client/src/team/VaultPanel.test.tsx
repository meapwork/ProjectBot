// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { TeamAgent, TeamThread } from '../../../shared/team';
import { teamApi } from './teamApi';
import { KeyAskCard, VaultPanel } from './VaultPanel';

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

it('keeps the Vault title, filter chips, and search together in one sticky header and scrolls back to top on filter changes', async () => {
  vi.spyOn(teamApi, 'vault').mockResolvedValue([]);
  vi.spyOn(teamApi, 'vaultKeys').mockResolvedValue([]);
  vi.spyOn(teamApi, 'lent').mockResolvedValue([]);
  vi.spyOn(teamApi, 'browsers').mockResolvedValue([]);

  const { container } = render(
    <div className="team-specialists">
      <VaultPanel projectId={1} agents={[]} />
    </div>,
  );
  const head = container.querySelector('header.team-sticky-head');
  expect(head).toBeTruthy();
  expect(head!.querySelector('h1')?.textContent).toBe('Vault');
  expect(head!.querySelector('[aria-label="Filter vault"]')).toBeTruthy();
  expect(head!.querySelector('input[aria-label="Search vault"]')).toBeTruthy();

  const scroller = container.querySelector('.team-specialists') as HTMLElement;
  const scrollTo = vi.fn();
  scroller.scrollTo = scrollTo;
  Object.defineProperty(scroller, 'scrollTop', { value: 240, configurable: true });

  fireEvent.click(await screen.findByRole('button', { name: /Keys/ }));
  expect(scrollTo).toHaveBeenCalledWith({ top: 0 });
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search vault' }), {
    target: { value: 'api' },
  });
  expect(scrollTo).toHaveBeenCalledTimes(2);
});

it('fills the form with what a bot asks for, and tells the bot once the key is saved', async () => {
  const agents = [
    { id: 1, name: 'Atlas', projectId: 7 },
    { id: 2, name: 'Iris', projectId: 7 },
  ] as TeamAgent[];
  const keyAsk = { name: 'Weather', variable: 'WEATHER_API_KEY', why: 'To read the forecast' };
  const other = { id: 5, projectId: 7, name: 'Old weather', hint: '', variable: 'WEATHER_API_KEY' };
  const list = vi.spyOn(teamApi, 'vaultKeys').mockResolvedValue([]);
  const save = vi.spyOn(teamApi, 'saveVaultKey').mockResolvedValue({ ...other, usedBy: [1] });
  const told = vi.spyOn(teamApi, 'keyAskSaved').mockResolvedValue(undefined);
  HTMLDialogElement.prototype.showModal ??= vi.fn();
  HTMLDialogElement.prototype.close ??= vi.fn();
  const act = async (go: () => Promise<unknown>) => void (await go());
  const card = () =>
    render(
      <KeyAskCard
        thread={{ id: 3, keyAsk } as TeamThread}
        agent={agents[0]!}
        agents={agents}
        act={act}
      />,
    );
  card();
  expect(screen.getByText('To read the forecast')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Add key' }));
  const value = await screen.findByLabelText('Key');
  expect((screen.getByLabelText('Environment variable') as HTMLInputElement).readOnly).toBe(true);
  fireEvent.change(value, { target: { value: 'made-up-value' } });
  fireEvent.submit(value.closest('form')!);
  await waitFor(() => expect(told).toHaveBeenCalledWith(3));
  expect(save.mock.calls[0]).toMatchObject([
    7,
    null,
    { name: 'Weather', variable: 'WEATHER_API_KEY', value: 'made-up-value', usedBy: [1] },
  ]);
  cleanup();
  // One that other bots have is opened, with this bot added to them.
  list.mockResolvedValue([{ ...other, usedBy: [2] }]);
  card();
  fireEvent.click(screen.getByRole('button', { name: 'Add key' }));
  fireEvent.submit((await screen.findByLabelText('Key')).closest('form')!);
  await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
  expect(save.mock.calls[1]).toMatchObject([7, 5, { name: 'Old weather', usedBy: [2, 1] }]);
});
