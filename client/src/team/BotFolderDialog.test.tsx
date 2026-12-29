// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import type { TeamAgent } from '../../../shared/team';
import { BotFolderDialog } from './BotFolderDialog';
import { teamApi } from './teamApi';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const bot = (id: number, folder: string | null) =>
  ({ id, name: `Bot ${id}`, folder, place: null }) as TeamAgent;
function open(agent: TeamAgent, others: TeamAgent[]) {
  const save = vi.spyOn(teamApi, 'setFolder').mockResolvedValue(agent);
  render(
    <BotFolderDialog
      agent={agent}
      agents={[agent, ...others]}
      onChanged={() => Promise.resolve()}
      onClose={() => undefined}
    />,
  );
  return save;
}
const button = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Save' });
const choose = (name: string) => {
  fireEvent.click(screen.getByRole('button', { name: /^Folder/ }));
  fireEvent.click(within(screen.getByRole('option', { name })).getByRole('button'));
};

it('offers the folders there are, and none', async () => {
  const save = open(bot(1, 'Shop'), [bot(2, 'Reviews'), bot(3, 'Shop')]);
  expect(button().disabled).toBe(true);
  expect(screen.queryByRole('textbox')).toBeNull();
  choose('Reviews');
  fireEvent.click(button());
  await waitFor(() => expect(save).toHaveBeenLastCalledWith(1, 'Reviews'));
  cleanup();
  const again = open(bot(1, 'Shop'), []);
  choose('No folder');
  fireEvent.click(button());
  await waitFor(() => expect(again).toHaveBeenLastCalledWith(1, ''));
});

it('asks for a name only for a new one, and does not make the same folder twice', async () => {
  const save = open(bot(1, null), [bot(2, 'Reviews')]);
  choose('New folder');
  expect(button().disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Name of the new folder'), {
    target: { value: ' reviews ' },
  });
  fireEvent.click(button());
  await waitFor(() => expect(save).toHaveBeenLastCalledWith(1, 'Reviews'));
});

it('goes straight to the name while there is no folder', async () => {
  const save = open(bot(1, null), []);
  expect(screen.queryByRole('button', { name: /^Folder/ })).toBeNull();
  fireEvent.change(screen.getByLabelText('Name of the new folder'), { target: { value: 'new' } });
  fireEvent.click(button());
  await waitFor(() => expect(save).toHaveBeenLastCalledWith(1, 'new'));
});
