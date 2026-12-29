// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BrowserState } from '../../../shared/browser';
import { BrowserPanel } from './BrowserPanel';
import { teamApi } from './teamApi';

let feed: { onmessage?: (e: { data: string }) => void; onerror?: () => void; onopen?: () => void };
const state = (more: Partial<BrowserState> = {}): BrowserState => ({
  tabs: [{ id: 't', title: 'Shop', url: 'https://shop.com/', active: true }],
  url: 'https://shop.com/',
  title: 'Shop',
  loading: false,
  control: 'bot',
  yielded: false,
  goesOn: false,
  doing: null,
  pointer: null,
  mark: null,
  asked: null,
  wantsSignIn: false,
  signIn: null,
  press: null,
  width: 1280,
  height: 800,
  ...more,
});
let v = 0;
const show = (more: Partial<BrowserState>) =>
  act(async () => {
    feed.onmessage!({ data: JSON.stringify({ v: ++v, state: state(more), image: 'eA==' }) });
    await Promise.resolve();
  });
const panel = (working = true, threadId = 3, onSay?: () => Promise<void>) => (
  <BrowserPanel
    threadId={threadId}
    onSay={onSay}
    name="Forge"
    working={working}
    onVault={() => undefined}
    onSaveSignIn={() => undefined}
    onClose={() => undefined}
  />
);

