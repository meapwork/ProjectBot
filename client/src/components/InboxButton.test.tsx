// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentSession } from '../../../shared/types';

const state = vi.hoisted(() => ({
  list: [] as unknown[],
  screens: [] as string[],
  bots: { items: [] as unknown[], sessions: [] as number[] },
}));
vi.mock('../team/teamApi', () => ({
  teamApi: {
    waiting: vi.fn(async () => state.bots),
    teams: vi.fn(async () => [{ agents: [{ id: 1, avatarImage: 'data:image/png;base64,AAAA' }] }]),
    hideFollowUp: vi.fn(async () => undefined),
    answerAsk: vi.fn(async () => ({})),
    markRead: vi.fn(async () => ({})),
    readRoom: vi.fn(async () => ({})),
  },
}));
vi.mock('../api', () => ({
  api: {
    listAllSessions: vi.fn(async () => state.list),
    listProjects: vi.fn(async () => [{ id: 1, name: 'Alpha' }]),
    goalEvents: vi.fn(async () => []),
    // Each read takes the next screen; the last one repeats.
    sessionScreen: vi.fn(async () => ({
      text: state.screens.length > 1 ? state.screens.shift()! : (state.screens[0] ?? ''),
    })),
    sessionTranscript: vi.fn(async () => ({
      items: [
        { id: 'u', kind: 'user', text: 'fix it', at: null },
        { id: 'a', kind: 'assistant', text: '## Done\n\nThe **login** bug is fixed.', at: null },
      ],
      next: 0,
      reset: false,
    })),
    sendSessionInput: vi.fn(async () => ({ queued: false })),
    restartSession: vi.fn(async () => ({})),
  },
}));

import { api } from '../api';
import { teamApi } from '../team/teamApi';
import { siteOpenApi } from './siteLinkApi';
import { InboxButton, inboxItems } from './InboxButton';

beforeEach(() => {
  localStorage.clear();
  state.bots = { items: [], sessions: [] };
  vi.mocked(api.sendSessionInput).mockClear();
  vi.mocked(teamApi.teams).mockClear();
});
afterEach(cleanup);

const s = (id: number, patch: Partial<AgentSession>) =>
  ({
    id,
    name: `s${id}`,
    projectId: 1,
    providerId: 'claude',
    terminal: 'pty',
    status: 'running',
    tailState: 'idle',
    cardKey: null,
    lastInputAt: null,
    lastOutputAt: null,
    ...patch,
  }) as AgentSession;

const MENU = [
  'Do you want to make this edit to app.ts?',
  '❯ 1. Yes',
  '  2. No, and tell Claude what to do differently',
  'Esc to cancel',
].join('\n');

const show = () =>
  render(
    <MemoryRouter>
      <InboxButton />
    </MemoryRouter>,
  );

describe('inboxItems', () => {
  it('lists decisions, failures, limits, then finished turns, skipping the rest', () => {
    const items = inboxItems([
      s(1, { restartProgress: 'failed' }),
      s(2, { tailState: 'input' }),
      s(3, {}), // idle, never messaged
      s(4, { tailState: 'input', status: 'exited' }),
      s(5, { tailState: 'input', orchestratorId: 'o' }),
      s(6, { lastInputAt: '2026-01-01T00:00:00Z', lastOutputAt: '2026-01-01T00:05:00Z' }),
      s(7, { usageLimit: { resetsAt: null } }),
      // Still working on your message.
      s(8, {
        tailState: 'running',
        lastInputAt: '2026-01-01T00:00:00Z',
        lastOutputAt: '2026-01-01T00:05:00Z',
      }),
      // Idle, and its reply asks you something (PM-298).
      s(9, {
        question: 'Do you want me to build that next?',
        lastInputAt: '2026-01-01T00:00:00Z',
        lastOutputAt: '2026-01-01T00:05:00Z',
      }),
    ]);
    expect(items.map((i) => [i.session.id, i.reason])).toEqual([
      [2, 'input'],
      [9, 'asked'],
      [1, 'restart-failed'],
      [7, 'limit'],
      [6, 'finished'],
    ]);
    expect(items[4]!.key).toBe('6:finished:2026-01-01T00:00:00Z');
  });
});

