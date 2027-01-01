// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { LiveSteps, TaskList, thinkingPreview } from './LiveSteps';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it('keeps a collapsed checklist closed through a progress update', () => {
  const { rerender } = render(<TaskList tasks={[{ text: 'Build', state: 'active' }]} />);
  fireEvent.click(screen.getByRole('button', { name: /Tasks.*0\/1/ }));
  rerender(
    <TaskList
      tasks={[
        { text: 'Build', state: 'done' },
        { text: 'Package', state: 'pending' },
      ]}
    />,
  );
  const button = screen.getByRole('button', { name: /Tasks.*1\/2/ });
  expect(button.getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByText('Build')).toBeNull();
  fireEvent.click(button);
  expect(screen.getByText('Package')).toBeTruthy();
});

it('opens a phone sheet with updates in order and reveals an error only on demand', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  HTMLDialogElement.prototype.showModal ??= function () {
    this.open = true;
  };
  render(
    <LiveSteps
      agentId={1}
      progress={{
        count: 2,
        updates: [{ after: 1, text: 'The file is ready.' }],
        recent: [
          { id: '1', action: 'Reading a file', status: 'completed' },
          { id: '2', action: 'Running a command', status: 'failed', error: 'Exit code 1' },
        ],
      }}
    />,
  );
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /A tool step failed/ }));
  const sheet = screen.getByRole('dialog', { name: 'Thinking' });
  const rows = sheet.querySelectorAll('li');
  expect(rows[1]?.textContent).toBe('The file is ready.');
  expect(rows[2]?.textContent).toContain('Running a command');
  expect(screen.queryByText('Exit code 1')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Show error' }));
  expect(screen.getByText('Exit code 1')).toBeTruthy();
  expect(localStorage.getItem('pb.team.liveStepsOpen')).toBeNull();
});

it('extracts a clean plain-text preview from the newest thinking paragraph', () => {
  expect(
    thinkingPreview('First note about setup.\n\nChecking **container** bounds in `styles.css`.'),
  ).toBe('Checking container bounds in styles.css.');
  expect(thinkingPreview('## Heading\n\n> See [the docs](https://example.com) for details.')).toBe(
    'See the docs for details.',
  );
  const long = 'word '.repeat(80).trim();
  const preview = thinkingPreview(long, 60);
  expect(preview.length).toBeLessThanOrEqual(61);
  expect(preview.endsWith('…')).toBe(true);
  expect(thinkingPreview('')).toBe('');
});

it('stays collapsed by default, hides running command text, and reveals steps on toggle', () => {
  render(
    <LiveSteps
      progress={{
        count: 8,
        recent: [
          {
            id: 't1',
            kind: 'thinking',
            action: 'Thinking',
            detail: 'Inspecting the failing assertion first.',
            status: 'completed',
          },
          {
            id: 's1',
            kind: 'tool',
            action: 'Searching files',
            detail: 'Grep progress',
            status: 'failed',
            error: 'ripgrep exited 2',
          },
          {
            id: 's2',
            kind: 'tool',
            action: 'Running a command',
            detail: 'npm test -- secret-arg',
            status: 'started',
          },
        ],
      }}
    />,
  );
  const summary = screen.getByText('Running a command').closest('summary')!;
  const details = summary.closest('details')!;
  expect(details.open).toBe(false);
  expect(summary.textContent).toContain('8 steps');
  expect(summary.textContent).not.toContain('npm test');
  expect(summary.textContent).not.toContain('Done');
  expect(screen.queryByRole('list', { name: 'Recent steps' })).toBeNull();
  expect(screen.queryByText('npm test -- secret-arg')).toBeNull();

  details.open = true;
  fireEvent(details, new Event('toggle'));
  expect(localStorage.getItem('pb.team.liveStepsOpen')).toBe('true');
  expect(screen.getByRole('list', { name: 'Recent steps' }).getAttribute('start')).toBe('6');
  expect(screen.getByText('Inspecting the failing assertion first.')).toBeTruthy();
  expect(screen.getByText('npm test -- secret-arg')).toBeTruthy();
  expect(screen.getByText('Failed')).toBeTruthy();
  expect(screen.queryByText('ripgrep exited 2')).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'Show error' }));
  expect(screen.getByText('ripgrep exited 2')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Hide error' }));
  expect(screen.queryByText('ripgrep exited 2')).toBeNull();
});

it('shows the latest thinking preview inline while collapsed', () => {
  render(
    <LiveSteps
      who="Forge"
      progress={{
        count: 3,
        recent: [
          {
            id: 's1',
            kind: 'tool',
            action: 'Reading a file',
            detail: 'Read styles.css',
            status: 'completed',
          },
          {
            id: 't2',
            kind: 'thinking',
            action: 'Thinking',
            detail: 'Older reasoning.\n\nChecking **patch** scrolling inside `.team-ask`.',
            status: 'started',
          },
        ],
      }}
    />,
  );
  const summary = screen.getByText('Forge').closest('summary')!;
  expect(summary.closest('details')!.open).toBe(false);
  expect(summary.textContent).toContain('Checking patch scrolling inside .team-ask.');
  expect(summary.textContent).not.toContain('Older reasoning');
  expect(screen.queryByRole('list', { name: 'Recent steps' })).toBeNull();
});
