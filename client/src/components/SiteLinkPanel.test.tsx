// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SiteLinkStatus } from '../../../shared/siteLink';
import { SiteLinkPanel } from './SiteLinkPanel';
import { siteLinkApi, siteOpenApi } from './siteLinkApi';

let status: SiteLinkStatus;
const CONNECT_URL = 'https://projectbot.me/app#connect=abcdefghijklmnopqrstuvwxyz123456';
const off: SiteLinkStatus = {
  site: 'https://projectbot.me',
  state: 'off',
  connectUrl: null,
  expiresAt: null,
  email: null,
  name: null,
  linkedAt: null,
  lastSeen: null,
  problem: null,
};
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
  vi.spyOn(siteLinkApi, 'status').mockImplementation(async () => ({ ...status }));
  vi.spyOn(siteLinkApi, 'begin').mockImplementation(async () => {
    status = {
      ...off,
      state: 'waiting',
      connectUrl: CONNECT_URL,
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
    };
    return { ...status };
  });
  vi.spyOn(siteLinkApi, 'cancel').mockImplementation(async () => (status = { ...off }));
  vi.spyOn(siteLinkApi, 'unlink').mockImplementation(async () => (status = { ...off }));
  vi.spyOn(siteOpenApi, 'status').mockImplementation(async () => ({
    state: 'on',
    connected: true,
    fingerprint: null,
    devices: [],
    problem: null,
  }));
  // The tab for signing in. A test that looks at it puts its own in place.
  vi.spyOn(window, 'open').mockReturnValue(null);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('shows an account sign-in link with no pairing code, and lets cancel stop it', async () => {
  render(<SiteLinkPanel onError={onError} />);
  fireEvent.change(await screen.findByLabelText('Name of this computer in the list'), {
    target: { value: ' Desk ' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  const link = (await screen.findByRole('link', {
    name: 'Open sign-in page',
  })) as HTMLAnchorElement;
  expect(siteLinkApi.begin).toHaveBeenCalledWith('Desk');
  expect(link.href).toBe(CONNECT_URL);
  expect(link.rel).toBe('noreferrer');
  expect(screen.queryByText(/ABCD-EFGH|type this code/i)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(await screen.findByRole('button', { name: 'Sign in' })).toBeTruthy();
});

it('opens the site in a tab for signing in, using the one-time connect URL', async () => {
  const tab = { location: { replace: vi.fn() }, close: vi.fn() };
  vi.mocked(window.open).mockReturnValue(tab as unknown as Window);
  render(<SiteLinkPanel onError={onError} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Sign in' }));
  await screen.findByRole('link', { name: 'Open sign-in page' });
  expect(tab.location.replace).toHaveBeenCalledWith(CONNECT_URL);
  expect(tab.close).not.toHaveBeenCalled();
});

it('shows a calm connecting status while finishing after confirmation on the site', async () => {
  status = { ...off, state: 'approved', email: 'owner@example.com' };
  render(<SiteLinkPanel onError={onError} />);
  expect(await screen.findByRole('status')).toBeTruthy();
  expect(screen.getByText(/owner@example\.com/)).toBeTruthy();
  expect(screen.queryByRole('alertdialog')).toBeNull();
});

it('signs out only after confirmation, and shows any connection problem', async () => {
  status = {
    ...off,
    state: 'linked',
    email: 'owner@example.com',
    name: 'Desk',
    problem: 'projectbot.me could not be reached',
  };
  render(<SiteLinkPanel onError={onError} />);
  expect((await screen.findByRole('alert')).textContent).toBe('projectbot.me could not be reached');
  expect(screen.getByText('signed in')).toBeTruthy();
  expect((screen.getByRole('link', { name: 'Your computers' }) as HTMLAnchorElement).href).toBe(
    'https://projectbot.me/app',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  expect(siteLinkApi.unlink).not.toHaveBeenCalled();
  const again = await screen.findAllByRole('button', { name: 'Sign out' });
  fireEvent.click(again.at(-1)!);
  await waitFor(() => expect(siteLinkApi.unlink).toHaveBeenCalled());
});

it('lets a browser that came through the site go back to the list or sign itself out', async () => {
  const postMessage = vi.fn();
  vi.stubGlobal('parent', { location: { pathname: '/__pb/open' }, postMessage });
  try {
    render(<SiteLinkPanel onError={onError} />);
    expect(siteLinkApi.status).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Your computers' }));
    expect(postMessage).toHaveBeenLastCalledWith({ t: 'pb-account' }, location.origin);
    fireEvent.click(screen.getByRole('button', { name: 'Sign this browser out' }));
    expect(postMessage).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() =>
      expect(postMessage).toHaveBeenLastCalledWith({ t: 'pb-leave' }, location.origin),
    );
  } finally {
    vi.unstubAllGlobals();
  }
});

it('shows what the app answered when something fails', async () => {
  vi.spyOn(siteLinkApi, 'begin').mockRejectedValue(
    new Error('Accounts are not open on the site yet. Try again later.'),
  );
  render(<SiteLinkPanel onError={onError} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Sign in' }));
  await waitFor(() =>
    expect(onError).toHaveBeenCalledWith('Accounts are not open on the site yet. Try again later.'),
  );
});
