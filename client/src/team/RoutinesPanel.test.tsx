// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Room } from '../../../shared/rooms';
import type { Routine, Schedule } from '../../../shared/routines';
import { type BotRules, DEFAULT_RULES, type TeamAgent } from '../../../shared/team';
import * as remote from '../remote';
import { RoutinesPanel } from './RoutinesPanel';
import { scheduleWords } from './routineWords';

const target = { providerId: 'claude', model: 'haiku', reasoningEffort: null, accountId: null };
const agents = [
  { id: 1, projectId: 1, name: 'Atlas', rules: null, threads: [], targets: [target] },
  { id: 2, name: 'Forge', targets: [target], threads: [{ id: 12, state: 'needs-you' }] },
] as unknown as TeamAgent[];
const routine: Routine = {
  id: 5,
  projectId: 1,
  agentId: 2,
  roomId: null,
  title: 'Weekly check',
  task: 'Run the checks',
  schedule: { kind: 'days', time: '09:00', days: [1] },
  active: true,
  nextAt: '2026-12-28T09:00:00Z',
  endsAt: null,
  catchUp: true,
  model: null,
  checkScript: null,
  ended: null,
  threadId: 12,
  madeByBot: false,
  runs: [
    {
      id: 1,
      status: 'failed',
      byHand: false,
      startedAt: '2026-12-21T09:00:00Z',
      endedAt: '2026-12-21T09:02:00Z',
      note: 'The tests need a database',
      dueAt: null,
    },
  ],
};
const rooms = [
  { id: 4, projectId: 1, name: 'Launch', leadId: 1, needsYou: false, members: [{ agentId: 1 }] },
] as unknown as Room[];
const openRoom = vi.fn();
let routines: Routine[];
let rules: BotRules;
let calls: { method: string; url: string; body: unknown }[];

