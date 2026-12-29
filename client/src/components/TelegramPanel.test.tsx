// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TelegramStatus } from '../../../shared/telegram';
import type { ProjectTeam } from '../../../shared/team';
import { teamApi } from '../team/teamApi';
import { telegramApi } from './telegramApi';
import { TelegramPanel } from './TelegramPanel';

let status: TelegramStatus;

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
  };
  status = {
    configured: false,
    enabled: false,
    botUsername: null,
    pairedChat: null,
    pairing: null,
    bots: [],
    activeBotId: null,
    error: null,
  };
  vi.spyOn(telegramApi, 'status').mockImplementation(async () => ({ ...status }));
  vi.spyOn(telegramApi, 'configure').mockImplementation(async (input) => {
    if (input.token) {
      status = {
        ...status,
        configured: true,
        botUsername: 'pb_bot',
        pairing: { code: 'ABCD2345', expiresAt: new Date(Date.now() + 600_000).toISOString() },
      };
    }
    if (input.enabled !== undefined) status = { ...status, enabled: input.enabled };
    if (input.bots !== undefined) status = { ...status, bots: input.bots };
    return { ...status };
  });
  vi.spyOn(telegramApi, 'unpair').mockImplementation(async () => {
    status = { ...status, pairedChat: null };
    return { ...status };
  });
  vi.spyOn(telegramApi, 'disconnect').mockImplementation(async () => {
    status = {
      configured: false,
      enabled: false,
      botUsername: null,
      pairedChat: null,
      pairing: null,
      bots: [],
      activeBotId: null,
      error: null,
    };
    return { ...status };
  });
  vi.spyOn(teamApi, 'teams').mockResolvedValue([
    {
      projectId: 1,
      projectName: 'Garden',
      rooms: [],
      agents: [{ id: 7, name: 'Atlas', title: 'Lead', threads: [{ id: 70, main: true }] }],
    },
  ] as unknown as ProjectTeam[]);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('saves a token, shows the pairing code, selects a bot, and turns polling on', async () => {
  const onError = vi.fn();
  render(<TelegramPanel onError={onError} />);
  const input = await screen.findByLabelText('Bot token from @BotFather');
  fireEvent.change(input, { target: { value: '123456789:ABCDEFGHijklmnopQRSTuvwx' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save token' }));

  expect(await screen.findByText(/\/pair ABCD2345/)).toBeTruthy();
  expect(screen.getByText('@pb_bot')).toBeTruthy();
  fireEvent.click(await screen.findByLabelText('Atlas (Lead)'));
  await waitFor(() => expect(telegramApi.configure).toHaveBeenCalledWith({ bots: [7] }));
  fireEvent.click(screen.getByRole('button', { name: 'Turn on' }));
  await waitFor(() => expect(telegramApi.configure).toHaveBeenCalledWith({ enabled: true }));
  expect(onError).not.toHaveBeenCalled();
});

it('unpairs and disconnects Telegram through ConfirmDelete', async () => {
  status = {
    configured: true,
    enabled: true,
    botUsername: 'pb_bot',
    pairedChat: { label: 'Alex (@alex)', pairedAt: new Date().toISOString() },
    pairing: null,
    bots: [7],
    activeBotId: 7,
    error: null,
  };
  render(<TelegramPanel onError={vi.fn()} />);
  expect(await screen.findByText('Alex (@alex)')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Unpair' }));
  await waitFor(() => expect(telegramApi.unpair).toHaveBeenCalled());
  fireEvent.click(screen.getByRole('button', { name: 'Disconnect Telegram' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Disconnect' }));
  await waitFor(() => expect(telegramApi.disconnect).toHaveBeenCalled());
});
