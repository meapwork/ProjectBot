// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ConfirmDelete } from './ConfirmDelete';

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
});
afterEach(cleanup);

it('stays open with the reason when it was refused, and closes when it worked', async () => {
  const remove = vi
    .fn()
    .mockRejectedValueOnce(new Error('Forge still uses it'))
    .mockResolvedValue(0);
  render(<ConfirmDelete label="Remove" heading="Remove it?" message="All." onConfirm={remove} />);
  fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
  fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
  expect((await screen.findByRole('alert')).textContent).toBe('Forge still uses it');
  fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.queryByText('Forge still uses it')).toBeNull();
});