beforeEach(() => {
  calls = [];
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    calls.push({ method, url, body: init?.body ? JSON.parse(init.body as string) : null });
    if (url.endsWith('/agents/providers'))
      return new Response(
        JSON.stringify([
          { id: 'claude', available: true, version: '1.0' },
          { id: 'codex', available: true, version: '1.0' },
        ]),
      );
    if (url.includes('models'))
      return new Response(
        JSON.stringify({
          models: url.endsWith('/codex')
            ? [{ id: 'gpt-5', label: 'GPT-5', description: null, efforts: [], isDefault: true }]
            : [],
          fetchedAt: null,
          error: null,
        }),
      );
    if (url.includes('accounts')) return new Response('[]');
    if (url.endsWith('/routine-scripts'))
      return new Response(JSON.stringify(['scripts/check.mjs']));
    if (url.endsWith('/rules')) return new Response(JSON.stringify(rules));
    return new Response(JSON.stringify(method === 'GET' ? routines : routine), { status: 200 });
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const writes = () => calls.filter((c) => c.method !== 'GET');

it.each<[Schedule, string]>([
  [{ kind: 'days', time: '09:00', days: [5, 4, 3, 2, 1] }, 'Weekdays at 09:00'],
  [{ kind: 'days', time: '18:30', days: [0, 1, 2, 3, 4, 5, 6] }, 'Every day at 18:30'],
  [{ kind: 'days', time: '09:00', days: [6, 0] }, 'Weekends at 09:00'],
  [{ kind: 'days', time: '09:00', days: [3, 1] }, 'Mondays and Wednesdays at 09:00'],
  [{ kind: 'every', minutes: 60 }, 'Every hour'],
  [{ kind: 'every', minutes: 120 }, 'Every 2 hours'],
  [{ kind: 'every', minutes: 90 }, 'Every 90 minutes'],
])('says when in words: %o', (schedule, words) => expect(scheduleWords(schedule)).toBe(words));

it('makes a routine from an idea, for the bot and the days the owner picks', async () => {
  routines = [];
  render(
    <RoutinesPanel
      projectId={1}
      agents={agents}
      rooms={rooms}
      onOpen={() => undefined}
      onOpenRoom={openRoom}
    />,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Weekly check' }));
  fireEvent.click(screen.getByLabelText('Thu'));
  fireEvent.change(screen.getByLabelText('At'), { target: { value: '07:30' } });
  fireEvent.click(screen.getByRole('button', { name: 'Create routine' }));
  await waitFor(() => expect(writes()).toHaveLength(1));
  expect(writes()[0]).toMatchObject({
    method: 'POST',
    url: '/api/routines',
    body: {
      agentId: 1,
      title: 'Weekly check',
      schedule: { kind: 'days', time: '07:30', days: [1, 4] },
      active: true,
    },
  });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('puts a routine on a model of its own', async () => {
  routines = [];
  render(
    <RoutinesPanel
      projectId={1}
      agents={agents}
      rooms={rooms}
      onOpen={() => undefined}
      onOpenRoom={openRoom}
    />,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Weekly check' }));
  fireEvent.click(screen.getByRole('button', { name: /^On which model/ }));
  fireEvent.click(screen.getByRole('option', { name: 'Another one for this routine' }));
  fireEvent.click(screen.getByRole('button', { name: 'Model' }));
  const rail = within(await screen.findByRole('group', { name: 'AI providers' }));
  fireEvent.click(await rail.findByRole('button', { name: 'Codex' }));
  fireEvent.click(await screen.findByRole('button', { name: /GPT-5/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Create routine' }));
  await waitFor(() => expect(writes()).toHaveLength(1));
  expect(writes()[0]!.body).toMatchObject({ model: { providerId: 'codex', model: 'gpt-5' } });
});

it('shows how the last run went, and runs, pauses and opens it', async () => {
  routines = [routine];
  const open = vi.fn();
  render(
    <RoutinesPanel
      projectId={1}
      agents={agents}
      rooms={rooms}
      onOpen={open}
      onOpenRoom={openRoom}
    />,
  );
  expect(await screen.findByText('Forge · Mondays at 09:00')).toBeTruthy();
  expect(screen.getByText(/Last run: Failed.*: The tests need a database/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'See results of Weekly check' }));
  expect(open).toHaveBeenCalledWith(12);
  fireEvent.click(screen.getByRole('button', { name: 'Run Weekly check now' }));
  const pauseSwitch = screen.getByRole('switch', { name: 'Pause Weekly check' });
  expect(pauseSwitch.getAttribute('aria-checked')).toBe('true');
  fireEvent.click(pauseSwitch);
  await waitFor(() =>
    expect(writes().map((c) => [c.method, c.url, c.body])).toEqual([
      ['POST', '/api/routines/5/run', {}],
      ['PATCH', '/api/routines/5', { active: false }],
    ]),
  );
});

it('says why it ended, and asks for a new end before it goes on', async () => {
  routines = [
    { ...routine, active: false, ended: 'done' },
    {
      ...routine,
      id: 6,
      title: 'Old',
      active: false,
      ended: 'time',
      endsAt: '2026-01-05T12:00:00Z',
    },
  ];
  render(
    <RoutinesPanel
      projectId={1}
      agents={agents}
      rooms={rooms}
      onOpen={() => undefined}
      onOpenRoom={openRoom}
    />,
  );
  expect(await screen.findByText(/^Finished: its bot says/)).toBeTruthy();
  expect(screen.getByText(/^Ended on .*5/)).toBeTruthy();
  const resumeSwitch = screen.getByRole('switch', { name: 'Resume Old' });
  expect(resumeSwitch.getAttribute('aria-checked')).toBe('false');
  fireEvent.click(resumeSwitch);
  fireEvent.click(screen.getByRole('button', { name: /Until/ }));
  fireEvent.click(
    within(await screen.findByRole('option', { name: 'A week from now' })).getByRole('button'),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(writes()).toHaveLength(1));
  const body = writes()[0]!.body as { active: boolean; endsAt: string };
  expect(body.active).toBe(true);
  expect(Math.round((Date.parse(body.endsAt) - Date.now()) / 86_400_000)).toBeGreaterThan(6);
});

it('says when a run waits for the owner, instead of that it works', async () => {
  routines = [{ ...routine, runs: [{ ...routine.runs[0]!, status: 'running', note: null }] }];
  const open = vi.fn();
  render(
    <RoutinesPanel
      projectId={1}
      agents={agents}
      rooms={rooms}
      onOpen={open}
      onOpenRoom={openRoom}
    />,
  );
  expect(await screen.findByText('Needs you: it has a question')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Answer it: Weekly check' }));
  expect(open).toHaveBeenCalledWith(12);
});

it('warns when a bot that strangers can write to may do more than read', async () => {
  const open = async () => {
    routines = [{ ...routine, agentId: 1, schedule: { kind: 'web' } }];
    render(
      <RoutinesPanel
        projectId={1}
        agents={agents}
        rooms={rooms}
        onOpen={() => undefined}
        onOpenRoom={openRoom}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Weekly check' }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/rules'))).toBe(true));
  };
  rules = { ...DEFAULT_RULES, work: 'read' }; // It could still ask a bot that may do more.
  await open();
  expect(await screen.findByText(/Atlas may do more/)).toBeTruthy();
  cleanup();
  calls = [];
  rules = { ...DEFAULT_RULES, work: 'read', talksTo: [], browser: 'off' };
  await open();
  await new Promise((r) => setTimeout(r, 50));
  expect(screen.queryByText(/Atlas may do more/)).toBeNull();
});

it('gives a routine to a channel, and opens the channel for its results', async () => {
  routines = [{ ...routine, agentId: null, roomId: 4, threadId: null }];
  render(
    <RoutinesPanel
      projectId={1}
      agents={agents}
      rooms={rooms}
      onOpen={() => undefined}
      onOpenRoom={openRoom}
    />,
  );
  expect(await screen.findByText('Launch · Mondays at 09:00')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'See results of Weekly check' }));
  expect(openRoom).toHaveBeenCalledWith(4);
  fireEvent.click(screen.getByRole('button', { name: 'New routine' }));
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Review' } });
  fireEvent.change(screen.getByLabelText('What should it do?'), { target: { value: 'Do it' } });
  fireEvent.click(screen.getByRole('button', { name: /Who does it/ }));
  fireEvent.click(
    within(await screen.findByRole('option', { name: 'Launch (channel)' })).getByRole('button'),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Create routine' }));
  await waitFor(() => expect(writes()).toHaveLength(1));
  expect(writes()[0]!.body).toMatchObject({ agentId: null, roomId: 4 });
});

it('picks a skill for the task after a /, of those its bot may use', async () => {
  const { teamApi } = await import('./teamApi');
  const skill = { when: 'When asked', steps: '1.', usedBy: 'all' as const };
  vi.spyOn(teamApi, 'skills').mockResolvedValue([
    { ...skill, id: 1, name: 'Release' },
    { ...skill, id: 2, name: 'Review', usedBy: [999] },
  ]);
  render(
    <RoutinesPanel
      projectId={1}
      agents={agents}
      rooms={rooms}
      onOpen={() => undefined}
      onOpenRoom={openRoom}
    />,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'New routine' }));
  const task = screen.getByLabelText('What should it do?') as HTMLTextAreaElement;
  fireEvent.change(task, { target: { value: '/re' } });
  const list = await screen.findByRole('listbox', { name: 'Skills' });
  expect(within(list).getAllByRole('option')).toHaveLength(1);
  fireEvent.keyDown(task, { key: 'Enter' });
  expect(task.value).toBe('Use the skill “Release”. ');
  expect(screen.queryByRole('listbox', { name: 'Skills' })).toBeNull();
});

it('lets the owner skip a run that was missed, and says when one was late', async () => {
  const late = { ...routine.runs[0]!, status: 'done' as const, note: null };
  routines = [{ ...routine, runs: [{ ...late, dueAt: '2026-12-21T07:00:00Z' }] }];
  render(
    <RoutinesPanel
      projectId={1}
      agents={agents}
      rooms={[]}
      onOpen={vi.fn()}
      onOpenRoom={openRoom}
    />,
  );
  expect(await screen.findByText(/^Last run: Done, .* \(late: due /)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Edit Weekly check' }));
  fireEvent.click(screen.getByRole('button', { name: /If ProjectBot is off then/ }));
  fireEvent.click(screen.getByRole('option', { name: 'Skip it' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() =>
    expect(calls.find((c) => c.method === 'PATCH')?.body).toMatchObject({ catchUp: false }),
  );
});

it.each([
  ['Start next step', true],
  ['Stop this run', false],
] as const)('sends %s for the displayed step', async (label, proceed) => {
  routines = [{ ...routine, pendingStep: { run: 12, after: 36, task: 'Check the results' } }];
  render(
    <RoutinesPanel
      projectId={1}
      agents={agents}
      rooms={rooms}
      onOpen={() => undefined}
      onOpenRoom={openRoom}
    />,
  );
  expect(await screen.findByText('Check the results')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: label }));
  await waitFor(() => expect(writes()[0]?.body).toEqual({ run: 12, after: 36, proceed }));
});

it('saves the order of a sequence after moving and removing steps', async () => {
  render(
    <RoutinesPanel
      projectId={1}
      agents={agents}
      rooms={rooms}
      onOpen={() => undefined}
      onOpenRoom={openRoom}
    />,
  );
  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  fireEvent.click(await screen.findByRole('button', { name: 'New routine' }));
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Plan' } });
  fireEvent.change(screen.getByLabelText('What should it do?'), { target: { value: 'Write' } });
  click('Add step');
  fireEvent.change(screen.getByLabelText('Step 2'), { target: { value: 'Read' } });
  click('Move step 2 up');
  click('Add step');
  click('Remove step 3');
  fireEvent.change(screen.getByLabelText('Only continue if the first reply ends with this line'), {
    target: { value: ' READY ' },
  });
  fireEvent.change(screen.getByLabelText('Otherwise, run this task instead'), {
    target: { value: ' Report blockers ' },
  });
  fireEvent.click(screen.getByLabelText('Ask me before each next step'));
  click('Create routine');
  await waitFor(() =>
    expect(writes()[0]?.body).toMatchObject({
      task: 'Read',
      steps: ['Write'],
      reviewSteps: true,
      continueOn: 'READY',
      fallbackTask: 'Report blockers',
    }),
  );
});

it.each([
  ['Edit step 1', 'Step 1'],
  ['Edit step 2', 'Step 2'],
  ['Edit alternate task', 'Otherwise, run this task instead'],
])('opens %s from the diagram without writing', async (name, field) => {
  routines = [
    {
      ...routine,
      steps: ['Publish'],
      continueOn: 'READY',
      fallbackTask: 'Report blockers',
    },
  ];
  render(
    <RoutinesPanel
      projectId={1}
      agents={agents}
      rooms={rooms}
      onOpen={() => undefined}
      onOpenRoom={openRoom}
    />,
  );

  fireEvent.click(await screen.findByText('2 steps'));
  fireEvent.click(screen.getByRole('button', { name }));
  expect(document.activeElement).toBe(screen.getByLabelText(field));
  expect(writes()).toHaveLength(0);
});

it('hides and clears fallbackTask when continueOn is cleared', async () => {
  routines = [
    {
      ...routine,
      steps: ['Publish'],
      continueOn: 'READY',
      fallbackTask: 'Report blockers',
    },
  ];
  render(
    <RoutinesPanel
      projectId={1}
      agents={agents}
      rooms={rooms}
      onOpen={() => undefined}
      onOpenRoom={openRoom}
    />,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Edit Weekly check' }));
  expect(
    (screen.getByLabelText('Otherwise, run this task instead') as HTMLTextAreaElement).value,
  ).toBe('Report blockers');
  fireEvent.change(screen.getByLabelText('Only continue if the first reply ends with this line'), {
    target: { value: '   ' },
  });
  expect(screen.queryByLabelText('Otherwise, run this task instead')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() =>
    expect(calls.find((c) => c.method === 'PATCH')?.body).toMatchObject({
      continueOn: '',
      fallbackTask: '',
    }),
  );
});

it('picks a check script from the project and shows it in the routine list', async () => {
  routines = [{ ...routine, checkScript: 'scripts/check.mjs' }];
  render(
    <RoutinesPanel
      projectId={1}
      agents={agents}
      rooms={rooms}
      onOpen={() => undefined}
      onOpenRoom={openRoom}
    />,
  );
  expect(await screen.findByText('Checks scripts/check.mjs first')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'New routine' }));
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Check queue' } });
  fireEvent.change(screen.getByLabelText('What should it do?'), { target: { value: 'Handle it' } });
  fireEvent.click(screen.getByRole('button', { name: /^Check script/ }));
  fireEvent.click(
    within(await screen.findByRole('option', { name: 'scripts/check.mjs' })).getByRole('button'),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Create routine' }));
  await waitFor(() => expect(writes()).toHaveLength(1));
  expect(writes()[0]!.body).toMatchObject({ checkScript: 'scripts/check.mjs' });
});

it('lets the owner type another script path in the project', async () => {
  routines = [];
  render(
    <RoutinesPanel
      projectId={1}
      agents={agents}
      rooms={rooms}
      onOpen={() => undefined}
      onOpenRoom={openRoom}
    />,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'New routine' }));
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Custom' } });
  fireEvent.change(screen.getByLabelText('What should it do?'), { target: { value: 'Run it' } });
  fireEvent.click(screen.getByRole('button', { name: /^Check script/ }));
  fireEvent.click(
    within(await screen.findByRole('option', { name: 'Other file in this project…' })).getByRole(
      'button',
    ),
  );
  fireEvent.change(screen.getByLabelText('Script path in this project'), {
    target: { value: 'tools/watch.py' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Create routine' }));
  await waitFor(() => expect(writes()).toHaveLength(1));
  expect(writes()[0]!.body).toMatchObject({ checkScript: 'tools/watch.py' });
});

it('hides check script editing on a remote client and omits it from updates', async () => {
  const spy = vi.spyOn(remote, 'isRemoteClient').mockReturnValue(true);
  try {
    routines = [{ ...routine, checkScript: 'scripts/check.mjs' }];
    render(
      <RoutinesPanel
        projectId={1}
        agents={agents}
        rooms={rooms}
        onOpen={() => undefined}
        onOpenRoom={openRoom}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Weekly check' }));
    expect(screen.queryByRole('button', { name: /^Check script/ })).toBeNull();
    expect(
      screen.getByText(
        'Check script: scripts/check.mjs. You can change it on the computer that runs ProjectBot only.',
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]!.body).not.toHaveProperty('checkScript');
  } finally {
    spy.mockRestore();
  }
});

it('previews a later task without starting it until confirmed', async () => {
  routines = [
    { ...routine, pendingStep: { run: 12, after: 36, task: 'Review', later: ['Revise'] } },
  ];
  render(
    <RoutinesPanel
      projectId={1}
      agents={agents}
      rooms={rooms}
      onOpen={() => undefined}
      onOpenRoom={openRoom}
    />,
  );
  const skip = await screen.findByRole('button', { name: 'Skip ahead' });
  fireEvent.click(skip);
  expect(screen.getByText('Revise')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(screen.getByText('Review')).toBeTruthy();
  fireEvent.click(skip);
  expect(writes()).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: 'Skip 1 and start this step' }));
  await waitFor(() =>
    expect(writes()[0]?.body).toEqual({ run: 12, after: 36, proceed: true, skip: 1 }),
  );
});

it('assigns another bot per step, swaps bots on move up, and names the next bot on review', async () => {
  const threeAgents: TeamAgent[] = [
    ...agents,
    { ...agents[0]!, id: 3, name: 'Quill', threads: [] },
  ];
  routines = [
    {
      ...routine,
      pendingStep: { run: 12, after: 36, task: 'Polish', agentId: 3 },
    },
  ];
  render(
    <RoutinesPanel
      projectId={1}
      agents={threeAgents}
      rooms={rooms}
      onOpen={() => undefined}
      onOpenRoom={openRoom}
    />,
  );
  expect(await screen.findByText('Waiting for you to start the next step (Quill)')).toBeTruthy();

  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  click('New routine');
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Handoff' } });
  fireEvent.change(screen.getByLabelText('What should it do?'), { target: { value: 'Gather' } });
  click('Add step');
  fireEvent.change(screen.getByLabelText('Step 2'), { target: { value: 'Polish' } });
  fireEvent.click(screen.getByRole('button', { name: 'Who does step 2?' }));
  fireEvent.click(await screen.findByRole('option', { name: 'Quill' }));
  click('Move step 2 up');
  click('Create routine');
  await waitFor(() =>
    expect(writes()[0]?.body).toMatchObject({
      agentId: 3,
      task: 'Polish',
      steps: ['Gather'],
      stepAgents: [1],
    }),
  );
});

it('edits only the branch in the diagram and discards cancelled edits', async () => {
  routines = [
    {
      ...routine,
      steps: ['Publish'],
      continueOn: 'READY',
      fallbackTask: 'Report blockers',
    },
  ];
  render(
    <RoutinesPanel
      projectId={1}
      agents={agents}
      rooms={rooms}
      onOpen={() => undefined}
      onOpenRoom={openRoom}
    />,
  );

  fireEvent.click(await screen.findByText('2 steps'));

  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  const condition = () =>
    screen.getByLabelText('Only continue if the first reply ends with this line');
  click('Edit condition');
  expect(document.activeElement).toBe(condition());
  fireEvent.change(condition(), { target: { value: 'GO' } });
  click('Cancel');
  expect(writes()).toHaveLength(0);
  click('Edit condition');
  expect((condition() as HTMLInputElement).value).toBe('READY');
  fireEvent.change(condition(), { target: { value: '' } });
  expect(screen.queryByLabelText('Otherwise, run this task instead')).toBeNull();
  click('Save condition');
  await waitFor(() => expect(writes()[0]?.body).toEqual({ continueOn: '', fallbackTask: '' }));
});
it('assigns another bot to the alternate task', async () => {
  routines = [
    {
      ...routine,
      steps: ['Publish', 'Summarize'],
      continueOn: 'READY',
      fallbackTask: 'Report blockers',
    },
  ];
  render(
    <RoutinesPanel
      projectId={1}
      agents={[...agents, { ...agents[0]!, id: 33, name: 'Quill' }]}
      rooms={rooms}
      onOpen={() => undefined}
      onOpenRoom={openRoom}
    />,
  );

  fireEvent.click(await screen.findByText('3 steps'));

  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

  click('Edit condition');
  fireEvent.click(screen.getByLabelText('Continue after the alternate task'));
  click('Resume at');
  fireEvent.click(await screen.findByRole('option', { name: 'Step 2' }));
  click('Who does the alternate task?');
  fireEvent.click(await screen.findByRole('option', { name: 'Quill' }));
  click('Save condition');
  await waitFor(() =>
    expect(writes()[0]?.body).toMatchObject({
      joinStep: 1,
      fallbackAgent: 33,
      fallbackTask: 'Report blockers',
    }),
  );
});

it('adds, edits, and submits forward branch connections and prunes them when a step is removed', async () => {
  routines = [];
  render(
    <RoutinesPanel
      projectId={1}
      agents={agents}
      rooms={rooms}
      onOpen={() => undefined}
      onOpenRoom={openRoom}
    />,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'New routine' }));
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Triage' } });
  fireEvent.change(screen.getByLabelText('What should it do?'), {
    target: { value: 'Classify' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Add step' }));
  fireEvent.change(screen.getByLabelText('Step 2'), { target: { value: 'Fix bug' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add step' }));
  fireEvent.change(screen.getByLabelText('Step 3'), { target: { value: 'Summarize' } });

  // Add connection: Step 1 -> if "JUMP" -> Step 3
  fireEvent.click(screen.getByRole('button', { name: 'Add connection' }));
  fireEvent.change(screen.getByLabelText('Condition for connection 1'), {
    target: { value: 'JUMP' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Destination for connection 1' }));
  fireEvent.click(await screen.findByRole('option', { name: 'Step 3' }));

  // Add second connection: Step 2 -> End the run (will be pruned when Step 2 is removed)
  fireEvent.click(screen.getByRole('button', { name: 'Add connection' }));
  fireEvent.click(screen.getByRole('button', { name: 'Source step for connection 2' }));
  fireEvent.click(await screen.findByRole('option', { name: 'Step 2' }));
  fireEvent.click(screen.getByRole('button', { name: 'Destination for connection 2' }));
  fireEvent.click(await screen.findByRole('option', { name: 'End the run' }));

  // Remove Step 2 -> connection 1 remaps target 2->1 (now Step 2), connection 2 is pruned
  fireEvent.click(screen.getByRole('button', { name: 'Remove step 2' }));
  fireEvent.click(screen.getByRole('button', { name: 'Create routine' }));
  await waitFor(() => expect(writes()).toHaveLength(1));
  expect(writes()[0]?.body).toMatchObject({
    steps: ['Summarize'],
    stepLinks: [{ from: 0, when: 'JUMP', to: 1 }],
  });
});

it('picks distinct default targets when adding parallel connections from the same step', async () => {
  routines = [];
  render(
    <RoutinesPanel
      projectId={1}
      agents={agents}
      rooms={rooms}
      onOpen={() => undefined}
      onOpenRoom={openRoom}
    />,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'New routine' }));
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Fan out' } });
  fireEvent.change(screen.getByLabelText('What should it do?'), { target: { value: 'Plan' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add step' }));
  fireEvent.change(screen.getByLabelText('Step 2'), { target: { value: 'Check API' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add step' }));
  fireEvent.change(screen.getByLabelText('Step 3'), { target: { value: 'Check UI' } });

  fireEvent.click(screen.getByRole('button', { name: 'Add connection' }));
  fireEvent.click(screen.getByRole('button', { name: 'Add connection' }));
  fireEvent.click(screen.getByRole('button', { name: 'Create routine' }));
  await waitFor(() => expect(writes()).toHaveLength(1));
  expect(writes()[0]?.body).toMatchObject({
    steps: ['Check API', 'Check UI'],
    stepLinks: [
      { from: 0, to: 1 },
      { from: 0, to: 2 },
    ],
  });
});
