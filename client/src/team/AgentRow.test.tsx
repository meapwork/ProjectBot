// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { TeamAgent, TeamThread } from '../../../shared/team';
import { AgentRow } from './AgentRow';

afterEach(cleanup);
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
