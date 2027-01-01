// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { NO_CHOICE, StartOn } from './StartOn';

const logins = vi.hoisted(() => ({ list: [] as unknown[] }));
vi.mock('./useModels', async (original) => ({
  ...(await original<object>()),
  useModels: () => ({ models: [{ id: 'haiku', label: 'Haiku' }], error: null }),
}));
vi.mock('./useAccounts', async (original) => ({
  ...(await original<object>()),
  useAccounts: () => logins.list,
}));
afterEach(cleanup);

it('offers models, and logins only when there are several', () => {
  const onChange = vi.fn();
  const { rerender } = render(
    <StartOn providerId="claude" choice={NO_CHOICE} onChange={onChange} />,
  );
  expect(screen.queryByRole('button', { name: /Login/ })).toBeNull();
  expect(screen.getByRole('button', { name: 'Model' }).textContent).toContain('Choose a model');
  fireEvent.click(screen.getByRole('button', { name: /Model/ }));
  expect(screen.queryByRole('option', { name: /default/i })).toBeNull();
  fireEvent.click(screen.getByRole('option', { name: /Haiku/ }));
  expect(onChange).toHaveBeenCalledWith({ model: 'haiku', accountId: null });
  logins.list = [
    {
      providerId: 'claude',
      pool: true,
      accounts: [
        { id: null, label: 'x' },
        { id: 4, label: 'Studio' },
      ],
    },
  ];
  rerender(<StartOn providerId="claude" choice={NO_CHOICE} onChange={onChange} />);
  fireEvent.click(screen.getByRole('button', { name: /Login/ }));
  fireEvent.click(screen.getByRole('option', { name: /Studio/ }));
  expect(onChange).toHaveBeenLastCalledWith({ model: null, accountId: 4 });
});
