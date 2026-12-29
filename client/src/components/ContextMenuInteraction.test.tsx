// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ContextMenu } from './ContextMenu';
afterEach(cleanup);
it('keeps its trigger available for toggling and restores focus after keyboard dismissal', () => {
  const anchor = document.createElement('button');
  document.body.append(anchor);
  const close = vi.fn();
  const { unmount, container } = render(
    <ContextMenu
      x={10}
      y={10}
      anchor={anchor}
      label="App actions"
      items={[{ command: 'open', label: 'Open' }]}
      onPick={vi.fn()}
      onClose={close}
    />,
  );
  expect(document.activeElement).toBe(screen.getByRole('menuitem'));
  expect(container.querySelector('[role="menu"]')).toBeNull();
  expect(screen.getByRole('menu').parentElement).toBe(document.body);
  fireEvent.pointerDown(anchor);
  expect(close).not.toHaveBeenCalled();
  fireEvent.keyDown(screen.getByRole('menuitem'), { key: 'Escape' });
  expect(close).toHaveBeenCalledOnce();
  unmount();
  expect(document.activeElement).toBe(anchor);
  anchor.remove();
});

it('takes the focus only once it can be seen, or a browser would refuse it', () => {
  const seen: string[] = [];
  const focus = vi.spyOn(HTMLButtonElement.prototype, 'focus').mockImplementation(() => {
    seen.push(screen.getByRole('menu', { hidden: true }).style.visibility);
  });
  render(
    <ContextMenu
      x={10}
      y={10}
      label="App actions"
      items={[{ command: 'open', label: 'Open' }]}
      onPick={vi.fn()}
      onClose={vi.fn()}
    />,
  );
  focus.mockRestore();
  expect(seen).toEqual(['']);
});

it('stays open for an item that says so, and never loses the keyboard', () => {
  const anchor = document.createElement('button');
  document.body.append(anchor);
  const pick = vi.fn();
  const menu = (disabled: boolean) => (
    <ContextMenu
      x={10}
      y={10}
      anchor={anchor}
      label="Place"
      items={[
        { command: 'back', label: 'Back', stays: true },
        { command: 'up', label: 'Move up', stays: true, disabled },
        { command: 'pin', label: 'Pin' },
      ]}
      onPick={pick}
      onClose={vi.fn()}
    />
  );
  const { rerender } = render(menu(false));
  const up = screen.getByRole('menuitem', { name: 'Move up' });
  up.focus();
  fireEvent.click(up);
  expect(pick).toHaveBeenLastCalledWith('up');
  rerender(menu(false));
  expect(document.activeElement).toBe(up);
  // It is at the top now.
  rerender(menu(true));
  expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Back' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Pin' }));
  expect(document.activeElement).toBe(anchor);
  anchor.remove();
});

it('renders icons, subtitles, trailing elements and danger state while keeping accessible names', () => {
  render(
    <ContextMenu
      x={10}
      y={10}
      label="Bot actions"
      items={[
        {
          command: 'edit',
          label: 'Edit Atlas',
          sub: 'Name, instructions and model',
          icon: <svg data-testid="edit-icon" />,
          end: <span>&gt;</span>,
        },
        {
          command: 'delete',
          label: 'Delete Atlas',
          icon: <svg data-testid="delete-icon" />,
          danger: true,
        },
      ]}
      onPick={vi.fn()}
      onClose={vi.fn()}
    />,
  );
  const edit = screen.getByRole('menuitem', { name: 'Edit Atlas' });
  expect(edit.classList.contains('has-sub')).toBe(true);
  expect(edit.querySelector('.ctx-menu-icon [data-testid="edit-icon"]')).not.toBeNull();
  expect(edit.textContent).toContain('Name, instructions and model');
  const del = screen.getByRole('menuitem', { name: 'Delete Atlas' });
  expect(del.classList.contains('is-danger')).toBe(true);
  expect(del.querySelector('.ctx-menu-icon [data-testid="delete-icon"]')).not.toBeNull();
});
