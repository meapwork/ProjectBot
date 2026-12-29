// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SiteLinkStatus } from '../../../shared/siteLink';
import { SiteLinkPanel } from './SiteLinkPanel';
import { siteLinkApi, siteOpenApi } from './siteLinkApi';

let status: SiteLinkStatus;
const off: SiteLinkStatus = {
  site: 'https://projectbot.me',
  state: 'off',
  code: null,
  page: null,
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
      code: 'ABCD-EFGH',
      page: 'https://projectbot.me/link',
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
    };
    return { ...status };
  });
  vi.spyOn(siteLinkApi, 'confirm').mockImplementation(async () => {
    status = {
      ...off,
      state: 'linked',
      email: 'owner@example.com',
      name: 'Desk',
      linkedAt: new Date().toISOString(),
      lastSeen: new Date().toISOString(),
    };
    return { ...status };
  });
  vi.spyOn(siteLinkApi, 'cancel').mockImplementation(async () => (status = { ...off }));
  vi.spyOn(siteLinkApi, 'unlink').mockImplementation(async () => (status = { ...off }));
  // A linked computer also shows whether it can be opened from the site (SiteOpenPanel.test.tsx).
  let opens = false;
  const open = () => ({
    state: opens ? ('on' as const) : ('off' as const),
    connected: false,
    fingerprint: null,
    devices: [],
    problem: null,
  });
  vi.spyOn(siteOpenApi, 'status').mockImplementation(async () => open());
  vi.spyOn(siteOpenApi, 'turnOn').mockImplementation(async () => {
    opens = true;
    return open();
  });
  // The tab for signing in. A test that looks at it puts its own in place.
  vi.spyOn(window, 'open').mockReturnValue(null);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('shows a code with a link that carries it after the #, where no server sees it', async () => {
  render(<SiteLinkPanel onError={onError} />);
  fireEvent.change(await screen.findByLabelText('Name of this computer in the list'), {
    target: { value: ' Desk ' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  expect(await screen.findByText('ABCD-EFGH')).toBeTruthy();
  expect(siteLinkApi.begin).toHaveBeenCalledWith('Desk');
  const link = screen.getByRole('link', { name: 'projectbot.me/link' }) as HTMLAnchorElement;
  expect(link.href).toBe('https://projectbot.me/link#ABCD-EFGH');
  expect(link.rel).toBe('noreferrer');
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(await screen.findByRole('button', { name: 'Sign in' })).toBeTruthy();
});

it('asks once more, with the address that typed the code, before it links', async () => {
  status = { ...off, state: 'approved', email: 'owner@example.com' };
  render(<SiteLinkPanel onError={onError} />);
  const ask = await screen.findByRole('alertdialog', { name: 'Link this computer?' });
  expect(ask.textContent).toContain('owner@example.com signed in');
  expect(siteLinkApi.confirm).not.toHaveBeenCalled();
  // The same yes lets it be opened from the site, unless the box is cleared.
  expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Yes, link it' }));
  expect(await screen.findByText('Desk')).toBeTruthy();
  expect(screen.getByText('linked')).toBeTruthy();
  expect(siteOpenApi.turnOn).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: 'Let me open it from the site' })).toBeNull();
  expect((screen.getByRole('link', { name: 'Open your account' }) as HTMLAnchorElement).href).toBe(
    'https://projectbot.me/app',
  );
});

it('links without letting it be opened when the box is cleared', async () => {
  status = { ...off, state: 'approved', email: 'owner@example.com' };
  render(<SiteLinkPanel onError={onError} />);
  fireEvent.click(await screen.findByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: 'Yes, link it' }));
  // Linked is not open: that stays a switch of its own.
  expect(await screen.findByRole('button', { name: 'Let me open it from the site' })).toBeTruthy();
  expect(siteOpenApi.turnOn).not.toHaveBeenCalled();
});

it('opens the site in a tab for signing in, with the code after the #', async () => {
  const tab = { location: { replace: vi.fn() }, close: vi.fn() };
  vi.mocked(window.open).mockReturnValue(tab as unknown as Window);
  render(<SiteLinkPanel onError={onError} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Sign in' }));
  await screen.findByText('ABCD-EFGH');
  expect(tab.location.replace).toHaveBeenCalledWith('https://projectbot.me/link#ABCD-EFGH');
  expect(tab.close).not.toHaveBeenCalled();
});

it('lets a no take the code back', async () => {
  status = { ...off, state: 'approved', email: 'else@example.com' };
  render(<SiteLinkPanel onError={onError} />);
  fireEvent.click(await screen.findByRole('button', { name: 'No' }));
  expect(siteOpenApi.turnOn).not.toHaveBeenCalled();
  await waitFor(() => expect(siteLinkApi.cancel).toHaveBeenCalled());
  expect(siteLinkApi.confirm).not.toHaveBeenCalled();
  expect(await screen.findByRole('button', { name: 'Sign in' })).toBeTruthy();
});

it('unlinks only after a second yes, and says why it is not as it should be', async () => {
  status = {
    ...off,
    state: 'linked',
    email: 'owner@example.com',
    name: 'Desk',
    problem: 'projectbot.me could not be reached',
  };
  render(<SiteLinkPanel onError={onError} />);
  expect((await screen.findByRole('alert')).textContent).toBe('projectbot.me could not be reached');
  fireEvent.click(screen.getByRole('button', { name: 'Unlink' }));
  expect(siteLinkApi.unlink).not.toHaveBeenCalled();
  const again = await screen.findAllByRole('button', { name: 'Unlink' });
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
