// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import type { BackupState } from '../../../shared/backup';
import { api } from '../api';
import { BackupsPanel } from './BackupsPanel';

const backup = {
  id: 'projectbot-2026-12-26-120000',
  folder: 'D:/copies',
  madeAt: '2026-12-26T12:00:00Z',
  bytes: 2048,
  why: 'day' as const,
  tooNew: false,
};
const state: BackupState = {
  daily: true,
  folder: null,
  into: 'S:/data/backups',
  failed: null,
  backups: [backup, { ...backup, id: 'projectbot-2026-12-25-120000', tooNew: true }],
  restarts: false,
  damaged: [],
};

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('puts one back only after a question, and says when the owner has to start the app', async () => {
  vi.spyOn(api, 'backups').mockResolvedValue(state);
  vi.stubGlobal('fetch', async () => new Response('{"ok":true,"since":1}'));
  const put = vi.spyOn(api, 'putBackupBack').mockResolvedValue({ restarts: false });
  render(<BackupsPanel />);
  const [first, tooNew] = await screen.findAllByRole('button', { name: /^Put back the backup of/ });
  expect((tooNew as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(first!);
  expect(put).not.toHaveBeenCalled();
  const dialog = within(await screen.findByRole('dialog', { name: 'Put this backup back?' }));
  fireEvent.click(dialog.getByRole('button', { name: 'Put back' }));
  expect(await screen.findByText('Start ProjectBot again')).toBeTruthy();
  expect(put).toHaveBeenCalledWith(backup.id);
});

it('takes a folder that was looked for, and shows why it was refused', async () => {
  vi.spyOn(api, 'backups').mockResolvedValue(state);
  vi.spyOn(api, 'browse').mockImplementation(async (folder) => ({
    path: folder ?? 'C:/me',
    parent: null,
    entries: folder ? [] : [{ name: 'Copies', path: 'C:/me/Copies' } as never],
    roots: ['C:/'],
    home: 'C:/me',
    trackedAs: null,
    window: false,
  }));
  const set = vi
    .spyOn(api, 'setBackups')
    .mockRejectedValue(new Error('That is in the folder of Shop. Choose another.'));
  render(<BackupsPanel />);
  fireEvent.click(await screen.findByRole('button', { name: 'Change' }));
  fireEvent.click(await screen.findByRole('button', { name: /Copies/ }));
  await screen.findByText('C:/me/Copies');
  fireEvent.click(screen.getByRole('button', { name: 'Use this folder' }));
  await waitFor(() => expect(set).toHaveBeenCalledWith({ folder: 'C:/me/Copies' }));
  expect((await screen.findByRole('alert')).textContent).toContain('folder of Shop');
});
