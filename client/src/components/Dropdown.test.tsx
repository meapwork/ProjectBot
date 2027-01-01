// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Dropdown } from './Dropdown';
afterEach(cleanup);
it('can align with the end of a row and stops above the phone navigation', () => {
  render(
    <div className="app-main">
      <Dropdown
        label="Access"
        align="end"
        value="edit"
        onChange={() => {}}
        options={[{ value: 'edit', label: 'Edit files' }]}
      />
    </div>,
  );
  const trigger = screen.getByRole('button', { name: 'Access' });
  const page = trigger.closest('.app-main')!;
  vi.spyOn(page, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 52, 390, 592));
  vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue(new DOMRect(260, 308, 104, 40));
  fireEvent.click(trigger);
  const menu = screen.getByRole('listbox').parentElement!;
  expect(menu.style.right).toBe('0px');
  expect(menu.style.left).toBe('auto');
  expect(menu.style.maxHeight).toBe('284px');
});

it('keeps multi-select open, toggles choices, summarizes and clears them', () => {
  function Filter() {
    const [values, setValues] = useState<string[]>([]);
    return (
      <Dropdown
        label="Agent"
        value="all"
        onChange={() => {}}
        multiple={{ values, allValue: 'all', onChange: setValues }}
        options={[
          { value: 'all', label: 'All agents' },
          { value: 'claude', label: 'Claude' },
          { value: 'codex', label: 'Codex' },
        ]}
      />
    );
  }
  render(<Filter />);
  fireEvent.click(screen.getByRole('button', { name: 'Agent' }));
  fireEvent.click(screen.getByRole('button', { name: 'Claude' }));
  fireEvent.click(screen.getByRole('button', { name: 'Codex' }));
  expect(screen.getByRole('listbox').getAttribute('aria-multiselectable')).toBe('true');
  expect(screen.getByRole('button', { name: 'Agent' }).textContent).toContain('Agent (2)');
  expect(screen.getAllByRole('option', { selected: true })).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: 'Claude' }));
  expect(screen.getAllByRole('option', { selected: true })).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'All agents' }));
  expect(screen.getByRole('button', { name: 'Agent' }).textContent).toContain('All agents');
  // False: the key went no further, so a dialog around the list stays open.
  expect(fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' })).toBe(false);
  expect(screen.queryByRole('listbox')).toBeNull();
});

it('Ctrl+click selects only the clicked item in a multi-select dropdown', () => {
  function Filter() {
    const [values, setValues] = useState<string[]>(['claude', 'codex']);
    return (
      <Dropdown
        label="Agent"
        value="all"
        onChange={() => {}}
        multiple={{ values, allValue: 'all', onChange: setValues }}
        options={[
          { value: 'all', label: 'All agents' },
          { value: 'claude', label: 'Claude' },
          { value: 'codex', label: 'Codex' },
          { value: 'opencode', label: 'OpenCode' },
        ]}
      />
    );
  }
  render(<Filter />);
  fireEvent.click(screen.getByRole('button', { name: 'Agent' }));
  expect(screen.getAllByRole('option', { selected: true })).toHaveLength(2);
  // Ctrl+click on OpenCode should exclusively select OpenCode only
  fireEvent.click(screen.getByRole('button', { name: 'OpenCode' }), { ctrlKey: true });
  expect(screen.getAllByRole('option', { selected: true })).toHaveLength(1);
  expect(screen.getByRole('option', { name: /OpenCode/i }).getAttribute('aria-selected')).toBe(
    'true',
  );
  expect(screen.getByRole('button', { name: 'Agent' }).textContent).toContain('OpenCode');
});

