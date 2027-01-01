// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { BotAsk, CommandScope } from '../../../shared/team';
import * as remote from '../remote';
import { AskCard } from './AskCard';
import { teamApi } from './teamApi';

const ask = {
  id: 'q-1',
  kind: 'question',
  title: '',
  detail: '',
  questions: [
    { id: 'where', question: 'Where?', several: false, options: [{ label: 'Berlin' }] },
    { id: 'why', question: 'Why?', several: false, options: [] },
  ],
} as unknown as BotAsk;
const why = () => screen.getByLabelText<HTMLInputElement>('Your own answer to: Why?');
const show = (threadId = 1, question = 'Why?') =>
  render(
    <AskCard
      threadId={threadId}
      ask={{ ...ask, questions: [ask.questions[0]!, { ...ask.questions[1]!, question }] }}
      name="Atlas"
      act={(send) =>
        send().then(
          () => undefined,
          () => undefined,
        )
      }
    />,
  );

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

const command = (token: string, options: CommandScope[] = ['bot', 'project', 'global']) => (
  <AskCard
    threadId={7}
    name="Atlas"
    ask={{
      id: 'card',
      kind: 'approval',
      title: 'Run a command',
      detail: 'npm test',
      questions: [],
      commandChoice: token,
      commandScopes: { project: 'Shop', options },
    }}
    act={async (send) => {
      await send();
    }}
  />
);

it('saves the selected command scope only after a separate confirmation', async () => {
  const save = vi.spyOn(teamApi, 'commandApproval').mockResolvedValue({} as never);
  render(command('pending'));
  expect(screen.getByText('This command only')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Approval scope' }));
  fireEvent.click(screen.getByRole('option', { name: /This project/ }));
  expect(screen.getByText(/future commands in Shop/)).toBeTruthy();
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Allow and save' }));
  await waitFor(() => expect(save).toHaveBeenCalledWith(7, 'pending', true, 'project'));
});

it('drops a broader choice when overrides change and starts each card with one command', () => {
  const view = render(command('first'));
  fireEvent.click(screen.getByRole('button', { name: 'Approval scope' }));
  fireEvent.click(screen.getByRole('option', { name: 'All projects' }));
  view.rerender(command('first', ['bot']));
  expect(screen.queryByText('Allow and save')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Approval scope' }));
  expect(screen.queryByText('All projects')).toBeNull();
  expect(screen.queryByText('This project')).toBeNull();
  fireEvent.click(screen.getByRole('option', { name: /This bot/ }));
  view.rerender(command('next'));
  expect(screen.getByText('This command only')).toBeTruthy();
  expect(screen.queryByText('Allow and save')).toBeNull();
});

it('keeps all command scopes off a remote card', () => {
  vi.spyOn(remote, 'isRemoteClient').mockReturnValue(true);
  render(command('remote'));
  expect(screen.getByRole('button', { name: 'Allow' })).toBeTruthy();
  expect(screen.queryByText('Approval scope')).toBeNull();
});

it('never saves a selected default when the owner declines the command', async () => {
  const save = vi.spyOn(teamApi, 'commandApproval').mockResolvedValue({} as never);
  const decline = vi.spyOn(teamApi, 'answerAsk').mockResolvedValue({} as never);
  render(command('pending'));
  fireEvent.click(screen.getByRole('button', { name: 'Approval scope' }));
  fireEvent.click(screen.getByRole('option', { name: 'All projects' }));
  fireEvent.click(screen.getByRole('button', { name: /Don.t allow/ }));
  await waitFor(() => expect(decline).toHaveBeenCalledWith(7, 'card', false, undefined));
  expect(save).not.toHaveBeenCalled();
});

it('keeps an answer that was begun, for this question only', () => {
  const first = show();
  fireEvent.click(screen.getByLabelText('Berlin'));
  fireEvent.change(why(), { target: { value: 'Because of the river' } });
  first.unmount();
  // Another bot, and a new session of this one, count their questions from the start too.
  const other = show(2);
  expect(why().value).toBe('');
  other.unmount();
  const later = show(1, 'How?');
  expect(screen.getByLabelText<HTMLInputElement>(/How/).value).toBe('');
  later.unmount();
  show();
  expect(why().value).toBe('Because of the river');
  expect(screen.getByLabelText<HTMLInputElement>('Berlin').checked).toBe(true);
});

it('forgets it once it has arrived, and not before', async () => {
  const send = vi.spyOn(teamApi, 'answerAsk').mockRejectedValueOnce(new Error('No answer'));
  const card = show();
  fireEvent.click(screen.getByLabelText('Berlin'));
  fireEvent.change(why(), { target: { value: 'The river' } });
  const button = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Answer' });
  fireEvent.click(button());
  await waitFor(() => expect(button().disabled).toBe(false));
  expect(send).toHaveBeenCalledWith(1, 'q-1', true, { where: 'Berlin', why: 'The river' });
  card.unmount();
  show();
  expect(why().value).toBe('The river');
  send.mockResolvedValueOnce({} as never);
  fireEvent.click(button());
  await waitFor(() => expect(sessionStorage).toHaveLength(0));
});

it('renders file-change diffs and answers Allow', async () => {
  const send = vi.spyOn(teamApi, 'answerAsk').mockResolvedValue({} as never);
  render(
    <AskCard
      threadId={9}
      name="Forge"
      ask={{
        id: 'edit-1',
        kind: 'approval',
        title: 'Change files',
        detail: '',
        questions: [],
        files: [
          {
            path: '.temp/pb2-work/server/agents/supervisor.ts',
            kind: 'change',
            patch:
              '@@ -10,3 +10,4 @@\n-  let level = work ? workLevel(row.provider_id, work) : effectiveLevel(getPermissions(this.db));\n+  let level = work && work !== "tool" ? workLevel(row.provider_id, work) : effectiveLevel(getPermissions(this.db));',
          },
        ],
      }}
      act={async (run) => {
        await run();
      }}
    />,
  );
  expect(screen.getByText('Forge wants to change files')).toBeTruthy();
  expect(screen.getByText('.temp/pb2-work/server/agents/supervisor.ts')).toBeTruthy();
  expect(screen.getByLabelText('1 added')).toBeTruthy();
  expect(screen.getByLabelText('1 removed')).toBeTruthy();
  expect(document.querySelector('.team-ask-files .patch')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
  await waitFor(() => expect(send).toHaveBeenCalledWith(9, 'edit-1', true, undefined));
});
