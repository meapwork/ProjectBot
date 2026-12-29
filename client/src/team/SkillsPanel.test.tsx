// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import type { TeamAgent, TeamThread } from '../../../shared/team';
import { api } from '../api';
import { SkillDraftCard, SkillsPanel } from './SkillsPanel';
import { teamApi } from './teamApi';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
  };
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('shows who wrote a draft, and keeps it only once the owner adds it', async () => {
  const agent = { id: 7, projectId: 1, name: 'Atlas' } as TeamAgent;
  const save = vi.spyOn(teamApi, 'saveSkill').mockResolvedValue({} as never);
  const drop = vi.spyOn(teamApi, 'dropSkillDraft').mockResolvedValue(undefined);
  vi.spyOn(teamApi, 'skillDraft').mockResolvedValue({
    name: 'Count mugs',
    when: 'When mugs come',
    steps: '1. Count.',
  });
  const card = (draft: string | null) => (
    <SkillDraftCard
      thread={{ id: 5, draft } as TeamThread}
      agent={agent}
      agents={[agent]}
      act={async (action) => void (await action())}
    />
  );
  const { rerender, container } = render(card(null));
  expect(container.textContent).toBe('');
  rerender(card('Count mugs'));
  fireEvent.click(screen.getByRole('button', { name: 'Read it' }));
  const dialog = within(await screen.findByRole('dialog'));
  expect(dialog.getByText(/Atlas wrote this/)).toBeTruthy();
  fireEvent.change(dialog.getByRole('textbox', { name: 'What to do' }), {
    target: { value: '1. Count twice.' },
  });
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole('button', { name: 'Add the skill' }));
  await waitFor(() => expect(drop).toHaveBeenCalledWith(5));
  expect(save).toHaveBeenCalledWith(1, null, {
    name: 'Count mugs',
    when: 'When mugs come',
    steps: '1. Count twice.',
    usedBy: 'all',
  });
});

it('copies a skill to the projects the owner ticks, and says where one was left', async () => {
  vi.spyOn(teamApi, 'skills').mockResolvedValue([
    { id: 3, name: 'Release', when: 'When asked', steps: '1.', usedBy: 'all' },
  ]);
  vi.spyOn(api, 'listProjects').mockResolvedValue([
    { id: 1, name: 'Shop' },
    { id: 2, name: 'Cafe' },
    { id: 4, name: 'Farm' },
  ] as never);
  const copy = vi
    .spyOn(teamApi, 'copySkill')
    .mockResolvedValue({ copied: ['Cafe'], kept: ['Farm'], full: [] });
  render(<SkillsPanel projectId={1} agents={[]} />, { wrapper: MemoryRouter });
  fireEvent.click(await screen.findByRole('button', { name: 'Copy Release to another project' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Copy Release' }));
  expect(dialog.queryByLabelText('Shop')).toBeNull();
  expect((dialog.getByRole('button', { name: 'Copy' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(dialog.getByLabelText('Cafe'));
  fireEvent.click(dialog.getByLabelText('Farm'));
  fireEvent.click(dialog.getByRole('button', { name: 'Copy' }));
  expect(await dialog.findByText('Copied to Cafe.')).toBeTruthy();
  expect(dialog.getByText(/a skill of that name already: Farm/)).toBeTruthy();
  expect(copy).toHaveBeenCalledWith(1, 3, [2, 4]);
});