it('searches long lists without changing selection until a result is chosen', () => {
  const options = Array.from({ length: 9 }, (_, index) => ({
    value: String(index),
    label: `Project ${index}`,
  }));
  function Picker() {
    const [value, setValue] = useState('0');
    return <Dropdown label="Project" value={value} options={options} onChange={setValue} />;
  }
  render(<Picker />);
  fireEvent.click(screen.getByRole('button', { name: 'Project' }));
  const search = screen.getByRole('searchbox', { name: 'Search Project' });
  expect(document.activeElement).toBe(search);
  fireEvent.change(search, { target: { value: 'PROJECT 7' } });
  expect(screen.getAllByRole('option')).toHaveLength(1);
  expect(screen.getByRole('button', { name: 'Project' }).textContent).toContain('Project 0');
  fireEvent.keyDown(search, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Project 7' }));
  fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
  expect(screen.queryByRole('listbox')).toBeNull();
  expect(screen.getByRole('button', { name: 'Project' }).textContent).toContain('Project 7');
  fireEvent.click(screen.getByRole('button', { name: 'Project' }));
  expect(screen.getAllByRole('option')).toHaveLength(9);
});

it('keeps empty searches and disabled results from selecting another value', () => {
  render(
    <Dropdown
      label="Project"
      value="a"
      searchable
      onChange={() => {
        throw new Error('Must not select');
      }}
      options={[
        { value: 'a', label: 'Alpha' },
        { value: 'b', label: 'Blocked', disabled: true },
      ]}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Project' }));
  const search = screen.getByRole('searchbox');
  fireEvent.change(search, { target: { value: 'missing' } });
  expect(screen.getByRole('status').textContent).toBe('No matching options');
  fireEvent.keyDown(search, { key: 'Enter' });
  fireEvent.change(search, { target: { value: 'Blocked' } });
  fireEvent.keyDown(search, { key: 'Enter' });
  fireEvent.keyDown(search, { key: 'Escape' });
  expect(screen.queryByRole('listbox')).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Project' }));
});
it('does not focus the search field when a phone dropdown opens', () => {
  const previous = window.matchMedia;
  window.matchMedia = (() => ({ matches: true })) as unknown as typeof window.matchMedia;
  try {
    render(
      <Dropdown
        label="Project"
        value="0"
        onChange={() => {}}
        options={Array.from({ length: 9 }, (_, i) => ({ value: String(i), label: `Project ${i}` }))}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Project' }));
    const search = screen.getByRole('searchbox');
    expect(document.activeElement).not.toBe(search);
    search.focus();
    expect(document.activeElement).toBe(search);
  } finally {
    window.matchMedia = previous;
  }
});

it('keeps the choice when the list opens under a resting mouse', () => {
  render(
    <Dropdown
      label="Column"
      value="a"
      onChange={() => {}}
      options={['a', 'b', 'c'].map((value) => ({ value, label: value }))}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Column' }));
  const last = screen.getByRole('button', { name: 'c' });
  fireEvent.mouseEnter(last);
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'a' }));
  fireEvent.mouseMove(last);
  expect(document.activeElement).toBe(last);
});

it('leaves a dialog only when the dialog has no room for the list', () => {
  const show = vi.fn();
  Object.assign(HTMLElement.prototype, { showPopover: show });
  const real = HTMLElement.prototype.matches;
  const matches = vi.spyOn(HTMLElement.prototype, 'matches');
  matches.mockImplementation(function (this: HTMLElement, selector: string) {
    return selector !== ':popover-open' && real.call(this, selector);
  });
  const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(176);
  const box = (top: number, bottom: number) =>
    ({ top, bottom, left: 20, right: 400, width: 380, height: bottom - top }) as DOMRect;
  let footer = 700;
  const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect');
  rect.mockImplementation(function (this: HTMLElement) {
    return this.className === 'dialog-footer' ? box(footer, footer + 60) : box(300, 340);
  });
  const field = (
    <dialog open>
      <Dropdown
        label="Folder"
        value="a"
        onChange={() => {}}
        options={[
          { value: 'a', label: 'A' },
          { value: 'b', label: 'B' },
        ]}
      />
      <div className="dialog-footer" />
    </dialog>
  );
  render(field);
  fireEvent.click(screen.getByRole('button', { name: 'Folder' }));
  expect(show).not.toHaveBeenCalled();
  cleanup();
  footer = 360;
  render(field);
  fireEvent.click(screen.getByRole('button', { name: 'Folder' }));
  expect(show).toHaveBeenCalled();
  const list = screen.getByRole('listbox').parentElement!;
  expect(list.style).toMatchObject({ position: 'fixed', top: '344px', minWidth: '380px' });
  for (const spy of [matches, height, rect]) spy.mockRestore();
  Reflect.deleteProperty(HTMLElement.prototype, 'showPopover');
});

it('returns focus after the login list closes so a disappearing option cannot take it back', () => {
  render(
    <dialog open>
      <div className="model-panel">
        <Dropdown
          label="Login"
          value={1}
          onChange={() => {}}
          options={[
            { value: 1, label: 'Studio' },
            { value: 2, label: 'Garden' },
          ]}
        />
      </div>
    </dialog>,
  );
  const trigger = screen.getByRole('button', { name: 'Login' });
  fireEvent.click(trigger);
  const option = screen.getByRole('button', { name: 'Garden' });
  const expanded: (string | null)[] = [];
  trigger.addEventListener('focus', () => expanded.push(trigger.getAttribute('aria-expanded')));
  fireEvent.mouseMove(option);
  fireEvent.click(option);
  expect(expanded).toEqual(['false']);
  expect(document.activeElement).toBe(trigger);
});

it('floats a nested list even with room in the outer dialog and tracks the scrolling picker', () => {
  const show = vi.fn();
  Object.assign(HTMLElement.prototype, { showPopover: show });
  const real = HTMLElement.prototype.matches;
  const matches = vi.spyOn(HTMLElement.prototype, 'matches').mockImplementation(function (
    this: HTMLElement,
    selector: string,
  ) {
    return selector !== ':popover-open' && real.call(this, selector);
  });
  try {
    render(
      <dialog open>
        <div className="model-panel" role="dialog">
          <Dropdown
            label="Login"
            value={1}
            onChange={() => {}}
            options={[{ value: 1, label: 'Studio' }]}
          />
        </div>
      </dialog>,
    );
    const button = screen.getByRole('button', { name: 'Login' });
    const bounds = vi.spyOn(button, 'getBoundingClientRect');
    bounds.mockReturnValue(new DOMRect(800, 350, 170, 32));
    fireEvent.click(button);
    const list = screen.getByRole('listbox').parentElement!;
    expect(show).toHaveBeenCalled();
    expect(list.style).toMatchObject({ position: 'fixed', top: '386px' });
    vi.spyOn(list, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 360, 120));
    bounds.mockReturnValue(new DOMRect(800, 300, 170, 32));
    fireEvent.scroll(button.closest('.model-panel')!);
    expect(list.style.top).toBe('336px');
    expect(list.style.left).toBe(`${window.innerWidth - 8 - 360}px`);
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });
    expect(document.activeElement).toBe(button);
    expect(screen.queryByRole('listbox')).toBeNull();
  } finally {
    matches.mockRestore();
    Reflect.deleteProperty(HTMLElement.prototype, 'showPopover');
  }
});
