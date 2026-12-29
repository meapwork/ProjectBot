// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { DirectoryListing } from '../../../shared/types';
import { api } from '../api';
import { AddProjectDialog } from './AddProjectDialog';
import { stepsTo } from './FolderBrowser';

const HOME = 'C:\\Users\\me';
const folder = (path: string, entries: string[] = []): DirectoryListing =>
  ({
    path,
    parent: path === 'C:\\' ? null : 'C:\\Users',
    home: HOME,
    roots: ['C:\\'],
    trackedAs: null,
    window: false,
    entries: entries.map((name) => ({
      name,
      path: `${path}\\${name}`,
      isGitRepo: false,
      isTracked: false,
    })),
  }) as unknown as DirectoryListing;

beforeEach(() => {
  localStorage.clear();
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  vi.spyOn(api, 'browse').mockImplementation(async (target) =>
    !target || target === HOME ? folder(HOME, ['shop', 'garden']) : folder(target),
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('never offers the whole home folder, and names what it adds', async () => {
  const add = vi.spyOn(api, 'addProject').mockResolvedValue({ id: 3, path: 'x' } as never);
  const onAdded = vi.fn();
  render(<AddProjectDialog open onClose={() => undefined} onAdded={onAdded} />);
  const shop = await screen.findByRole('button', { name: /shop/ });
  const none = screen.getByRole<HTMLButtonElement>('button', { name: 'Add project' });
  expect(none.disabled).toBe(true);
  fireEvent.click(shop);
  fireEvent.click(await screen.findByRole('button', { name: 'Add “shop”' }));
  await waitFor(() => expect(onAdded).toHaveBeenCalled());
  expect(add).toHaveBeenCalledWith(`${HOME}\\shop`);
});

it('looks at a typed address first, and adds several that are ticked', async () => {
  const add = vi.spyOn(api, 'addProjects').mockResolvedValue({
    added: [{ id: 1, path: `${HOME}\\shop` }],
    skipped: [],
  } as never);
  const single = vi.spyOn(api, 'addProject');
  render(
    <AddProjectDialog
      open
      onClose={() => undefined}
      onAdded={() => undefined}
      onAddedMany={() => undefined}
    />,
  );
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Tick shop' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Tick garden' }));
  // A path is asked of nobody, but one can be pasted, as Windows copies it.
  expect(screen.queryByRole('textbox')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Paste a path instead' }));
  const box = screen.getByRole('textbox', { name: 'Path of the folder' });
  fireEvent.change(box, { target: { value: '"C:\\Code"' } });
  fireEvent.keyDown(box, { key: 'Enter' });
  expect(await screen.findByText('No folders in here.')).toBeTruthy();
  expect(single).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Add 2 projects' }));
  await waitFor(() => expect(add).toHaveBeenCalledWith([`${HOME}\\shop`, `${HOME}\\garden`]));
});

it('takes the folder chosen in the computer’s own window, and closes that window with the form', async () => {
  vi.mocked(api.browse).mockImplementation(async (target) => ({
    ...folder(target ?? HOME),
    window: true,
  }));
  let asked: AbortSignal | undefined;
  const ask = vi.spyOn(api, 'askFolder').mockResolvedValueOnce({ path: 'C:\\Code\\mugs' });
  const show = (open: boolean) => (
    <AddProjectDialog open={open} onClose={() => undefined} onAdded={() => undefined} />
  );
  const { rerender } = render(show(true));
  fireEvent.click(await screen.findByRole('button', { name: 'Choose in a window' }));
  expect(await screen.findByRole('button', { name: 'Add “mugs”' })).toBeTruthy();
  expect(ask.mock.calls[0]![0]).toBe(HOME);
  // The steps lead back up.
  fireEvent.click(screen.getByRole('button', { name: 'Code' }));
  expect(await screen.findByRole('button', { name: 'Add “Code”' })).toBeTruthy();
  ask.mockImplementationOnce((_from, signal) => {
    asked = signal;
    return new Promise(() => undefined);
  });
  fireEvent.click(screen.getByRole('button', { name: 'Choose in a window' }));
  await waitFor(() => expect(asked).toBeTruthy());
  expect(asked!.aborted).toBe(false);
  rerender(show(false));
  expect(asked!.aborted).toBe(true);
});

it('knows the steps to a folder on every kind of computer', () => {
  const steps = (at: string) => stepsTo(at).map((s) => `${s.name}=${s.path}`);
  expect(steps('C:\\Code\\shop')).toEqual(['C:=C:\\', 'Code=C:\\Code', 'shop=C:\\Code\\shop']);
  expect(steps('S:\\')).toEqual(['S:=S:\\']);
  expect(steps('/home/me')).toEqual(['/=/', 'home=/home', 'me=/home/me']);
  expect(steps('\\\\nas\\work\\shop')).toEqual([
    '\\\\nas\\work=\\\\nas\\work',
    'shop=\\\\nas\\work\\shop',
  ]);
});

it('keeps the path that is being written when a slow folder opens', async () => {
  let answer: (l: DirectoryListing) => void = () => undefined;
  render(<AddProjectDialog open onClose={() => undefined} onAdded={() => undefined} />);
  const shop = await screen.findByRole('button', { name: 'shop' });
  vi.mocked(api.browse).mockImplementationOnce(() => new Promise((r) => (answer = r)));
  fireEvent.click(shop);
  fireEvent.click(screen.getByRole('button', { name: 'Paste a path instead' }));
  const box = screen.getByRole<HTMLInputElement>('textbox', { name: 'Path of the folder' });
  fireEvent.change(box, { target: { value: 'C:\\Co' } });
  answer(folder(`${HOME}\\shop`));
  expect(await screen.findByRole('button', { name: 'Add “shop”' })).toBeTruthy();
  expect(box.isConnected && box.value).toBe('C:\\Co');
});
