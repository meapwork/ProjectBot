// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SiteOpenStatus } from '../../../shared/siteLink';
import { SiteOpenPanel } from './SiteOpenPanel';
import { siteOpenApi } from './siteLinkApi';

const off: SiteOpenStatus = {
  state: 'off',
  connected: false,
  fingerprint: null,
  devices: [],
  problem: null,
};
const on: SiteOpenStatus = {
  ...off,
  state: 'on',
  connected: true,
  fingerprint: '12ab 34cd 56ef 7890',
  devices: [
    {
      id: 'd1',
      label: 'Chrome on Windows',
      createdAt: new Date().toISOString(),
      seenAt: new Date().toISOString(),
      isNew: true,
    },
  ],
};
let status: SiteOpenStatus;
const onError = vi.fn();

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
  };
  status = { ...off };
  onError.mockClear();
  vi.spyOn(siteOpenApi, 'status').mockImplementation(async () => ({ ...status }));
  vi.spyOn(siteOpenApi, 'turnOn').mockImplementation(async () => (status = { ...on }));
  vi.spyOn(siteOpenApi, 'known').mockImplementation(
    async () => (status = { ...on, devices: [{ ...on.devices[0]!, isNew: false }] }),
  );
  vi.spyOn(siteOpenApi, 'off').mockImplementation(async () => (status = { ...off }));
  vi.spyOn(siteOpenApi, 'signOut').mockImplementation(
    async () => (status = { ...on, devices: [] }),
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const panel = () =>
  render(<SiteOpenPanel host="projectbot.me" email="me@example.com" onError={onError} />);

it('is off at first, says what signing in gives, and turns on', async () => {
  panel();
  expect(await screen.findByText(/whoever gets into me@example.com can use this/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Let me open it from the site' }));
  expect(await screen.findByText('on, connected')).toBeTruthy();
  expect(screen.getByText('12ab 34cd 56ef 7890')).toBeTruthy();
});

it('asks about a new browser until the owner knows it', async () => {
  status = { ...on };
  panel();
  expect(await screen.findByText('new')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'That was me' }));
  await waitFor(() => expect(screen.queryByText('new')).toBeNull());
  expect(siteOpenApi.known).toHaveBeenCalledWith('d1');
});

it('signs a browser out and turns off only after a second yes', async () => {
  status = { ...on };
  panel();
  expect(await screen.findByText('Chrome on Windows')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  expect(siteOpenApi.signOut).not.toHaveBeenCalled();
  fireEvent.click((await screen.findAllByRole('button', { name: 'Sign out' })).at(-1)!);
  await waitFor(() => expect(siteOpenApi.signOut).toHaveBeenCalledWith('d1'));
  await waitFor(() => expect(screen.queryByText('Chrome on Windows')).toBeNull());

  fireEvent.click(screen.getByRole('button', { name: 'Turn off' }));
  expect(siteOpenApi.off).not.toHaveBeenCalled();
  fireEvent.click((await screen.findAllByRole('button', { name: 'Turn off' })).at(-1)!);
  await waitFor(() => expect(siteOpenApi.off).toHaveBeenCalled());
  expect(await screen.findByRole('button', { name: 'Let me open it from the site' })).toBeTruthy();
});

it('says when the connection to the site is not there', async () => {
  status = { ...on, connected: false, devices: [] };
  panel();
  expect(await screen.findByText('on, not connected')).toBeTruthy();
  expect(screen.getByText(/cannot be reached right now/)).toBeTruthy();
});
