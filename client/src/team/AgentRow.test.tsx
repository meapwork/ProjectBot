// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { TeamAgent, TeamThread } from '../../../shared/team';
import { AgentRow } from './AgentRow';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
const thread = (id: number, over: Partial<TeamThread>) =>
  ({
    id,
    title: 'x',
    state: 'idle',
    unread: 0,
    waitingFor: [],
    asks: [],
    last: null,
    ...over,
  }) as TeamThread;

it('opens the thread that needs the owner before one with something new', () => {
  const agent = {
    id: 1,
    name: 'Forge',
    title: '',
    targets: [{ providerId: 'claude' }],
    threads: [thread(1, {}), thread(2, { unread: 3 }), thread(3, { state: 'needs-you' })],
  } as TeamAgent;
  const onOpen = vi.fn();
  const { rerender } = render(<AgentRow agent={agent} current={false} onOpen={onOpen} />);
  fireEvent.click(screen.getByRole('button'));
  // Already there: then on to what is new.
  rerender(<AgentRow agent={agent} current reading={3} onOpen={onOpen} />);
  fireEvent.click(screen.getByRole('button'));
  expect(onOpen.mock.calls).toEqual([[3], [2]]);
});

it('shows the live step detail instead of a plain Working while a bot works', () => {
  vi.useFakeTimers();
  const agent = {
    id: 1,
    name: 'Designer',
    title: '',
    targets: [{ providerId: 'codex' }],
    threads: [
      thread(1, {
        state: 'working',
        progress: {
          count: 18,
          startedAt: new Date(Date.now() - 82_000).toISOString(),
          recent: [
            { action: 'Using a connected tool', status: 'started', detail: 'private argument' },
          ],
        },
      }),
    ],
  } as TeamAgent;
  render(<AgentRow agent={agent} current={false} onOpen={vi.fn()} />);
  expect(screen.getByText('Using a connected tool')).toBeTruthy();
  expect(screen.getByText('18 steps · 1m 22s')).toBeTruthy();
  expect(screen.queryByText(/private argument/)).toBeNull();
  act(() => vi.advanceTimersByTime(2000));
  expect(screen.getByText('18 steps · 1m 24s')).toBeTruthy();
});

it('keeps writing, waiting and failed actions distinct from a question', () => {
  const row = (over: Partial<TeamThread>) => (
    <AgentRow
      agent={
        {
          name: 'Poppy',
          id: 9,
          targets: [{ providerId: 'codex' }],
          threads: [thread(1, { state: 'working', ...over })],
        } as TeamAgent
      }
      current={false}
      onOpen={vi.fn()}
    />
  );
  const { rerender } = render(row({}));
  expect(screen.getByText('Waiting for a response')).toBeTruthy();
  rerender(row({ live: 'Some draft' }));
  expect(screen.getByText('Writing a reply')).toBeTruthy();
  rerender(row({ progress: { count: 1, recent: [{ action: 'Using a tool', status: 'failed' }] } }));
  expect(screen.getByText('A tool step failed')).toBeTruthy();
  expect(screen.getByText('1 step')).toBeTruthy();
  rerender(row({ state: 'needs-you', terminal: true }));
  expect(screen.getByText(/Needs you/)).toBeTruthy();
  expect(screen.queryByText('1 step')).toBeNull();
});

it('follows the running provider through failover and recovery without following an unread shortcut', () => {
  const first = { providerId: 'claude', model: 'one', accountId: null, reasoningEffort: null };
  const backup = { ...first, providerId: 'codex' };
  const side = { ...first, providerId: 'grok' };
  function row(main: Partial<TeamThread>, other: Partial<TeamThread>, reading?: number) {
    const agent = {
      id: 1,
      name: 'Scout',
      targets: [first, backup],
      threads: [
        thread(1, { main: true, ...main }),
        thread(2, { unread: 1, ownModel: side, ...other }),
        thread(3, { archived: true, state: 'working', target: side }),
      ],
    } as TeamAgent;
    return <AgentRow agent={agent} current={!!reading} reading={reading} onOpen={vi.fn()} />;
  }
  const working = { state: 'working' as const, target: backup };
  const { rerender } = render(row(working, {}));
  expect(screen.getByTitle('Runs on Codex')).toBeTruthy();
  rerender(row({ target: backup, onBackup: { reason: 'Limit', until: null } }, {}, 1));
  expect(screen.getByTitle('Runs on Codex')).toBeTruthy();
  rerender(row({ target: first }, {}, 1));
  expect(screen.getByTitle('Runs on Claude Code')).toBeTruthy();
  rerender(row({}, { target: null }, 2));
  expect(screen.getByTitle('Runs on Grok')).toBeTruthy();
  rerender(row(working, { state: 'working', target: side }, 2));
  expect(screen.getByTitle('Runs on Grok')).toBeTruthy();
  rerender(row({ target: null }, {}, 1));
  expect(screen.getByTitle('Runs on Claude Code')).toBeTruthy();
});
