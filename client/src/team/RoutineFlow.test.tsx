// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import type { Routine } from '../../../shared/routines';
import type { TeamAgent } from '../../../shared/team';
import { RoutineFlow } from './RoutineFlow';

afterEach(cleanup);
const agents = [
  { id: 1, name: 'Atlas' },
  { id: 2, name: 'Forge' },
] as TeamAgent[];
const lines = (more: Partial<Routine>) => {
  cleanup();
  const routine = {
    agentId: 1,
    task: 'Look',
    schedule: { kind: 'every', minutes: 60 },
    checkScript: null,
    runs: [],
    ...more,
  } as Routine;
  render(<RoutineFlow routine={routine} agents={agents} />);
  return screen.queryAllByRole('listitem', { hidden: true }).map((li) => li.textContent);
};

it('has each step with its bot, from the start to the end', () => {
  expect(lines({ steps: ['Write', 'Send'], stepAgents: [2, null] })).toEqual([
    expect.stringMatching(/^Starts: /),
    'Step 1 AtlasLook',
    'Step 2 ForgeWrite',
    'Step 3 AtlasSend',
    expect.stringMatching(/^Ends/),
  ]);
  expect(screen.getByText('3 steps')).toBeTruthy();
});

it('shows where it can end, what is done instead, and where it waits', () => {
  const steps = { steps: ['Write'], stepAgents: [2], continueOn: 'READY' };
  expect(lines(steps)[1]).toMatch(/ends with the line READYOtherwise the run ends$/);
  const all = lines({ ...steps, reviewSteps: true, fallbackTask: 'Say why' });
  // Before the other way too, and never before the first step.
  expect(all[1]).toMatch(/^Step 1.*READYAsks you firstOtherwise AtlasSay whyThen the run ends$/);
  expect(all[2]).toBe('Asks you firstStep 2 ForgeWrite');
});

it('says when the bot of a step is gone, and is not there for one task', () => {
  expect(lines({ steps: ['Write'], stepAgents: [9] })[2]).toContain('Its bot was deleted');
  expect(lines({ steps: [] })).toEqual([]);
});

it('marks where the run is, and what it left out', () => {
  const base = { steps: ['Write', 'Check', 'Send'], reviewSteps: true, continueOn: 'READY' };
  const marks = (status: string, path: number[] | undefined, more: Partial<Routine> = {}) => {
    lines({ ...base, fallbackTask: 'Say why', ...more, runs: [{ id: 5, status, path }] as never });
    return [...document.querySelectorAll('.flow-step')].map(
      (step) => step.querySelector('.flow-mark')?.textContent ?? '',
    );
  };
  // In the order of the page: step 1, the other way, steps 2 to 4.
  expect(marks('running', [0])).toEqual(['At work', '', '', '', '']);
  expect(screen.getByText('at step 1')).toBeTruthy();
  expect(marks('running', [0, 2])).toEqual(['Done', '', 'Skipped', 'At work', '']);
  expect(marks('running', [0, -1])).toEqual(['Done', 'At work', 'Skipped', 'Skipped', 'Skipped']);
  const pendingStep = { run: 5, after: 9, task: 'Write', step: 1 };
  expect(marks('running', [0], { pendingStep })).toEqual([
    'Done',
    '',
    'Waits for your yes',
    '',
    '',
  ]);
  expect(marks('failed', [0, 1])).toEqual(['Done', '', 'Failed here', '', '']);
  expect(marks('done', [0, 1, 2, 3])).toEqual(['Done', 'Skipped', 'Done', 'Done', 'Done']);
  expect(marks('done', [0, -1, 2, 3], { joinStep: 2 })).toEqual([
    'Done',
    'Done',
    'Skipped',
    'Done',
    'Done',
  ]);
  expect(screen.getByText('Last run')).toBeTruthy();
  expect(marks('done', [0])).toEqual(['Done', 'Skipped', 'Skipped', 'Skipped', 'Skipped']);
  expect(marks('done', undefined).join('')).toBe('');
  expect(screen.queryByText('Last run')).toBeNull();
  expect(marks('running', undefined).join('')).toBe('');
});

it('shows forward branch connections and jumped skipped marks', () => {
  const rendered = lines({
    steps: ['Fix bug', 'Update docs', 'Post summary'],
    stepAgents: [2, null, 2],
    stepLinks: [
      { from: 0, when: 'BUG', to: 1 },
      { from: 0, when: 'DOCS', to: 2 },
      { from: 0, to: null },
      { from: 1, to: 3 },
    ],
    runs: [{ id: 8, status: 'done', path: [0, 2, 3] }] as never,
  });
  expect(rendered[1]).toContain('If the answer ends with BUG: go to Step 2');
  expect(rendered[1]).toContain('If the answer ends with DOCS: go to Step 3');
  expect(rendered[1]).toContain('Otherwise: end the run');
  expect(rendered[2]).toContain('Then: go to Step 4');
  const marks = [...document.querySelectorAll('.flow-step')].map(
    (step) => step.querySelector('.flow-mark')?.textContent ?? '',
  );
  expect(marks).toEqual(['Done', 'Skipped', 'Done', 'Done']);
});

it('shows parallel branch links and active running branches', () => {
  const rendered = lines({
    steps: ['Check API', 'Check UI', 'Publish notes'],
    stepAgents: [null, 2, null],
    stepLinks: [
      { from: 0, to: 1 },
      { from: 0, to: 2 },
      { from: 1, to: 3 },
      { from: 2, to: 3 },
    ],
    runs: [{ id: 9, status: 'running', path: [0, 1, 2], activeSteps: [1, 2] }] as never,
  });
  expect(rendered[1]).toContain('Then (in parallel): Step 2, Step 3');
  expect(screen.getByText('2 steps running')).toBeTruthy();
  const marks = [...document.querySelectorAll('.flow-step')].map(
    (step) => step.querySelector('.flow-mark')?.textContent ?? '',
  );
  expect(marks).toEqual(['Done', 'At work', 'At work', '']);
});
