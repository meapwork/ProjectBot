// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BrowserChoice, BrowserState } from '../../../shared/browser';
import { BrowserPanel } from './BrowserPanel';
import { teamApi } from './teamApi';

let feed: { onmessage?: (e: { data: string }) => void; onerror?: () => void; onopen?: () => void };
const state = (more: Partial<BrowserState> = {}): BrowserState => ({
  inputId: 'view-one',
  reopen: null,
  tabs: [
    {
      id: 't',
      title: 'Shop',
      url: 'https://shop.com/',
      active: true,
      pinned: false,
      loading: false,
      canDuplicate: true,
    },
  ],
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
const twoTabs = [
  {
    id: 't1',
    url: 'https://a.example',
    title: 'First',
    active: true,
    pinned: false,
    loading: false,
    canDuplicate: true,
  },
  {
    id: 't2',
    url: 'https://b.example',
    title: 'Second',
    active: false,
    pinned: false,
    loading: false,
    canDuplicate: true,
  },
];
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
    color="#e11d48"
    working={working}
    onVault={() => undefined}
    onSaveSignIn={() => undefined}
    onClose={() => undefined}
  />
);

beforeEach(() => {
  feed = {};
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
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

it('only retries Do it now with the same ID while the draft and action are unchanged', async () => {
  const say = vi.fn().mockRejectedValue(new Error('No reply'));
  render(panel(true, 3, say));
  await show({});
  const box = screen.getByRole('textbox', { name: 'Message Forge' });
  fireEvent.change(box, { target: { value: 'Check' } });
  for (let i = 0; i < 2; i++) {
    fireEvent.click(screen.getByRole('button', { name: 'Do it now' }));
    await screen.findByText('No reply');
  }
  expect(say.mock.calls[1]![2]).toBe(say.mock.calls[0]![2]);
  fireEvent.submit(box.closest('form')!);
  await screen.findByText('No reply');
  expect(say.mock.calls[2]![2]).not.toBe(say.mock.calls[0]![2]);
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
  expect(say).toHaveBeenCalledWith('The blue one', true, expect.any(String));
  await act(async () => undefined);
  expect(box.value).toBe('');
  fireEvent.change(box, { target: { value: 'Then the red one' } });
  fireEvent.submit(box.closest('form')!);
  expect(say).toHaveBeenLastCalledWith('Then the red one', false, expect.any(String));
  expect(say.mock.calls[0]![2]).not.toBe(say.mock.calls[1]![2]);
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

it('lets the owner open a new tab and close tabs when in control', async () => {
  const go = vi.spyOn(teamApi, 'browserGo').mockResolvedValue(state());
  render(panel(false));
  await show({
    control: 'owner',
    tabs: twoTabs,
  });
  fireEvent.click(screen.getByRole('button', { name: 'New tab' }));
  expect(go).toHaveBeenCalledWith(3, { action: 'new' }, 'view-one');
  fireEvent.click(screen.getByRole('button', { name: 'Close Second' }));
  expect(go).toHaveBeenCalledWith(3, { action: 'close', tab: 't2' }, 'view-one');
});

it('focuses the new address only on the matching blank page, even when the reply comes late', async () => {
  const blank = state({ control: 'owner', inputId: 'new-page', url: 'about:blank', title: '' });
  const go = vi.spyOn(teamApi, 'browserGo').mockResolvedValue(blank);
  render(panel(false));
  await show({ control: 'owner' });
  const add = screen.getByRole('button', { name: 'New tab' });
  const address = screen.getByRole<HTMLInputElement>('textbox', { name: 'Address' });
  await act(async () => fireEvent.click(add));
  expect(document.activeElement).not.toBe(address);
  await show(blank);
  expect(document.activeElement).toBe(address);

  let finish!: (value: BrowserState) => void;
  go.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
  add.focus();
  fireEvent.click(add);
  await show({ control: 'owner', inputId: 'later-page' });
  await act(async () => finish({ ...blank, inputId: 'earlier-page' }));
  expect(document.activeElement).toBe(add);
  expect(address.value).toBe('shop.com');
});

it.each(['new', 'close'])(
  'restores focus when %s completes during a feed outage',
  async (action) => {
    let finish!: (value: BrowserState) => void;
    const go = vi
      .spyOn(teamApi, 'browserGo')
      .mockReturnValue(new Promise((resolve) => (finish = resolve)));
    render(panel(false));
    await show({ control: 'owner' });
    const opening = action === 'new';
    const result = state({
      control: 'owner',
      inputId: 'next-view',
      title: '',
      url: opening ? 'about:blank' : '',
      tabs: opening ? [{ ...twoTabs[0]!, url: 'about:blank', title: '', canDuplicate: false }] : [],
      reopen: opening ? null : 't',
    });
    fireEvent.click(screen.getByRole('button', { name: opening ? 'New tab' : 'Close Shop' }));
    await act(async () => feed.onerror!());
    await act(async () => finish(result));
    expect(document.activeElement).toBe(document.body);
    await act(async () => feed.onopen!());
    await show(result);
    expect(document.activeElement).toBe(
      opening
        ? screen.getByRole('textbox', { name: 'Address' })
        : screen.getByRole('button', { name: 'Reopen closed tab' }),
    );
    expect(go).toHaveBeenCalledTimes(1);
  },
);

it('colours tabs by bot, names the profile in the tooltip, and closes on Delete and middle-click', async () => {
  const go = vi.spyOn(teamApi, 'browserGo').mockResolvedValue(state());
  render(panel(false));
  await connect(shared, {
    control: 'owner',
    tabs: twoTabs,
  });
  const first = screen.getByRole('tab', { name: /First/ });
  expect(first.getAttribute('aria-selected')).toBe('true');
  expect(first.getAttribute('title')).toContain('Project browser');
  expect(first.querySelector('.bot-browser-tab-dot')).not.toBeNull();
  fireEvent.keyDown(first, { key: 'Delete' });
  expect(go).toHaveBeenCalledWith(3, { action: 'close', tab: 't1' }, 'view-one');
  const second = screen.getByRole('tab', { name: /Second/ });
  fireEvent(second, new MouseEvent('auxclick', { bubbles: true, button: 1 }));
  expect(go).toHaveBeenCalledWith(3, { action: 'close', tab: 't2' }, 'view-one');
});

it('reorders tabs with the Preview tab strip core: Alt+Arrow and a pointer drag', async () => {
  vi.useFakeTimers();
  const go = vi.spyOn(teamApi, 'browserGo').mockResolvedValue(state());
  render(panel(false));
  await connect(shared, {
    control: 'owner',
    tabs: [
      ...twoTabs,
      {
        id: 't3',
        url: 'https://c.example',
        title: 'Third',
        active: false,
        pinned: false,
        loading: false,
        canDuplicate: true,
      },
    ],
  });
  const first = screen.getByRole('tab', { name: /First/ });
  fireEvent.keyDown(first, { key: 'ArrowRight', altKey: true });
  expect(go).toHaveBeenCalledWith(3, { action: 'move', tab: 't1', to: 1 }, 'view-one');

  const wrappers = screen.getAllByRole('tab').map((tab) => tab.parentElement!);
  wrappers.forEach((w, i) => {
    w.getBoundingClientRect = () =>
      ({
        left: i * 104,
        right: i * 104 + 100,
        width: 100,
        top: 0,
        bottom: 32,
        height: 32,
      }) as DOMRect;
    w.setPointerCapture = () => {};
  });
  fireEvent.pointerDown(wrappers[0]!, {
    button: 0,
    pointerId: 1,
    clientX: 50,
    pointerType: 'mouse',
  });
  fireEvent.pointerMove(wrappers[0]!, { pointerId: 1, clientX: 270 });
  fireEvent.pointerUp(wrappers[0]!, { pointerId: 1, clientX: 270 });
  await vi.advanceTimersByTimeAsync(200);
  expect(go).toHaveBeenCalledWith(3, { action: 'move', tab: 't1', to: 2 }, 'view-one');
  vi.useRealTimers();
});

it('pins a tab from its menu, keeps its short title, and keeps moves inside its group', async () => {
  const go = vi.spyOn(teamApi, 'browserGo').mockResolvedValue(state());
  render(panel(false));
  await connect(shared, {
    control: 'owner',
    tabs: [
      { ...twoTabs[0]!, id: 'p', title: 'Pinned', pinned: true },
      { ...twoTabs[1]!, id: 'u', title: 'Loose' },
    ],
  });
  expect(screen.getByRole('tab', { name: /Pinned/ }).textContent).toContain('Pinned');
  expect(screen.queryByRole('button', { name: 'Close Pinned' })).toBeNull();

  fireEvent.contextMenu(screen.getByRole('tab', { name: /Loose/ }).parentElement!, {
    clientX: 20,
    clientY: 20,
  });
  expect(screen.getByRole<HTMLButtonElement>('menuitem', { name: 'Move left' }).disabled).toBe(
    true,
  );
  fireEvent.click(screen.getByRole('menuitem', { name: 'Pin tab' }));
  expect(go).toHaveBeenCalledWith(3, { action: 'pin', tab: 'u', pinned: true }, 'view-one');

  fireEvent.contextMenu(screen.getByRole('tab', { name: /Pinned/ }).parentElement!, {
    clientX: 20,
    clientY: 20,
  });
  expect(screen.getByRole<HTMLButtonElement>('menuitem', { name: 'Move right' }).disabled).toBe(
    true,
  );
  fireEvent.click(screen.getByRole('menuitem', { name: 'Unpin tab' }));
  expect(go).toHaveBeenCalledWith(3, { action: 'pin', tab: 'p', pinned: false }, 'view-one');
});

it('offers the tab menu only in control, and runs its commands', async () => {
  const go = vi.spyOn(teamApi, 'browserGo').mockResolvedValue(state());
  render(panel(false));
  await connect(shared, {
    control: 'owner',
    tabs: twoTabs,
  });
  fireEvent.contextMenu(screen.getByRole('tab', { name: /Second/ }).parentElement!, {
    clientX: 20,
    clientY: 20,
  });
  fireEvent.click(screen.getByRole('menuitem', { name: 'Reload' }));
  expect(go).toHaveBeenCalledWith(3, { action: 'reload', tab: 't2' }, 'view-one');
  fireEvent.contextMenu(screen.getByRole('tab', { name: /Second/ }).parentElement!, {
    clientX: 20,
    clientY: 20,
  });
  fireEvent.click(screen.getByRole('menuitem', { name: 'Move left' }));
  expect(go).toHaveBeenCalledWith(3, { action: 'move', tab: 't2', to: 0 }, 'view-one');
  fireEvent.contextMenu(screen.getByRole('tab', { name: /Second/ }).parentElement!, {
    clientX: 20,
    clientY: 20,
  });
  fireEvent.click(screen.getByRole('menuitem', { name: 'Clear site data' }));
  const dialog = screen.getByRole('dialog');
  expect(dialog.textContent).toContain('Clear site data for https://b.example?');
  expect(dialog.textContent).toContain('Project browser');
  await act(async () => {
    fireEvent.click(within(dialog).getByRole('button', { name: 'Clear site data' }));
  });
  expect(go).toHaveBeenCalledWith(
    3,
    { action: 'clear', tab: 't2', origin: 'https://b.example' },
    'view-one',
  );
  expect(screen.queryByRole('dialog')).toBeNull();

  await connect(shared, {
    control: 'bot',
    tabs: twoTabs,
  });
  fireEvent.contextMenu(screen.getByRole('tab', { name: /First/ }).parentElement!, {
    clientX: 20,
    clientY: 20,
  });
  expect(screen.queryByRole('menu')).toBeNull();
  expect(screen.queryByRole('button', { name: 'New tab' })).toBeNull();
  expect(
    screen.getByRole<HTMLButtonElement>('tab', { name: /First/ }).getAttribute('aria-disabled'),
  ).toBe('true');
});

it('shows a clear failure even if the site tabs have already closed', async () => {
  let fail!: (error: Error) => void;
  vi.spyOn(teamApi, 'browserGo').mockReturnValue(new Promise((_, reject) => (fail = reject)));
  render(panel(false));
  await connect(shared, { control: 'owner' });
  fireEvent.click(screen.getByRole('button', { name: 'Tab actions' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Clear site data' }));
  const dialog = screen.getByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Clear site data' }));
  await show({ control: 'owner', tabs: [], inputId: 'empty-page', url: '' });
  await act(async () => fail(new Error('Could not clear the site.')));
  expect(screen.getByRole('alert').textContent).toContain('Could not clear the site.');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('lists pages by site, marks the current tab and reaches the same commands without a right click', async () => {
  const go = vi.spyOn(teamApi, 'browserGo').mockResolvedValue(state());
  render(panel(false));
  const tabs = [
    { ...twoTabs[0]!, pinned: true },
    { ...twoTabs[1]!, loading: true },
    { ...twoTabs[1]!, id: 't3', title: 'Third' },
  ];
  await connect(shared, { control: 'owner', inputId: 'view-owner', tabs, reopen: 'closed' });
  const first = screen.getByRole('tab', { name: 'First, pinned' });
  const second = screen.getByRole('tab', { name: /Second/ });
  expect(second.getAttribute('aria-busy')).toBe('true');
  expect(first.getAttribute('aria-description')).toContain('Project browser');
  expect(first.getAttribute('aria-controls')).toBe(screen.getByRole('tabpanel').id);
  expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(first.id);
  const list = screen.getByRole('button', { name: 'Tabs and actions' });
  fireEvent.click(list);
  expect(screen.getByRole('menuitem', { name: 'Actions for First' }).textContent).toContain(
    'Project browser',
  );
  expect(screen.getByRole('menuitem', { name: 'First, pinned' }).getAttribute('aria-current')).toBe(
    'true',
  );
  expect(screen.getByRole('menuitem', { name: 'Second' }).textContent).toContain(
    'https://b.example',
  );
  fireEvent.click(screen.getByRole('menuitem', { name: 'Second' }));
  expect(go).toHaveBeenLastCalledWith(3, { action: 'show', tab: 't2' }, 'view-owner');
  expect(document.activeElement).toBe(second);
  fireEvent.click(list);
  fireEvent.click(screen.getByRole('menuitem', { name: 'Actions for First' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'New tab to the right' }));
  expect(go).toHaveBeenLastCalledWith(3, { action: 'new', after: 't1' }, 'view-owner');
  const pick = (label: string) => {
    fireEvent.keyDown(second, { key: 'F10', shiftKey: true });
    fireEvent.click(screen.getByRole('menuitem', { name: label }));
  };
  pick('Duplicate');
  expect(go).toHaveBeenLastCalledWith(3, { action: 'duplicate', tab: 't2' }, 'view-owner');
  pick('Close other tabs');
  expect(go).toHaveBeenLastCalledWith(
    3,
    { action: 'close-others', tab: 't2', targets: ['t3'] },
    'view-owner',
  );
  pick('Close tabs to the right');
  expect(go).toHaveBeenLastCalledWith(
    3,
    { action: 'close-right', tab: 't2', targets: ['t3'] },
    'view-owner',
  );
  pick('Reopen closed tab');
  expect(go).toHaveBeenLastCalledWith(3, { action: 'reopen', tab: 'closed' }, 'view-owner');
  fireEvent.contextMenu(screen.getByRole('tab', { name: 'Third' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Close tabs to the left' }));
  expect(go).toHaveBeenLastCalledWith(
    3,
    { action: 'close-left', tab: 't3', targets: ['t2'] },
    'view-owner',
  );
});

it.each(['last', null])(
  'keeps the keyboard in the browser after the last tab closes (reopen %s)',
  async (reopen) => {
    const empty = state({ control: 'owner', inputId: 'empty', tabs: [], url: '', reopen });
    const go = vi.spyOn(teamApi, 'browserGo').mockResolvedValue(empty);
    render(panel(false));
    await show({ control: 'owner' });
    const tab = screen.getByRole('tab');
    tab.focus();
    await act(async () => fireEvent.keyDown(tab, { key: 'Delete' }));
    expect(document.activeElement).toBe(tab);
    await show(empty);
    if (!reopen) {
      expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Address' }));
      return;
    }
    const button = screen.getByRole('button', { name: 'Reopen closed tab' });
    expect(document.activeElement).toBe(button);
    // The restored page can replace its initial document before the reply arrives.
    const restored = state({ control: 'owner', inputId: 'reopened' });
    go.mockResolvedValue({ ...restored, inputId: 'opening' });
    await act(async () => fireEvent.click(button));
    await show(restored);
    expect(document.activeElement).toBe(screen.getByRole('tab'));
    screen.getByRole('tab').blur();
    await show({ ...restored, inputId: 'later' });
    expect(document.activeElement).toBe(document.body);
  },
);

it('can reopen the last page from an empty browser and has no history after handoff', async () => {
  const go = vi.spyOn(teamApi, 'browserGo').mockResolvedValue(state());
  render(panel(false));
  await connect(shared, { control: 'owner', tabs: [], url: '', reopen: 'last' });
  fireEvent.click(screen.getByRole('button', { name: 'Reopen closed tab' }));
  expect(go).toHaveBeenCalledExactlyOnceWith(3, { action: 'reopen', tab: 'last' }, 'view-one');
  await show({ control: 'bot', tabs: [], url: '', inputId: 'view-two' });
  expect(screen.queryByRole('button', { name: 'Reopen closed tab' })).toBeNull();
});

it('explains the limit and does not offer to duplicate a sign-in callback', async () => {
  render(panel(false));
  const first = { ...twoTabs[0]!, canDuplicate: false };
  await connect(shared, { control: 'owner', tabs: [first] });
  fireEvent.click(screen.getByRole('button', { name: 'Tab actions' }));
  expect(screen.getByRole<HTMLButtonElement>('menuitem', { name: 'Duplicate' }).disabled).toBe(
    true,
  );
  const tabs = [
    first,
    ...Array.from({ length: 4 }, (_, i) => ({ ...twoTabs[1]!, id: 'page-' + i })),
  ];
  await show({ control: 'owner', tabs, reopen: 'last' });
  expect(screen.queryByRole('menu')).toBeNull();
  const add = screen.getByRole<HTMLButtonElement>('button', { name: 'New tab' });
  expect(add.disabled).toBe(true);
  expect(add.textContent).toBe('5/5');
  expect(add.title).toContain('Close one');
  fireEvent.contextMenu(screen.getAllByRole('tab')[1]!);
  for (const name of ['New tab to the right', 'Duplicate', 'Reopen closed tab'])
    expect(screen.getByRole<HTMLButtonElement>('menuitem', { name }).disabled).toBe(true);
});

it('dismisses old actions and the site confirmation when the view changes or control returns to the bot', async () => {
  const go = vi.spyOn(teamApi, 'browserGo').mockResolvedValue(state());
  render(panel(false));
  const owner = { control: 'owner' as const, tabs: twoTabs };
  await connect(shared, owner);
  const clear = () => {
    fireEvent.contextMenu(screen.getByRole('tab', { name: 'Second' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Clear site data' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
  };
  clear();
  await show({ ...owner, tabs: [twoTabs[0]!, { ...twoTabs[1]!, url: 'https://other.example' }] });
  expect(screen.queryByRole('dialog')).toBeNull();
  clear();
  await show({ ...owner, inputId: 'new-view' });
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Tabs and actions' }));
  await show({ ...owner, control: 'bot' });
  expect(screen.queryByRole('menu')).toBeNull();
  const first = screen.getByRole('tab', { name: 'First' });
  fireEvent.keyDown(first, { key: 'ArrowRight' });
  expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Second' }));
  fireEvent.click(first);
  fireEvent.keyDown(first, { key: 'Delete' });
  fireEvent.keyDown(first, { key: 'ArrowRight', altKey: true });
  fireEvent(first, new MouseEvent('auxclick', { bubbles: true, button: 1 }));
  expect(go).not.toHaveBeenCalled();
});

const shared: BrowserChoice = {
  current: 'project',
  source: 'project',
  projectId: 7,
  projectDefault: 'project',
  name: '',
  enabled: true,
  signInPages: [
    { name: 'Google', url: 'https://accounts.google.com/' },
    { name: 'GitHub', url: 'https://github.com/login' },
    { name: 'Microsoft', url: 'https://login.live.com/' },
  ],
};

const connect = async (profile: BrowserChoice, more: Partial<BrowserState> = {}) =>
  act(async () => {
    feed.onmessage!({ data: JSON.stringify({ v: ++v, profile, state: state(more), image: null }) });
  });

async function chooseBrowser(name: RegExp) {
  fireEvent.click(await screen.findByRole('button', { name: 'Signed in to websites' }));
  fireEvent.click((await screen.findByRole('option', { name })).querySelector('button')!);
}

it('offers website sign-ins in the owner’s empty browser, only when browsing is allowed', async () => {
  const go = vi.spyOn(teamApi, 'browserGo').mockResolvedValue(state());
  render(panel(false));
  const empty = { tabs: [], url: '', title: '' };
  await connect({ ...shared, enabled: false }, empty);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Take over' }).disabled).toBe(true);
  expect(screen.queryByRole('button', { name: 'Google' })).toBeNull();
  await connect(shared, empty);
  expect(screen.queryByRole('button', { name: 'Google' })).toBeNull();
  await connect({ ...shared, signInPages: [] }, { ...empty, control: 'owner' });
  expect(screen.queryByRole('button', { name: 'Google' })).toBeNull();
  expect(screen.getByText('Type a website address above.')).toBeTruthy();
  await connect(shared, { ...empty, control: 'owner' });
  const sites = {
    Google: 'https://accounts.google.com/',
    GitHub: 'https://github.com/login',
    Microsoft: 'https://login.live.com/',
  };
  for (const [site, url] of Object.entries(sites)) {
    fireEvent.click(screen.getByRole('button', { name: site }));
    expect(go).toHaveBeenLastCalledWith(3, { action: 'go', url }, 'view-one');
  }
  await show({ control: 'owner', url: 'about:blank', title: '', inputId: 'fresh-page' });
  expect(screen.getByRole('button', { name: 'Google' })).toBeTruthy();
  expect(screen.queryByLabelText('Type into the page of Forge')).toBeNull();
});

it('shows the full site origin during sign-in even while editing the address on a small screen', async () => {
  render(panel(false));
  await show({ control: 'owner', url: 'https://accounts.example.test:8443/path?continue=shop' });
  const address = screen.getByRole('textbox', { name: 'Address' });
  fireEvent.change(address, { target: { value: 'store.test' } });
  expect(screen.getByText('https://accounts.example.test:8443')).toBeTruthy();
  await show({ control: 'owner', url: 'http://shop.test/path', inputId: 'next-page' });
  expect(screen.getByText('http://shop.test')).toBeTruthy();
  expect(screen.queryByText('https://accounts.example.test:8443')).toBeNull();
  await show({ url: 'http://shop.test/path' });
  expect(screen.queryByText('http://shop.test')).toBeNull();
});

it('explains a Google refusal to the owner only on the rejected page', async () => {
  render(panel(false));
  const url = 'https://accounts.google.com/v3/signin/rejected?continue=example';
  await show({ url });
  expect(screen.queryByRole('alert')).toBeNull();
  await show({ control: 'owner', url });
  expect(screen.getByRole('alert').textContent).toContain('Google declined this browser');
  await show({ control: 'owner', url: 'https://accounts.google.com/v3/signin/identifier' });
  expect(screen.queryByRole('alert')).toBeNull();
});

it('shows who shares a browser and switches only this bot after a warning', async () => {
  vi.spyOn(teamApi, 'browserProfile').mockResolvedValue(shared);
  vi.spyOn(teamApi, 'browsers').mockResolvedValue([
    { id: null, name: '', usedBy: ['Atlas', 'Forge'] },
  ]);
  const change = vi
    .spyOn(teamApi, 'changeBrowser')
    .mockResolvedValue({ ...shared, current: 'own', source: 'override' });
  const { container } = render(panel(false));
  await connect(shared);
  await show({});
  fireEvent.click(screen.getByRole('button', { name: 'Browser for Forge, Project browser' }));
  expect(await screen.findByText(/Atlas and Forge use the project browser/)).toBeTruthy();
  const picker = screen.getByRole('button', { name: 'Signed in to websites' });
  fireEvent.click(picker);
  expect(screen.getByRole('listbox')).toBeTruthy();
  expect(fireEvent.keyDown(document.activeElement!, { key: 'Escape' })).toBe(false);
  expect(screen.queryByRole('listbox')).toBeNull();
  expect(document.activeElement).toBe(picker);
  await chooseBrowser(/On its own/);
  expect(screen.getByText(/Only Forge can use/)).toBeTruthy();
  expect(screen.getByText(/closes Forge’s tabs in every chat/)).toBeTruthy();
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Switch browser' }));
  await screen.findByRole('button', { name: 'Browser for Forge, Only Forge' });
  expect(change).toHaveBeenCalledWith(3, shared, 'own');
  expect(container.querySelector('.bot-browser-picture img')).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('does not switch under the owner or silently apply a stale choice', async () => {
  const own: BrowserChoice = { ...shared, current: 'own', source: 'override' };
  vi.spyOn(teamApi, 'browserProfile').mockResolvedValue(own);
  vi.spyOn(teamApi, 'browsers').mockResolvedValue([{ id: null, name: '', usedBy: ['Atlas'] }]);
  const change = vi
    .spyOn(teamApi, 'changeBrowser')
    .mockRejectedValue(new Error('The browser choice has changed.'));
  render(panel(false));
  await connect(own, { control: 'owner' });
  fireEvent.click(screen.getByRole('button', { name: /Browser for Forge/ }));
  await chooseBrowser(/Follow project rules/);
  const save = screen.getByRole<HTMLButtonElement>('button', { name: 'Switch browser' });
  expect(save.disabled).toBe(true);
  expect(screen.getByText(/Give Forge the browser back/)).toBeTruthy();
  await show({ control: 'bot' });
  expect(save.disabled).toBe(false);
  fireEvent.click(save);
  expect(await screen.findByRole('alert')).toHaveProperty(
    'textContent',
    'The browser choice has changed.',
  );
  expect(change).toHaveBeenCalledWith(3, own, null);
  expect(screen.getByRole('dialog')).toBeTruthy();
});

it('creates a named profile and keeps the choice pending until Switch browser', async () => {
  const before = { ...shared, source: 'custom' as const };
  vi.spyOn(teamApi, 'browserProfile').mockResolvedValue(before);
  vi.spyOn(teamApi, 'browsers').mockResolvedValue([]);
  vi.spyOn(teamApi, 'addBrowserProfile').mockResolvedValue({ id: 19, name: 'Work', usedBy: [] });
  const change = vi
    .spyOn(teamApi, 'changeBrowser')
    .mockResolvedValue({ ...before, current: 19, name: 'Work' });
  render(panel(false));
  await connect(before);
  fireEvent.click(screen.getByRole('button', { name: /Browser for Forge/ }));
  await chooseBrowser(/A new profile/);
  fireEvent.change(screen.getByLabelText('Name of the profile'), { target: { value: 'Work' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add' }));
  const save = await screen.findByRole('button', { name: 'Switch browser' });
  expect(change).not.toHaveBeenCalled();
  expect(teamApi.addBrowserProfile).toHaveBeenCalledWith(7, 'Work');
  fireEvent.click(save);
  await screen.findByRole('button', { name: 'Browser for Forge, Profile · Work' });
  expect(change).toHaveBeenCalledWith(3, before, 19);
});

it('drops unflushed input and the old image on a different document of the same tab', async () => {
  const send = vi.spyOn(teamApi, 'browserInput').mockResolvedValue({ editable: null });
  render(panel(false));
  await show({ control: 'owner' });
  fireEvent.input(screen.getByLabelText('Type into the page of Forge'), {
    target: { value: 'discard this' },
  });
  await connect(shared, { control: 'owner', inputId: 'document-two' });
  expect(screen.queryByLabelText('Type into the page of Forge')).toBeNull();
  await show({ control: 'owner', inputId: 'document-two' });
  fireEvent.input(screen.getByLabelText('Type into the page of Forge'), {
    target: { value: 'hello' },
  });
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  expect(send).toHaveBeenCalledWith(3, [{ type: 'text', text: 'hello' }], 'document-two');
});

it('shows the current site after a fast submit and when a sign-in page takes focus', async () => {
  const go = vi.spyOn(teamApi, 'browserGo').mockResolvedValue(state());
  render(panel(false));
  await show({ control: 'owner' });
  const address = screen.getByLabelText<HTMLInputElement>('Address');
  let select!: FrameRequestCallback;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    select = callback;
    return 1;
  });
  const selected = vi.spyOn(address, 'select');
  act(() => address.focus());
  fireEvent.change(address, { target: { value: 'shop.com/account' } });
  fireEvent.submit(address.form!);
  act(() => select(0));
  expect(go).toHaveBeenCalledWith(3, { action: 'go', url: 'shop.com/account' }, 'view-one');
  expect(selected).not.toHaveBeenCalled();
  await show({ control: 'owner', inputId: 'account-view', url: 'https://shop.com/account' });
  expect(address.value).toBe('shop.com/account');
  act(() => address.focus());
  fireEvent.change(address, { target: { value: 'unfinished address' } });
  await show({ control: 'owner', inputId: 'login-view', url: 'https://id.example/signin' });
  expect(address.value).toBe('id.example/signin');
});
