// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Did } from './Did';
import { teamApi } from './teamApi';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const open = () => {
  const list = screen.getByRole<HTMLDetailsElement>('group');
  list.open = true;
  fireEvent(list, new Event('toggle'));
};

it('says how much was done, and asks for the steps only when opened', async () => {
  const ask = vi.spyOn(teamApi, 'steps').mockResolvedValue([
    { label: 'npm test', failed: true, error: 'No space left' },
    { label: 'Read a.ts', failed: false, error: null },
  ]);
  const { rerender } = render(<Did did={{ id: 7, count: 2, failed: 1 }} />);
  expect(screen.getByText('2 steps').textContent).toBe('2 steps1 failed');
  expect(ask).not.toHaveBeenCalled();
  open();
  expect(await screen.findByText('No space left')).toBeTruthy();
  expect(screen.getAllByText('Failed')).toHaveLength(1);
  open();
  expect(ask).toHaveBeenCalledExactlyOnceWith(7);
  rerender(<Did did={{ id: 7, count: 3, failed: 1 }} />);
  open();
  expect(ask).toHaveBeenCalledTimes(2);
});

it('says why when they cannot be had, and is not there without any', async () => {
  vi.spyOn(teamApi, 'steps').mockRejectedValue(new Error('Not running'));
  const { container, rerender } = render(<Did did={undefined} />);
  expect(container.textContent).toBe('');
  rerender(<Did did={{ id: 7, count: 1, failed: 0 }} />);
  expect(screen.getByText('1 step')).toBeTruthy();
  open();
  expect((await screen.findByRole('alert')).textContent).toBe('Not running');
});
