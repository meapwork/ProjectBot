// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Composer } from './Conversation';

vi.mock('../sessionImages', async (original) => ({
  ...(await original<typeof import('../sessionImages')>()),
  prepareImage: async (file: File) => {
    if (file.name === 'broken.png') throw new Error('It cannot be read');
    return { name: file.name, type: 'image/png', data: 'AAAA' };
  },
}));
afterEach(cleanup);

const png = (name: string) => new File(['x'], name, { type: 'image/png' });
const paste = (files: File[], text = '') =>
  fireEvent.paste(screen.getByRole('textbox'), {
    clipboardData: { files, items: [], getData: () => text },
  });
const send = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Send' });

it('sends a pasted picture without any text, and keeps it when that fails', async () => {
  const onSend = vi.fn().mockRejectedValueOnce(new Error('No connection')).mockResolvedValue(null);
  const box = () => (
    <Composer threadId={71} name="Atlas" projectId={1} bots={[7]} idea={null} onSend={onSend} />
  );
  const { unmount } = render(box());
  expect(send().disabled).toBe(true);
  paste([png('shot.png'), png('broken.png')]);
  await screen.findByText('broken.png: It cannot be read');
  await waitFor(() => expect(send().disabled).toBe(false));
  // It is still there after a look at another conversation.
  unmount();
  render(box());
  fireEvent.click(send());
  await screen.findByText('No connection');
  expect(screen.getByAltText('shot.png')).toBeTruthy();
  cleanup();
  render(box());
  fireEvent.click(send());
  await waitFor(() => expect(screen.queryByAltText('shot.png')).toBeNull());
  expect(onSend).toHaveBeenLastCalledWith(
    '',
    [{ name: 'shot.png', type: 'image/png', data: 'AAAA' }],
    expect.any(String),
  );
  expect(onSend.mock.calls[1]![2]).toBe(onSend.mock.calls[0]![2]);
});

it('takes any kind of file as it is', async () => {
  const onSend = vi.fn().mockResolvedValue(null);
  render(
    <Composer threadId={73} name="Atlas" projectId={1} bots={[7]} idea={null} onSend={onSend} />,
  );
  paste([new File([''], 'empty.txt'), new File(['a,b'], 'table.csv', { type: 'text/csv' })]);
  await screen.findByText('table.csv');
  await screen.findByText('empty.txt: it is empty');
  fireEvent.click(send());
  await waitFor(() =>
    expect(onSend).toHaveBeenCalledWith(
      '',
      [{ name: 'table.csv', type: 'text/csv', data: 'YSxi' }],
      expect.any(String),
    ),
  );
});

it('takes six at most, lets one go, and leaves pasted text alone', async () => {
  render(
    <Composer threadId={72} name="Atlas" projectId={1} bots={[7]} idea={null} onSend={vi.fn()} />,
  );
  paste([png('table.png')], 'a table');
  expect(screen.queryByRole('list', { name: 'Files to send' })).toBeNull();
  paste(Array.from({ length: 7 }, (_, i) => png(`${i}.png`)));
  await screen.findByText('A message can have 6 files.');
  fireEvent.click(screen.getByRole('button', { name: 'Remove 3.png' }));
  expect(screen.getAllByRole('img').map((i) => i.getAttribute('alt'))).toEqual([
    '0.png',
    '1.png',
    '2.png',
    '4.png',
    '5.png',
  ]);
});

it('says once that the owner started to write', () => {
  const writing = vi.fn();
  render(
    <Composer
      threadId={74}
      name="Atlas"
      projectId={1}
      bots={[7]}
      idea={null}
      onSend={vi.fn()}
      onWriting={writing}
    />,
  );
  const box = screen.getByRole('textbox', { name: 'Message Atlas' });
  expect(writing).not.toHaveBeenCalled();
  fireEvent.change(box, { target: { value: 'L' } });
  fireEvent.change(box, { target: { value: 'Lo' } });
  expect(writing).toHaveBeenCalledTimes(1);
});