beforeEach(() => {
  feed = {};
  class Feed {
    static CLOSED = 2;
    readyState = 1;
    constructor() {
      feed = this as never;
    }
    close() {}
  }
  vi.stubGlobal('EventSource', Feed);
  HTMLImageElement.prototype.decode = () => Promise.resolve();
  vi.spyOn(teamApi, 'browserShown').mockResolvedValue(undefined);
  vi.spyOn(teamApi, 'stop').mockResolvedValue(undefined as never);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('drops an unfinished picture when the last tab closes', async () => {
  let finish!: () => void;
  HTMLImageElement.prototype.decode = () => new Promise<void>((resolve) => (finish = resolve));
  const { container } = render(panel());
  await show({});
  await act(async () => {
    feed.onmessage!({ data: JSON.stringify({ v: ++v, state: state({ tabs: [] }), image: null }) });
    finish();
  });
  expect(container.querySelector('.bot-browser-picture img')).toBeNull();
  expect(teamApi.browserShown).toHaveBeenCalledTimes(1);
});

it('ignores an old connection even when its picture has a higher number', async () => {
  let finish!: () => void;
  HTMLImageElement.prototype.decode = () => new Promise<void>((resolve) => (finish = resolve));
  const { container } = render(panel());
  await show({});
  await act(async () => {
    feed.onerror!();
    feed.onopen!();
    finish();
  });
  expect(teamApi.browserShown).not.toHaveBeenCalled();
  HTMLImageElement.prototype.decode = () => Promise.resolve();
  v = 0;
  await show({});
  expect(container.querySelector('.bot-browser-picture img')).toBeTruthy();
  expect(teamApi.browserShown).toHaveBeenCalledTimes(1);
});

it('shows what the bot does and where, and only while it works', async () => {
  const { container, rerender } = render(panel());
  await show({ doing: 'Clicking “Search”', pointer: { x: 320, y: 200 } });
  expect(screen.getByText('Clicking “Search”')).toBeTruthy();
  const pointer = () => container.querySelector<HTMLElement>('.bot-browser-pointer');
  expect(pointer()!.style.left).toBe('25%');
  expect(pointer()!.style.top).toBe('25%');
  rerender(panel(false));
  expect(pointer()).toBeNull();
  expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
});

it('stops the bot with the button, or with Esc twice', async () => {
  render(panel());
  await show({});
  fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
  expect(teamApi.stop).toHaveBeenCalledWith(3);
  const aside = screen.getByRole('complementary');
  fireEvent.keyDown(aside, { key: 'Escape' });
  expect(teamApi.stop).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(aside, { key: 'Escape' });
  expect(teamApi.stop).toHaveBeenCalledTimes(2);
});

it('stops on Esc twice after a click in the picture, and keeps Esc from the page', async () => {
  const yieldTo = vi.spyOn(teamApi, 'browserYield').mockResolvedValue({ editable: null });
  const { rerender } = render(panel());
  await show({});
  const keys = screen.getByRole('textbox', { name: 'Type into the page of Forge' });
  const esc = () => {
    fireEvent.keyDown(keys, { key: 'Escape' });
    fireEvent.keyUp(keys, { key: 'Escape' });
  };
  esc();
  expect(teamApi.stop).not.toHaveBeenCalled();
  esc();
  expect(teamApi.stop).toHaveBeenCalledTimes(1);
  await act(() => new Promise((r) => setTimeout(r, 60)));
  expect(yieldTo).not.toHaveBeenCalled();
  // With nothing to stop, the key is for the page.
  rerender(panel(false));
  esc();
  await waitFor(() => expect(yieldTo).toHaveBeenCalled());
  expect(teamApi.stop).toHaveBeenCalledTimes(1);
});

it('can stop a paused bot whose turn has ended but that would go on by itself', async () => {
  render(panel(false));
  await show({ yielded: true });
  expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
  await show({ yielded: true, goesOn: true });
  fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
  expect(teamApi.stop).toHaveBeenCalledWith(3);
});

it('sends a message from the browser, for later or instead of the work', async () => {
  const say = vi.fn().mockResolvedValue(undefined);
  render(
    <BrowserPanel
      threadId={3}
      name="Forge"
      working
      onSay={say}
      onVault={() => undefined}
      onSaveSignIn={() => undefined}
      onClose={() => undefined}
    />,
  );
  await show({});
  const box = screen.getByRole<HTMLInputElement>('textbox', { name: 'Message Forge' });
  fireEvent.change(box, { target: { value: 'The blue one' } });
  fireEvent.click(screen.getByRole('button', { name: 'Do it now' }));
  expect(say).toHaveBeenCalledWith('The blue one', true);
  await act(async () => undefined);
  expect(box.value).toBe('');
  fireEvent.change(box, { target: { value: 'Then the red one' } });
  fireEvent.submit(box.closest('form')!);
  expect(say).toHaveBeenLastCalledWith('Then the red one', false);
  fireEvent.change(box, { target: { value: 'Next page' } });
  await act(async () => undefined);
  expect(box.value).toBe('Next page');
  await show({ control: 'owner' });
  expect(screen.queryByRole('textbox', { name: 'Message Forge' })).toBeNull();
  await show({ control: 'bot' });
  expect(screen.getByDisplayValue('Next page')).toBeTruthy();
  expect(say).toHaveBeenCalledTimes(2);
});

it('clears a message sent successfully while the owner has control', async () => {
  let finish!: () => void;
  const send = () => new Promise<void>((resolve) => (finish = resolve));
  render(panel(true, 3, send));
  await show({});
  const box = screen.getByRole('textbox', { name: 'Message Forge' });
  fireEvent.change(box, { target: { value: 'Continue' } });
  fireEvent.submit(box.closest('form')!);
  await show({ control: 'owner' });
  await act(async () => finish());
  await show({ control: 'bot' });
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Message Forge' }).value).toBe('');
});

it('keeps a failed send through takeover and drops it on a thread change', async () => {
  let reject!: (e: Error) => void;
  const send = () => new Promise<void>((_, fail) => (reject = fail));
  const { rerender } = render(panel(true, 3, send));
  await show({});
  const box = screen.getByRole('textbox', { name: 'Message Forge' });
  fireEvent.change(box, { target: { value: 'Try again' } });
  fireEvent.submit(box.closest('form')!);
  await show({ control: 'owner' });
  await act(async () => reject(new Error('Offline')));
  expect(screen.queryByText('Offline')).toBeNull();
  await show({ control: 'bot' });
  expect(screen.getByText('Offline')).toBeTruthy();
  expect(screen.getByDisplayValue('Try again')).toBeTruthy();
  rerender(panel(true, 4, send));
  expect(screen.queryByDisplayValue('Try again')).toBeNull();
  expect(screen.queryByText('Offline')).toBeNull();
});

it('leaves Esc to the page while the owner has the browser', async () => {
  render(panel());
  await show({ control: 'owner', pointer: { x: 1, y: 1 } });
  const aside = screen.getByRole('complementary');
  fireEvent.keyDown(aside, { key: 'Escape' });
  fireEvent.keyDown(aside, { key: 'Escape' });
  expect(teamApi.stop).not.toHaveBeenCalled();
  expect(document.querySelector('.bot-browser-pointer')).toBeNull();
});

it('takes the answer about a press where the page is', async () => {
  const allow = vi.spyOn(teamApi, 'browserAllow').mockResolvedValue(undefined);
  render(panel(false));
  await show({ asked: 'May it press “Pay” on shop.com?', press: 'q1' });
  fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
  expect(allow).toHaveBeenCalledWith(3, 'q1', true);
  expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
  await show({ control: 'owner', asked: 'May it press “Pay” on shop.com?', press: 'q1' });
  expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
});

it('shows a bot mark with its note and reads it out, even after the turn ends', async () => {
  const { container } = render(panel(false));
  const mark = {
    id: 'm1',
    x: 128,
    y: 80,
    width: 128,
    height: 40,
    note: 'Export here',
    label: '“Export”',
  };
  await show({ mark });
  expect(container.querySelector('.bot-browser-mark')).toBeTruthy();
  expect(screen.getByText('Export here')).toBeTruthy();
  const live = container.querySelector('[role="status"][aria-live="polite"]');
  expect(live?.textContent).toBe('Forge marked “Export”: Export here');

  await show({ control: 'owner', pointer: { x: 10, y: 10 }, mark });
  expect(container.querySelector('.bot-browser-mark')).toBeTruthy();
  expect(container.querySelector('.bot-browser-pointer')).toBeNull();

  await show({ control: 'owner', mark: null });
  expect(container.querySelector('.bot-browser-mark')).toBeNull();
  expect(live?.textContent).toBe('');
});

it('pauses the bot on a click in the page, and goes on when asked', async () => {
  const yieldTo = vi.spyOn(teamApi, 'browserYield').mockResolvedValue({ editable: null });
  const input = vi.spyOn(teamApi, 'browserInput').mockResolvedValue({ editable: null });
  const go = vi.spyOn(teamApi, 'browserGoOn').mockResolvedValue(state());
  const { container } = render(panel());
  await show({});
  const page = container.querySelector('.bot-browser-screen')!;
  expect(page.classList.contains('is-open')).toBe(true);
  fireEvent.pointerMove(page, { clientX: 4, clientY: 4, pointerType: 'mouse' });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
  expect(yieldTo).not.toHaveBeenCalled();
  fireEvent.pointerDown(page, {
    clientX: 10,
    clientY: 12,
    button: 0,
    buttons: 1,
    pointerType: 'mouse',
  });
  fireEvent.pointerUp(page, {
    clientX: 10,
    clientY: 12,
    button: 0,
    buttons: 0,
    pointerType: 'mouse',
  });
  await waitFor(() => expect(yieldTo).toHaveBeenCalledTimes(1));
  const events = yieldTo.mock.calls[0]![1] as { type: string; kind?: string }[];
  expect(events.map((e) => e.kind)).toEqual(['down', 'up']);
  expect(input).not.toHaveBeenCalled();
  await show({ yielded: true });
  const paused = screen.getByText(/paused because you used the page/);
  expect(paused.getAttribute('role')).toBe('status');
  expect(screen.getByRole('button', { name: 'Take over' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Go on' }));
  await waitFor(() => expect(go).toHaveBeenCalledWith(3));
});

it('opens the browser help guide and closes it on Escape without stopping the bot', async () => {
  render(panel(true));
  await show({});
  const toggle = screen.getByRole('button', { name: 'How to use this browser' });
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByRole('region', { name: 'How to use this browser' })).toBeTruthy();
  expect(screen.getByText('Take over / Give it back')).toBeTruthy();

  const aside = screen.getByRole('complementary');
  fireEvent.keyDown(aside, { key: 'Escape' });
  expect(screen.queryByRole('region', { name: 'How to use this browser' })).toBeNull();
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(teamApi.stop).not.toHaveBeenCalled();
});
