// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import type { ProjectTeam } from '../../../shared/team';
import { BotsPage } from './BotsPage';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Where() {
  const { pathname, search } = useLocation();
  return <output>{pathname + search}</output>;
}

it('lists bots by project and opens the conversation beside them', async () => {
  const thread = { id: 7, agentId: 2, title: 'Main', main: true, archived: false, sessionId: null };
  const quiet = {
    target: null,
    onBackup: null,
    context: null,
    compacting: false,
    state: 'idle',
    asks: [],
    live: '',
  };
  const teams = [
    {
      projectId: 3,
      projectName: 'Shop',
      rooms: [],
      agents: [
        {
          id: 2,
          projectId: 3,
          name: 'Atlas',
          title: 'Lead',
          instructions: 'Plans',
          targets: [{ providerId: 'claude', model: null, reasoningEffort: null, accountId: null }],
          threads: [{ ...thread, ...quiet, queued: 0, waitingFor: [], unread: 1, last: null }],
        },
      ],
    },
  ] as unknown as ProjectTeam[];
  vi.stubGlobal(
    'fetch',
    async (url: string) =>
      new Response(
        JSON.stringify(
          url.endsWith('/team')
            ? teams
            : url.includes('/agents/models/')
              ? { models: [], asOf: null, error: null }
              : [],
        ),
        { status: 200 },
      ),
  );
  render(
    <MemoryRouter initialEntries={['/bots']}>
      <BotsPage />
      <Where />
    </MemoryRouter>,
  );
  expect(await screen.findByRole('region', { name: 'Shop' })).toBeTruthy();
  fireEvent.click(screen.getAllByRole('button', { name: /^Atlas/ })[0]!);
  expect(screen.getByRole('status').textContent).toBe('/bots?chat=7');
});
