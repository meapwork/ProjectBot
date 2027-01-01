// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TeamAgent } from '../../../shared/team';
import type { ToolServer, ToolSignInState, ToolSuggestion } from '../../../shared/toolServers';
import type { SpecialistView } from '../../../shared/specialists';
import { specialistsApi } from '../components/specialistsApi';
import { teamApi } from './teamApi';
import { KNOWN_SERVICES } from '../../../shared/toolCatalog';
import { CraftSuggestCard, serverName, ToolsPanel } from './ToolsPanel';

const mugs: ToolServer = {
  id: 7,
  projectId: 3,
  name: 'mugs',
  command: null,
  url: 'https://mcp.mugs.example/mcp',
  keys: [],
  keyHeader: null,
  usedBy: 'all',
  signIn: 'ended',
  tools: ['count_mugs'],
  subagents: [],
  without: [],
};
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
  vi.spyOn(teamApi, 'toolSuggestions').mockResolvedValue([]);
  vi.spyOn(teamApi, 'vaultKeys').mockResolvedValue([]);
  vi.spyOn(teamApi, 'apps').mockResolvedValue([]);
  vi.spyOn(teamApi, 'toolSetups').mockResolvedValue({ address: '', ready: [], ours: [] });
  vi.spyOn(specialistsApi, 'list').mockResolvedValue([]);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const pick = (label: string) =>
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${label}`) }));

describe('a service of the list', () => {
  it('needs no address, and goes to its own page to sign in', async () => {
    vi.spyOn(teamApi, 'toolServers').mockResolvedValue([]);
    const save = vi.spyOn(teamApi, 'saveToolServer').mockResolvedValue(mugs);
    const start = vi
      .spyOn(teamApi, 'toolSignIn')
      .mockResolvedValue({ id: 'one', page: 'https://auth.example/go', host: 'auth.example' });
    vi.spyOn(teamApi, 'toolSignInState').mockResolvedValue({ state: 'waiting' });
    vi.spyOn(teamApi, 'cancelToolSignIn').mockResolvedValue(undefined);
    render(<ToolsPanel projectId={3} agents={[]} onVault={() => undefined} />);
    fireEvent.click(
      within(screen.getByRole('region', { name: 'Connected tools' })).getByText('Connect'),
    );
    const go = (name: string) => within(screen.getByRole('dialog')).getByRole('button', { name });
    expect(
      within(screen.getByRole('dialog')).queryByRole('button', { name: 'Connect' }),
    ).toBeNull();
    fireEvent.change(screen.getByLabelText('Search services'), {
      target: { value: 'whiteboards and' },
    });
    expect(
      within(screen.getByRole('list', { name: 'Services' })).getAllByRole('button'),
    ).toHaveLength(1);
    fireEvent.change(screen.getByLabelText('Search services'), { target: { value: '' } });
    pick('Notion');
    expect(screen.getByLabelText('Address').closest('.field')).toHaveProperty('hidden', true);
    fireEvent.click(go('Continue'));
    await screen.findByRole('link', { name: 'Open auth.example' });
    expect(start).toHaveBeenCalledWith(
      3,
      null,
      expect.objectContaining({
        name: 'notion',
        url: 'https://mcp.notion.com/mcp',
        command: null,
        signIn: true,
        client: null,
      }),
    );
    expect(save).not.toHaveBeenCalled();
  });

  it('shows how to register the app where that is needed, and only the first time', async () => {
    vi.spyOn(teamApi, 'toolServers').mockResolvedValue([]);
    const address = 'http://localhost:5480/api/tool-sign-in/back';
    const setups = vi
      .spyOn(teamApi, 'toolSetups')
      .mockResolvedValue({ address, ready: [], ours: [] });
    const start = vi
      .spyOn(teamApi, 'toolSignIn')
      .mockResolvedValue({ id: 'one', page: 'https://auth.example/go', host: 'auth.example' });
    vi.spyOn(teamApi, 'toolSignInState').mockResolvedValue({ state: 'waiting' });
    vi.spyOn(teamApi, 'cancelToolSignIn').mockResolvedValue(undefined);
    const show = () => {
      render(<ToolsPanel projectId={3} agents={[]} onVault={() => undefined} />);
      fireEvent.click(
        within(screen.getByRole('region', { name: 'Connected tools' })).getByText('Connect'),
      );
    };
    show();
    pick('Slack');
    // Slack has to know where to send the owner back to. Google does not.
    expect(await screen.findByText(address)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    pick('Gmail');
    expect(screen.queryByText(address)).toBeNull();
    const set = within(screen.getByRole('region', { name: 'Set up Google' }));
    fireEvent.change(set.getByLabelText('Client ID'), { target: { value: 'mine' } });
    fireEvent.change(set.getByLabelText('Client secret'), { target: { value: 'made-up' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('link', { name: 'Open auth.example' });
    expect(start.mock.lastCall![2]).toMatchObject({
      name: 'gmail',
      signIn: true,
      client: { id: 'mine', secret: 'made-up' },
    });
    cleanup();
    setups.mockResolvedValue({ address, ready: ['google'], ours: [] });
    show();
    pick('Google Calendar');
    expect(await screen.findByRole('button', { name: 'Use another' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Set up Google' })).toBeNull();
    expect(screen.getByText('Can change appointments that others see')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(start).toHaveBeenCalledTimes(2));
    expect(start.mock.lastCall![2]).toMatchObject({ name: 'google-calendar', client: null });
  });

  it('needs no setup where ProjectBot has an app of its own, unless the owner wants theirs', async () => {
    vi.spyOn(teamApi, 'toolServers').mockResolvedValue([]);
    vi.spyOn(teamApi, 'toolSetups').mockResolvedValue({ address: '', ready: [], ours: ['google'] });
    const start = vi
      .spyOn(teamApi, 'toolSignIn')
      .mockResolvedValue({ id: 'one', page: 'https://auth.example/go', host: 'auth.example' });
    vi.spyOn(teamApi, 'toolSignInState').mockResolvedValue({ state: 'waiting' });
    vi.spyOn(teamApi, 'cancelToolSignIn').mockResolvedValue(undefined);
    render(<ToolsPanel projectId={3} agents={[]} onVault={() => undefined} />);
    fireEvent.click(
      within(screen.getByRole('region', { name: 'Connected tools' })).getByText('Connect'),
    );
    pick('Gmail');
    const mine = await screen.findByRole('button', { name: 'Use a client of my own' });
    expect(screen.queryByRole('region', { name: 'Set up Google' })).toBeNull();
    expect(screen.getByText(/^Next, you sign in on its web page/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('link', { name: 'Open auth.example' });
    expect(start.mock.lastCall![2]).toMatchObject({ name: 'gmail', signIn: true, client: null });
    // Slack has none, so it still shows its steps.
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.click(mine);
    const set = within(screen.getByRole('region', { name: 'Set up Google' }));
    expect(set.getByText(/nothing of your sign-in passes ProjectBot’s website/)).toBeTruthy();
    fireEvent.change(set.getByLabelText('Client ID'), { target: { value: 'mine' } });
    fireEvent.change(set.getByLabelText('Client secret'), { target: { value: 'made-up' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(start).toHaveBeenCalledTimes(2));
    expect(start.mock.lastCall![2]).toMatchObject({ client: { id: 'mine', secret: 'made-up' } });
  });

  it('asks for a key where there is no other way, and says what is not possible', async () => {
    vi.spyOn(teamApi, 'toolServers').mockResolvedValue([]);
    const save = vi.spyOn(teamApi, 'saveToolServer');
    render(<ToolsPanel projectId={3} agents={[]} onVault={() => undefined} />);
    fireEvent.click(
      within(screen.getByRole('region', { name: 'Connected tools' })).getByText('Connect'),
    );
    fireEvent.change(screen.getByLabelText('Search services'), { target: { value: 'youtube' } });
    expect(screen.getByText(/^Not possible here yet/)).toBeTruthy();
    // Before a search only the first of the list are shown, with a line that says so.
    fireEvent.change(screen.getByLabelText('Search services'), { target: { value: '' } });
    expect(screen.getByText(/ more\. Search for one by its name\.$/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Search services'), { target: { value: 'render' } });
    pick('Render');
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: 'Connect' }));
    expect(dialog.getByRole('alert').textContent).toBe('Choose its key first.');
    expect(save).not.toHaveBeenCalled();
  });

  it('is on its own secure address, under a name that works', () => {
    expect(new Set(KNOWN_SERVICES.map((s) => s.name)).size).toBe(KNOWN_SERVICES.length);
    for (const s of KNOWN_SERVICES) {
      expect(s.url).toMatch(/^https:/);
      expect(s.name).toMatch(/^[a-z0-9][a-z0-9-]{0,29}$/);
      expect(!!s.setup).toBe(s.how === 'client');
      expect(!!s.keyPage).toBe(s.how === 'key');
    }
  });
});

describe('tools for subagents', () => {
  it('are ticked one by one on any AI tool, but not for one that may only read', async () => {
    const subagent = (id: number, name: string, more: Partial<SpecialistView> = {}) =>
      ({ id, name, access: 'edit', targets: [{ providerId: 'codex' }], ...more }) as SpecialistView;
    vi.spyOn(specialistsApi, 'list').mockResolvedValue([
      subagent(1, 'Packer'),
      subagent(2, 'Reader', { access: 'read' }),
      subagent(3, 'Other', { targets: [{ providerId: 'grok' }] as SpecialistView['targets'] }),
    ]);
    const server = {
      ...mugs,
      signIn: null,
      tools: ['count_mugs', 'break_mug', 'a.b'],
      subagents: [{ id: 1, tools: ['gone'] }],
    };
    vi.spyOn(teamApi, 'toolServers').mockResolvedValue([server]);
    vi.spyOn(teamApi, 'saveToolServer').mockResolvedValue(server);
    const save = vi.spyOn(teamApi, 'saveSubagentTools').mockResolvedValue(server);
    render(<ToolsPanel projectId={3} agents={[]} onVault={() => undefined} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit mugs' }));
    const packer = await screen.findByRole('group', { name: 'Packer', hidden: true });
    const boxes = within(packer).getAllByRole('checkbox', { hidden: true }) as HTMLInputElement[];
    expect(boxes.map((b) => b.checked)).toEqual([false, false]);
    const boxesOf = (name: string) =>
      within(screen.getByRole('group', { name, hidden: true })).queryAllByRole('checkbox', {
        hidden: true,
      });
    expect(boxesOf('Reader')).toHaveLength(0);
    expect(boxesOf('Other')).toHaveLength(2);
    fireEvent.click(boxes[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(save).toHaveBeenCalledExactlyOnceWith(3, 7, 1, ['count_mugs']));
  });
});

describe('a server with a sign-in', () => {
  it('goes from the refusal to the service’s page, and closes when that is done', async () => {
    let state: ToolSignInState = { state: 'waiting' };
    vi.spyOn(teamApi, 'toolServers').mockResolvedValue([]);
    vi.spyOn(teamApi, 'saveToolServer').mockRejectedValue(
      new Error('It asks for a sign-in. Sign in on its web page, or choose a key for it'),
    );
    const start = vi
      .spyOn(teamApi, 'toolSignIn')
      .mockRejectedValueOnce(new Error('Register one there and fill in its client ID.'))
      .mockResolvedValue({ id: 'one', page: 'https://auth.example/go?x=1', host: 'auth.example' });
    vi.spyOn(teamApi, 'toolSignInState').mockImplementation(async () => state);
    const cancel = vi.spyOn(teamApi, 'cancelToolSignIn').mockResolvedValue(undefined);
    render(<ToolsPanel projectId={3} agents={[]} onVault={() => undefined} />);
    fireEvent.click(
      within(screen.getByRole('region', { name: 'Connected tools' })).getByText('Connect'),
    );
    pick('Something else');
    fireEvent.click(screen.getByRole('button', { name: /^Where it runs/ }));
    fireEvent.click(within(screen.getByRole('option', { name: 'On the web' })).getByRole('button'));
    fireEvent.change(screen.getByLabelText('Address'), { target: { value: mugs.url } });
    const go = (name: string) =>
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name }));
    go('Connect');
    fireEvent.change(await screen.findByLabelText('Client ID'), { target: { value: 'mine' } });
    go('Continue');
    const link = await screen.findByRole<HTMLAnchorElement>('link', { name: 'Open auth.example' });
    expect(link.href).toBe('https://auth.example/go?x=1');
    expect(link.rel).toContain('noreferrer');
    expect(start).toHaveBeenLastCalledWith(
      3,
      null,
      expect.objectContaining({ url: mugs.url, keys: [], client: { id: 'mine', secret: null } }),
    );
    expect(cancel).not.toHaveBeenCalled();
    state = { state: 'done' };
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), { timeout: 4000 });
  });

  it('offers to sign in again when it has ended', async () => {
    vi.spyOn(teamApi, 'toolServers').mockResolvedValue([mugs]);
    const save = vi.spyOn(teamApi, 'saveToolServer');
    const start = vi
      .spyOn(teamApi, 'toolSignIn')
      .mockResolvedValue({ id: 'one', page: 'https://auth.example/', host: 'auth.example' });
    vi.spyOn(teamApi, 'toolSignInState').mockResolvedValue({ state: 'failed', why: 'You did not' });
    vi.spyOn(teamApi, 'cancelToolSignIn').mockResolvedValue(undefined);
    render(<ToolsPanel projectId={3} agents={[]} onVault={() => undefined} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in to mugs again' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    // It failed there: the form is back and says why.
    expect((await screen.findByRole('alert')).textContent).toContain('You did not');
    expect(start).toHaveBeenCalledWith(3, 7, expect.objectContaining({ name: 'mugs' }));
    expect(save).not.toHaveBeenCalled();
  });
});

describe('a server by its address, with a key', () => {
  it('takes the header the key goes in, and offers none for a sign-in', async () => {
    const cups = { ...mugs, name: 'cups', keys: [5], keyHeader: 'X-Cups-Key', signIn: null };
    vi.spyOn(teamApi, 'toolServers').mockResolvedValue([cups]);
    vi.spyOn(teamApi, 'vaultKeys').mockResolvedValue([
      { id: 5, projectId: 3, name: 'Cups', hint: '', variable: 'CUPS_KEY', usedBy: 'all' },
    ]);
    const save = vi.spyOn(teamApi, 'saveToolServer').mockResolvedValue(cups);
    render(<ToolsPanel projectId={3} agents={[]} onVault={() => undefined} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit cups' }));
    const header = (await screen.findByLabelText('Header for the key')) as HTMLInputElement;
    expect(header.value).toBe('X-Cups-Key');
    fireEvent.change(header, { target: { value: ' X-Other-Key ' } });
    fireEvent.submit(header.closest('form')!);
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(
        3,
        7,
        expect.objectContaining({ keys: [5], keyHeader: 'X-Other-Key', signIn: false }),
      ),
    );
    cleanup();
    // One that is signed in to has no key, so there is no header to name.
    vi.spyOn(teamApi, 'toolServers').mockResolvedValue([{ ...mugs, signIn: 'ok' }]);
    render(<ToolsPanel projectId={3} agents={[]} onVault={() => undefined} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit mugs' }));
    await screen.findByRole('dialog');
    expect(screen.queryByLabelText('Header for the key')).toBeNull();
  });
});

describe('Craft Anything', () => {
  it('installs the official build when it is missing, then connects it', async () => {
    vi.spyOn(teamApi, 'toolServers').mockResolvedValue([]);
    vi.spyOn(teamApi, 'craftProgram').mockResolvedValue({ ready: false, command: null });
    const command = 'C:\\Tools\\craft-anything-cli.exe mcp';
    const install = vi.spyOn(teamApi, 'installCraft').mockResolvedValue({ ready: true, command });
    const save = vi.spyOn(teamApi, 'saveToolServer').mockResolvedValue({
      ...mugs,
      name: 'craft-anything',
      command,
      url: null,
    });
    render(<ToolsPanel projectId={3} agents={[]} onVault={() => undefined} />);
    fireEvent.click(
      within(screen.getByRole('region', { name: 'Connected tools' })).getByText('Connect'),
    );
    fireEvent.change(screen.getByLabelText('Search services'), {
      target: { value: 'whiteboards and' },
    });
    expect(screen.queryByRole('button', { name: /^Craft Anything/ })).toBeNull();
    fireEvent.change(screen.getByLabelText('Search services'), { target: { value: '' } });
    pick('Craft Anything');
    expect(
      await screen.findByText(
        'It is not on this computer yet. Install and connect fetches the official build and checks its checksum.',
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Install and connect' }));
    await waitFor(() => expect(install).toHaveBeenCalledOnce());
    expect(save).toHaveBeenCalledWith(
      3,
      null,
      expect.objectContaining({
        name: 'craft-anything',
        command,
        url: null,
        usedBy: 'all',
        signIn: false,
      }),
    );
  });

  it('installs from a bot suggestion, and Choose bots opens the form first', async () => {
    vi.spyOn(teamApi, 'toolServers').mockResolvedValue([]);
    const suggested: ToolSuggestion[] = [
      {
        id: 4,
        agentId: 1,
        name: 'craft-anything',
        command: 'craft-anything-cli mcp',
        url: null,
        why: 'To rebuild from a look',
        folder: 'S:\\work',
        ownFile: false,
      },
      {
        id: 5,
        agentId: 1,
        name: 'notes',
        command: 'npx -y notes',
        url: null,
        why: 'Notes',
        folder: 'S:\\work',
        ownFile: false,
      },
    ];
    vi.spyOn(teamApi, 'toolSuggestions').mockResolvedValue(suggested);
    vi.spyOn(teamApi, 'craftProgram').mockResolvedValue({ ready: false, command: null });
    const install = vi.spyOn(teamApi, 'installCraft').mockResolvedValue({
      ready: true,
      command: 'C:\\Tools\\craft-anything-cli.exe mcp',
    });
    const save = vi.spyOn(teamApi, 'saveToolServer').mockResolvedValue({
      ...mugs,
      name: 'craft-anything',
      command: 'C:\\Tools\\craft-anything-cli.exe mcp',
      url: null,
    });
    vi.spyOn(teamApi, 'dismissToolSuggestion').mockResolvedValue(undefined);
    const quill = { id: 1, projectId: 3, name: 'Quill' } as TeamAgent;
    render(<ToolsPanel projectId={3} agents={[quill]} onVault={() => undefined} />);
    expect(
      await screen.findByRole('button', { name: 'Install and connect craft-anything' }),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Look at notes' })).toBeTruthy();
    expect(screen.getByText(/fetches the official build and checks its checksum/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Choose bots' }));
    expect(install).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Craft Anything')).toBeTruthy();
    expect(
      await within(dialog).findByText(
        'It is not on this computer yet. Install and connect fetches the official build and checks its checksum.',
      ),
    ).toBeTruthy();
    expect(within(dialog).getByText('craft-anything-cli mcp')).toBeTruthy();
    expect(within(dialog).getByLabelText('Command').closest('.field')).toHaveProperty(
      'hidden',
      true,
    );
    expect(within(dialog).getByLabelText('Where it runs').closest('.field')).toHaveProperty(
      'hidden',
      true,
    );
    expect(within(dialog).queryByRole('button', { name: 'Change' })).toBeNull();
    expect(within(dialog).getByLabelText('Name').closest('.field')).toHaveProperty('hidden', true);
    expect((within(dialog).getByLabelText('Name') as HTMLInputElement).value).toBe(
      'craft-anything',
    );
    expect(within(dialog).getByText(/Only Quill can use it/)).toBeTruthy();
    expect(within(dialog).queryByLabelText('Who may use it')).toBeNull();
    const confirm = within(dialog).getByRole('button', { name: 'Install and connect' });
    await waitFor(() => expect(document.activeElement).toBe(confirm));
    fireEvent.click(confirm);
    await waitFor(() => expect(install).toHaveBeenCalledOnce());
    expect(save).toHaveBeenCalledWith(
      3,
      null,
      expect.objectContaining({
        name: 'craft-anything',
        command: 'C:\\Tools\\craft-anything-cli.exe mcp',
        url: null,
        usedBy: [1],
        signIn: false,
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Install and connect craft-anything' }));
    await waitFor(() => expect(install).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('installs from the chat, and Choose bots opens the form first', async () => {
    const quill = { id: 1, projectId: 3, name: 'Quill' } as TeamAgent;
    const suggested: ToolSuggestion = {
      id: 4,
      agentId: 1,
      name: 'craft-anything',
      command: 'craft-anything-cli mcp',
      url: null,
      why: 'To rebuild from a look',
      folder: 'S:\\work',
      ownFile: false,
    };
    vi.spyOn(teamApi, 'toolSuggestions').mockResolvedValue([
      suggested,
      { ...suggested, id: 6, agentId: 2, name: 'other-craft' },
      { ...suggested, id: 5, name: 'notes', command: 'npx -y notes', why: 'Notes' },
    ]);
    vi.spyOn(teamApi, 'craftProgram').mockResolvedValue({ ready: false, command: null });
    const install = vi.spyOn(teamApi, 'installCraft').mockResolvedValue({
      ready: true,
      command: 'C:\\Tools\\craft-anything-cli.exe mcp',
    });
    const save = vi.spyOn(teamApi, 'saveToolServer').mockResolvedValue({} as never);
    const dismiss = vi.spyOn(teamApi, 'dismissToolSuggestion').mockResolvedValue(undefined);
    const { rerender } = render(
      <CraftSuggestCard agent={quill} agents={[quill]} visible onVault={() => undefined} />,
    );
    expect(await screen.findByText(/It is not on this computer yet/)).toBeTruthy();
    expect(screen.getByText(/To rebuild from a look/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Choose bots' }));
    expect(install).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Craft Anything')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(install).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Install and connect craft-anything' }));
    await waitFor(() => expect(install).toHaveBeenCalledOnce());
    expect(save).toHaveBeenCalledWith(
      3,
      null,
      expect.objectContaining({ name: 'craft-anything', usedBy: [1], signIn: false }),
    );
    expect(dismiss).toHaveBeenCalledWith(4);
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss craft-anything' }));
    await waitFor(() => expect(dismiss).toHaveBeenCalledWith(4));
    rerender(
      <CraftSuggestCard
        agent={{ ...quill, id: 9, name: 'Reed' }}
        agents={[quill]}
        visible
        onVault={() => undefined}
      />,
    );
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Install and connect craft-anything' }),
      ).toBeNull(),
    );
  });
});

describe('the name of a tool server', () => {
  it('comes from its command or address', () => {
    expect(serverName('npx -y @example/notes-mcp-server@latest', 'command')).toBe('notes');
    expect(serverName('npx -y @modelcontextprotocol/server-github', 'command')).toBe('github');
    expect(serverName('node "C:\\my tools\\shelf.mjs"', 'command')).toBe('shelf');
    expect(serverName('https://mcp.notes.com/mcp', 'url')).toBe('notes');
    expect(serverName('', 'url')).toBe('');
  });
});

describe('filtering connected tools', () => {
  it('shows a live filter when four or more tools are connected and clears cleanly', async () => {
    const mk = (id: number, name: string, url: string, tools: string[]): ToolServer => ({
      ...mugs,
      id,
      name,
      url,
      tools,
      signIn: 'ok',
    });
    vi.spyOn(teamApi, 'toolServers').mockResolvedValue([
      mk(1, 'github', 'https://api.githubcopilot.com/mcp', ['list_prs']),
      mk(2, 'linear', 'https://mcp.linear.app/mcp', ['search_issues']),
      mk(3, 'notion', 'https://mcp.notion.com/mcp', ['find_pages']),
      mk(4, 'slack', 'https://mcp.slack.com/mcp', ['send_message']),
    ]);
    render(
      <div className="team-specialists">
        <ToolsPanel projectId={3} agents={[]} onVault={() => undefined} />
      </div>,
    );
    const search = await screen.findByRole('searchbox', { name: 'Filter connected tools' });
    expect(search.closest('header.team-sticky-head')).toBeTruthy();
    fireEvent.change(search, { target: { value: 'search_issues' } });
    expect(screen.getByText('linear')).toBeTruthy();
    expect(screen.queryByText('github')).toBeNull();
    fireEvent.change(search, { target: { value: 'no-such-server' } });
    expect(await screen.findByText(/No connected tools match/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filter' }));
    expect(screen.getByText('github')).toBeTruthy();
    expect(screen.getByText('slack')).toBeTruthy();
  });
});