describe('InboxButton', () => {
  it('lists what bots ask and answer, and gives a permission on the spot', async () => {
    const bot = { project: 'Alpha', agentId: 1, roomId: null, where: null, at: null, ask: null };
    const ask = {
      id: 'p',
      kind: 'approval',
      title: 'Run a command',
      detail: 'npm test',
      questions: [],
    };
    state.list = [s(7, { tailState: 'input', name: 'Forge' })];
    state.bots = {
      items: [
        { ...bot, key: 'a', kind: 'asks', threadId: 5, name: 'Forge', text: 'Run a command', ask },
        { ...bot, key: 'b', kind: 'news', threadId: 6, name: 'Atlas', text: '**Done**, all green' },
        {
          ...bot,
          key: 'c',
          kind: 'news',
          threadId: 8,
          roomId: 4,
          name: 'Launch',
          text: 'Iris: Yes',
        },
      ],
      sessions: [7],
    };
    show();
    const bell = await screen.findByRole('button', { name: 'Inbox, 3 waiting for you' });
    expect(teamApi.teams).not.toHaveBeenCalled();
    fireEvent.click(bell);
    await waitFor(() =>
      expect(document.querySelector('.inbox-bot img.agent-avatar')?.getAttribute('src')).toBe(
        'data:image/png;base64,AAAA',
      ),
    );
    expect(document.title).toBe('(3) ProjectBot');
    // Its session is not listed a second time, as a terminal.
    expect(screen.getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual([
      '/bots?chat=5',
      '/bots?chat=6',
      '/bots?chat=c4',
    ]);
    expect(screen.getByText('npm test')).toBeTruthy();
    expect(screen.getByText('Done, all green')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
    await waitFor(() => expect(teamApi.answerAsk).toHaveBeenCalledWith(5, 'p', true, undefined));
    // What is asked stays until it is answered; the rest counts as read.
    fireEvent.click(screen.getByRole('button', { name: 'Mark all seen' }));
    await waitFor(() => expect(teamApi.readRoom).toHaveBeenCalledWith(4));
    expect(vi.mocked(teamApi.markRead).mock.calls).toEqual([[6]]);
  });

  it('notifies of a new answer once, when the owner is elsewhere', async () => {
    const shown: string[] = [];
    class Fake {
      static permission = 'granted';
      onclick: (() => void) | null = null;
      close = () => undefined;
      constructor(title: string, options: { body: string }) {
        shown.push(`${title} | ${options.body}`);
      }
    }
    vi.stubGlobal('Notification', Fake);
    vi.stubGlobal('isSecureContext', true);
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    localStorage.setItem('pm.inbox.notify', '1');
    state.list = [];
    const news = { project: 'Alpha', agentId: 1, roomId: null, where: null, at: null, ask: null };
    state.bots.items = [
      { ...news, key: 'news:6:1', kind: 'news', threadId: 6, name: 'Atlas', text: '**Done**' },
    ];
    show();
    await waitFor(() => expect(shown).toEqual(['Atlas answered | Alpha: Done']));
    cleanup();
    show();
    await screen.findByRole('button', { name: 'Inbox, 1 waiting for you' });
    expect(shown).toHaveLength(1);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('shows the question and answers it in place after re-reading the screen', async () => {
    state.list = [s(7, { tailState: 'input', name: 'Fix login', cardKey: 'PM-9' })];
    state.screens = [MENU];
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Inbox, 1 waiting for you' }));
    const row = await screen.findByRole('link', { name: /Fix login · PM-9/ });
    expect(row.getAttribute('href')).toBe('/workspace?open=7');
    expect(await screen.findByText('Do you want to make this edit to app.ts?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '1. Yes' }));
    await waitFor(() => expect(api.sendSessionInput).toHaveBeenCalledWith(7, '1'));
    expect(await screen.findByText('1. Yes: sent.')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('does not answer when the prompt changed in the meantime', async () => {
    state.list = [s(7, { tailState: 'input' })];
    state.screens = [MENU, 'Allow network access?\n❯ 1. Allow\n  2. Deny\nEsc to cancel'];
    show();
    fireEvent.click(await screen.findByRole('button', { name: /Inbox/ }));
    fireEvent.click(await screen.findByRole('button', { name: '1. Yes' }));
    expect(await screen.findByText(/The prompt changed/)).toBeTruthy();
    expect(api.sendSessionInput).not.toHaveBeenCalled();
    expect(await screen.findByRole('button', { name: '1. Allow' })).toBeTruthy();
  });

  it('shows a finished reply, sends a reply, and remembers what was seen', async () => {
    state.list = [
      s(3, {
        name: 'Docs',
        lastInputAt: '2026-01-01T00:00:00Z',
        lastOutputAt: '2026-01-01T00:05:00Z',
      }),
    ];
    state.screens = ['> '];
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Inbox, 1 waiting for you' }));
    expect(await screen.findByText('Done The login bug is fixed.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Reply to Docs'), { target: { value: 'ship it' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(api.sendSessionInput).toHaveBeenLastCalledWith(3, '\r'));
    expect(api.sendSessionInput).toHaveBeenCalledWith(3, '\x1b[200~ship it\x1b[201~');
    // Answering marks it seen: the badge clears, and stays cleared after a reload.
    expect(await screen.findByRole('button', { name: 'Inbox, nothing new' })).toBeTruthy();
    cleanup();
    show();
    expect(await screen.findByRole('button', { name: 'Inbox, nothing new' })).toBeTruthy();
  });

  it('shows the question a reply asks, and answers it with a reply', async () => {
    state.list = [
      s(4, {
        name: 'Jobs',
        question: 'Do you want me to build that next?',
        lastInputAt: '2026-01-01T00:00:00Z',
        lastOutputAt: '2026-01-01T00:05:00Z',
      }),
    ];
    state.screens = ['❯ '];
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Inbox, 1 waiting for you' }));
    expect(await screen.findByText(/· Asks you something/)).toBeTruthy();
    expect(screen.getByText('Do you want me to build that next?')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Reply to Jobs'), { target: { value: 'yes' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(api.sendSessionInput).toHaveBeenCalledWith(4, '[200~yes[201~'));
  });

  it('filters by chip, and a chip with nothing left falls back to All', async () => {
    state.list = [
      s(2, { tailState: 'input', name: 'Ask' }),
      s(3, {
        name: 'Done',
        lastInputAt: '2026-01-01T00:00:00Z',
        lastOutputAt: '2026-01-01T00:05:00Z',
      }),
    ];
    state.screens = [MENU];
    show();
    fireEvent.click(await screen.findByRole('button', { name: /Inbox, 2 waiting/ }));
    const group = await screen.findByRole('group', { name: 'Show in the inbox' });
    expect([...group.querySelectorAll('button')].map((b) => b.textContent)).toEqual([
      'All2',
      'New2',
      'Decisions1',
      'Your turn1',
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Your turn (1)' }));
    expect(screen.queryByRole('link', { name: 'Ask' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Done' })).toBeTruthy();
    expect(localStorage.getItem('pm.inbox.filter')).toBe('finished');
    // Everything seen: the New chip has nothing, so choosing it shows All.
    fireEvent.click(screen.getByRole('button', { name: 'Mark all seen' }));
    fireEvent.click(screen.getByRole('button', { name: 'New (0)' }));
    expect(screen.getByRole('link', { name: 'Ask' })).toBeTruthy();
  });

  it('asks about a browser that opened this computer, and signs it out when told', async () => {
    state.list = [];
    const at = new Date().toISOString();
    const browser = { id: 'b1', label: 'Safari on Mac', createdAt: at, seenAt: at, isNew: true };
    state.bots = { items: [], sessions: [], browsers: [browser] } as typeof state.bots;
    const signOut = vi.spyOn(siteOpenApi, 'signOut').mockImplementation(async () => {
      state.bots = { items: [], sessions: [] };
      return {} as never;
    });
    render(<InboxButton />, { wrapper: MemoryRouter });
    fireEvent.click(await screen.findByRole('button', { name: 'Inbox, 1 waiting for you' }));
    expect(screen.getByText('Safari on Mac')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Sign it out' }));
    expect(await screen.findByRole('button', { name: 'Inbox, nothing new' })).toBeTruthy();
    expect(signOut).toHaveBeenCalledWith('b1');
  });

  it('lists what bots left open without counting it, and closes one', async () => {
    state.list = [];
    const at = new Date().toISOString();
    const open = [1, 2, 3, 4].map((id) => ({
      id,
      projectId: 7,
      project: 'Shop',
      agentId: 1,
      threadId: 5,
      name: 'Atlas',
      where: null,
      text: `Matter ${id}`,
      at,
    }));
    state.bots = { items: [], sessions: [], open } as typeof state.bots;
    const hide = vi.mocked(teamApi.hideFollowUp).mockImplementation(async () => {
      state.bots = { items: [], sessions: [], open: open.slice(1) } as typeof state.bots;
    });
    render(<InboxButton />, { wrapper: MemoryRouter });
    fireEvent.click(await screen.findByRole('button', { name: 'Inbox, nothing new' }));
    expect(await screen.findByText('Matter 1')).toBeTruthy();
    expect(screen.queryByText('Matter 4')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show all 4' }));
    expect(screen.getByText('Matter 4')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Done: Matter 1' }));
    await waitFor(() => expect(screen.queryByText('Matter 1')).toBeNull());
    expect(hide).toHaveBeenCalledWith(7, 'note:1');
    state.bots = { items: [], sessions: [] };
  });

  it('warns of a nearly full disk, which Mark seen quiets and does not hide', async () => {
    state.list = [];
    const disk = 'Drive C: has less than 2 GB free.';
    state.bots = { items: [], sessions: [], disk } as typeof state.bots;
    render(<InboxButton />, { wrapper: MemoryRouter });
    fireEvent.click(await screen.findByRole('button', { name: 'Inbox, 1 waiting for you' }));
    expect(screen.getByRole('region', { name: 'Disk space' }).textContent).toContain(disk);
    fireEvent.click(screen.getByRole('button', { name: 'Mark seen' }));
    expect(screen.getByRole('button', { name: 'Inbox, nothing new' })).toBeTruthy();
    expect(screen.getByText(disk)).toBeTruthy();
    state.bots = { items: [], sessions: [] };
  });

  it('tells of backups that fail until it was seen, and again when it is another reason', async () => {
    state.list = [];
    const say = (backups: string | null) =>
      (state.bots = { items: [], sessions: [], backups } as typeof state.bots);
    say('There is no backup. The disk is nearly full: D:/');
    const { unmount } = render(<InboxButton />, { wrapper: MemoryRouter });
    fireEvent.click(await screen.findByRole('button', { name: 'Inbox, 1 waiting for you' }));
    expect(screen.getByText(/disk is nearly full/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open backups' }).getAttribute('href')).toBe(
      '/settings?tab=backups',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Mark seen' }));
    expect(screen.getByRole('button', { name: 'Inbox, nothing new' })).toBeTruthy();
    // It is still there to read.
    expect(screen.getByText(/disk is nearly full/)).toBeTruthy();
    unmount();
    say('There is no backup. The folder is not there: D:/');
    render(<InboxButton />, { wrapper: MemoryRouter });
    expect(await screen.findByRole('button', { name: 'Inbox, 1 waiting for you' })).toBeTruthy();
    state.bots = { items: [], sessions: [] };
  });

  it('says nothing is waiting when nothing is', async () => {
    state.list = [s(1, {})];
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Inbox, nothing new' }));
    expect(screen.getByText(/Nothing is waiting/)).toBeTruthy();
  });
});

describe('desktop notifications (PM-429)', () => {
  it('turns on with permission, skips what already waits, then notifies a new decision in the background', async () => {
    const shown: { title: string; tag?: string }[] = [];
    class FakeNotification {
      static permission: NotificationPermission = 'default';
      static requestPermission = vi.fn(async () => {
        FakeNotification.permission = 'granted';
        return 'granted' as NotificationPermission;
      });
      onclick: (() => void) | null = null;
      constructor(title: string, options?: NotificationOptions) {
        shown.push({ title, tag: options?.tag });
      }
      close() {}
    }
    vi.stubGlobal('Notification', FakeNotification);
    Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    state.list = [s(1, { tailState: 'input' })];
    try {
      show();
      fireEvent.click(await screen.findByRole('button', { name: /Inbox/ }));
      fireEvent.click(await screen.findByRole('button', { name: 'Notify me' }));
      await screen.findByRole('button', { name: 'Notifications on' });
      expect(localStorage.getItem('pm.inbox.notify')).toBe('1');
      // The first look only records session 1: it is already in the Inbox.
      await waitFor(() => expect(localStorage.getItem('pm.inbox.notified')).toContain('1:input'));
      expect(shown).toEqual([]);
      state.list = [s(1, { tailState: 'input' }), s(2, { tailState: 'input', name: 'Deploy' })];
      await waitFor(
        () => expect(shown.map((n) => n.title)).toEqual(['Deploy needs your decision']),
        {
          timeout: 8000,
        },
      );
    } finally {
      focus.mockRestore();
      vi.unstubAllGlobals();
      state.list = [];
    }
  }, 15000);
});
