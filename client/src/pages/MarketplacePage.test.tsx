// @vitest-environment jsdom
import { readdirSync } from 'node:fs';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BOT_LISTINGS, SKILL_LISTINGS, SUBAGENT_LISTINGS } from '../../../shared/marketplace';
import {
  SPECIALIST_INSTRUCTIONS_MAX,
  SPECIALIST_NAME_MAX,
  SPECIALIST_PURPOSE_MAX,
  type SpecialistView,
} from '../../../shared/specialists';
import { SKILL_NAME_MAX, SKILL_STEPS_MAX, SKILL_WHEN_MAX } from '../../../shared/skills';
import {
  CREW_AVATAR_COUNT,
  DEFAULT_RULES,
  type ProjectTeam,
  type TeamAgent,
} from '../../../shared/team';
import { KNOWN_SERVICES, LATER } from '../../../shared/toolCatalog';
import { iconFile } from '../components/ServiceIcon';
import { accountsApi } from '../components/accountsApi';
import { specialistsApi } from '../components/specialistsApi';
import { STARTER_SUBAGENTS } from '../components/starterSubagents';
import { api } from '../api';
import { teamApi } from '../team/teamApi';
import { MarketplacePage } from './MarketplacePage';

const agent = (id: number, name: string, projectId: number) =>
  ({
    id,
    name,
    projectId,
    title: '',
    threads: [{ id: id * 10 }],
    targets: [],
  }) as unknown as TeamAgent;
const team = (projectId: number, projectName: string, agents: TeamAgent[]) =>
  ({ projectId, projectName, agents, rooms: [] }) as unknown as ProjectTeam;

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  localStorage.clear();
  vi.spyOn(teamApi, 'teams').mockResolvedValue([
    team(1, 'Garden', [agent(1, 'Atlas', 1)]),
    // The server leaves out Shop, which has no bots.
  ]);
  vi.spyOn(teamApi, 'toolServers').mockResolvedValue([]);
  vi.spyOn(teamApi, 'skills').mockResolvedValue([]);
  vi.spyOn(teamApi, 'toolSetups').mockResolvedValue({
    address: 'http://localhost:1/back',
    ready: [],
    ours: [],
  });
  vi.spyOn(teamApi, 'vaultKeys').mockResolvedValue([]);
  vi.spyOn(teamApi, 'rules').mockImplementation(async (id) => ({
    ...DEFAULT_RULES,
    confirm: id === 2,
  }));
  vi.spyOn(specialistsApi, 'list').mockResolvedValue([
    { name: 'Finder' },
  ] as unknown as SpecialistView[]);
  vi.spyOn(accountsApi, 'list').mockResolvedValue([]);
  vi.spyOn(api, 'listProjects').mockResolvedValue([
    { id: 1, name: 'Garden' },
    { id: 2, name: 'Shop' },
  ] as never);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const open = (at = '/marketplace') =>
  render(
    <MemoryRouter initialEntries={[at]}>
      <MarketplacePage />
    </MemoryRouter>,
  );

it('says what a project has already, and adds the rest', async () => {
  const photo = 'data:image/png;base64,AAAA';
  vi.mocked(teamApi.teams).mockResolvedValue([
    team(1, 'Garden', [{ ...agent(1, 'Atlas', 1), avatarImage: photo }]),
  ]);
  open();
  const has = await screen.findByRole('link', { name: 'Manage Atlas' });
  expect(has.getAttribute('href')).toBe('/bots?chat=10');
  expect(has.closest('li')?.querySelector('img.agent-avatar')?.getAttribute('src')).toBe(photo);
  const create = vi.spyOn(teamApi, 'createAgent').mockResolvedValue(agent(5, 'Tess', 1));
  const add = screen.getByRole('button', { name: 'Add Tess' });
  const listed = add.closest('li')!.querySelector<HTMLElement>('.agent-avatar')!;
  fireEvent.click(add);
  const dialog = await screen.findByRole('dialog');
  expect(dialog.querySelector<HTMLElement>('.agent-avatar')!.style.backgroundPosition).toBe(
    listed.style.backgroundPosition,
  );
  fireEvent.click(within(dialog).getByRole('button', { name: 'Create bot' }));
  await waitFor(() => expect(create).toHaveBeenCalled());
  expect(create.mock.calls[0]).toMatchObject([1, { name: 'Tess', title: 'Tester', rules: null }]);
  expect(create.mock.calls[0]![1].avatar).toBe(
    BOT_LISTINGS.findIndex((b) => b.name === 'Tess') % CREW_AVATAR_COUNT,
  );
  expect((await screen.findByRole('link', { name: 'Write to Tess' })).getAttribute('href')).toBe(
    '/bots?chat=50',
  );
});

it('gives a bot that changes nothing the rules of its project, for reading only', async () => {
  localStorage.setItem('pb.marketplace.project', '2');
  open();
  const create = vi.spyOn(teamApi, 'createAgent').mockResolvedValue(agent(6, 'Warden', 2));
  await waitFor(() =>
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Add Warden' }).disabled).toBe(
      false,
    ),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Add Warden' }));
  const save = within(await screen.findByRole('dialog')).getByRole<HTMLButtonElement>('button', {
    name: 'Create bot',
  });
  await waitFor(() => expect(save.disabled).toBe(false));
  fireEvent.click(save);
  await waitFor(() => expect(create).toHaveBeenCalled());
  expect(create.mock.calls[0]).toMatchObject([2, { rules: { work: 'read', confirm: true } }]);
});

it('finds by words and by kind', async () => {
  open('/marketplace?tab=apps');
  const names = () => screen.queryAllByRole('heading', { level: 3 }).map((h) => h.textContent);
  await screen.findByRole('button', { name: 'Connect Linear' });
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'issues' } });
  expect(names()).toEqual(['Linear', 'GitLab']);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } });
  fireEvent.click(screen.getByRole('button', { name: /^Customers/ }));
  expect(names().slice(0, 4)).toEqual(['HubSpot', 'Attio', 'Intercom', 'HighLevel']);
  fireEvent.click(screen.getByRole('button', { name: 'Connect Intercom' }));
  expect((await screen.findByRole('dialog')).textContent).toContain('Intercom');
});

it('adds a skill the owner has read and changed', async () => {
  open('/marketplace?tab=skills');
  const save = vi.spyOn(teamApi, 'saveSkill').mockResolvedValue({} as never);
  await waitFor(() =>
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Add Release' }).disabled).toBe(
      false,
    ),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Add Release' }));
  const dialog = within(await screen.findByRole('dialog'));
  const steps = dialog.getByRole<HTMLTextAreaElement>('textbox', { name: 'What to do' });
  expect(steps.value).toContain('wait for a yes');
  fireEvent.change(steps, { target: { value: 'Ask me first.' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Add the skill' }));
  await waitFor(() => expect(save).toHaveBeenCalled());
  expect(save.mock.calls[0]).toMatchObject([
    1,
    null,
    { name: 'Release', steps: 'Ask me first.', usedBy: 'all' },
  ]);
  expect((await screen.findByRole('link', { name: 'See your skills' })).getAttribute('href')).toBe(
    '/bots?chat=skills&in=1',
  );
});

it('offers a rebuild from what a visitor sees, for the owner to read first', async () => {
  open('/marketplace?tab=skills');
  await waitFor(() =>
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Add Rebuild from a look' }).disabled,
    ).toBe(false),
  );
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'rebuild' } });
  expect(screen.queryByRole('button', { name: 'Add Release' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Add Rebuild from a look' }));
  const dialog = within(await screen.findByRole('dialog'));
  const steps = dialog.getByRole<HTMLTextAreaElement>('textbox', { name: 'What to do' });
  expect(steps.value).toContain('craft-anything-cli mcp');
  expect(steps.value).toContain('Install and connect');
  expect(steps.value).toContain('Stay outside the original');
  expect(dialog.getByRole('button', { name: 'Add the skill' })).toBeTruthy();
});

it('continues from that skill into installing Craft Anything', async () => {
  const saveSkill = vi.spyOn(teamApi, 'saveSkill').mockResolvedValue({} as never);
  vi.spyOn(teamApi, 'craftProgram').mockResolvedValue({ ready: false, command: null });
  const install = vi
    .spyOn(teamApi, 'installCraft')
    .mockResolvedValue({ ready: true, command: 'C:\\Tools\\craft-anything-cli.exe mcp' });
  const saveServer = vi.spyOn(teamApi, 'saveToolServer').mockResolvedValue({} as never);
  open('/marketplace?tab=skills');
  await waitFor(() =>
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Add Rebuild from a look' }).disabled,
    ).toBe(false),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Add Rebuild from a look' }));
  fireEvent.click(
    within(await screen.findByRole('dialog')).getByRole('button', { name: 'Add the skill' }),
  );
  const connect = within(await screen.findByRole('dialog', { name: 'Connect tools' }));
  expect(connect.getByRole<HTMLInputElement>('textbox', { name: 'Name' }).value).toBe(
    'craft-anything',
  );
  expect(await connect.findByText(/checks its checksum/)).toBeTruthy();
  fireEvent.click(connect.getByRole('button', { name: 'Install and connect' }));
  await waitFor(() => expect(install).toHaveBeenCalledOnce());
  await waitFor(() => expect(saveServer).toHaveBeenCalledOnce());
  expect(saveSkill).toHaveBeenCalledOnce();
  expect(saveServer.mock.calls[0]).toMatchObject([
    1,
    null,
    {
      name: 'craft-anything',
      command: 'C:\\Tools\\craft-anything-cli.exe mcp',
      url: null,
      usedBy: 'all',
      signIn: false,
    },
  ]);
  expect(
    (await screen.findByRole('link', { name: 'See connected tools' })).getAttribute('href'),
  ).toBe('/bots?chat=tools&in=1');
});

it('leaves Craft Anything alone when the project already has it', async () => {
  vi.spyOn(teamApi, 'toolServers').mockResolvedValue([
    { command: 'craft-anything-cli mcp', url: null },
  ] as never);
  vi.spyOn(teamApi, 'saveSkill').mockResolvedValue({} as never);
  const install = vi.spyOn(teamApi, 'installCraft');
  open('/marketplace?tab=skills');
  await waitFor(() =>
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Add Rebuild from a look' }).disabled,
    ).toBe(false),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Add Rebuild from a look' }));
  fireEvent.click(
    within(await screen.findByRole('dialog')).getByRole('button', { name: 'Add the skill' }),
  );
  expect((await screen.findByRole('link', { name: 'See your skills' })).getAttribute('href')).toBe(
    '/bots?chat=skills&in=1',
  );
  expect(screen.queryByRole('button', { name: 'Install and connect' })).toBeNull();
  expect(install).not.toHaveBeenCalled();
});

it('has listings that the forms take', () => {
  const subagents = [...STARTER_SUBAGENTS, ...SUBAGENT_LISTINGS];
  for (const names of [BOT_LISTINGS, subagents].map((l) => l.map((x) => x.name.toLowerCase())))
    expect(new Set(names).size).toBe(names.length);
  for (const b of BOT_LISTINGS) {
    // They fit in one line of a phone, and are three different ones.
    expect(new Set(b.first).size).toBe(3);
    for (const task of b.first) expect(task.length).toBeLessThanOrEqual(52);
    expect(b.name.length).toBeLessThanOrEqual(40);
    expect(b.title.length).toBeLessThanOrEqual(40);
  }
  expect(new Set(SKILL_LISTINGS.map((s) => s.name)).size).toBe(SKILL_LISTINGS.length);
  for (const s of SKILL_LISTINGS) {
    expect(s.name.length).toBeLessThanOrEqual(SKILL_NAME_MAX);
    expect(s.when.length).toBeLessThanOrEqual(SKILL_WHEN_MAX);
    expect(s.steps.length).toBeLessThanOrEqual(SKILL_STEPS_MAX);
  }
  for (const s of subagents) {
    expect(s.name.length).toBeLessThanOrEqual(SPECIALIST_NAME_MAX);
    expect(s.purpose.length).toBeLessThanOrEqual(SPECIALIST_PURPOSE_MAX);
    expect(s.instructions.length).toBeLessThanOrEqual(SPECIALIST_INSTRUCTIONS_MAX);
  }
});

it('shows the popular apps first, each once, and says what cannot be connected', async () => {
  open('/marketplace?tab=apps');
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Connect Gmail' })).toHaveProperty('disabled', false),
  );
  const names = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
  expect(names.slice(0, 2)).toEqual(['Popular', 'Google']);
  const popular = within(screen.getByRole('region', { name: 'Popular' }));
  expect(popular.getAllByRole('listitem')[0]!.textContent).toContain('Gmail');
  expect(screen.getAllByRole('button', { name: 'Connect Notion' })).toHaveLength(1);
  // Under its own heading's filter it is there too.
  fireEvent.click(screen.getByRole('button', { name: /^Google/ }));
  expect(screen.getByRole('button', { name: 'Connect Gmail' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Connect Notion' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /^All/ }));
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'facebook' } });
  expect(screen.getByText('Meta Ads')).toBeTruthy();
  expect(screen.queryByText('Nothing here matches.')).toBeNull();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'tiktok' } });
  expect(screen.getAllByText('Can spend your ad money').length).toBeGreaterThan(0);
});

it('adds a server that is not in the list, and marks one as connected whose address has no path', async () => {
  vi.spyOn(teamApi, 'toolServers').mockResolvedValue([
    // The app keeps "https://mcp.vercel.com" with a slash at the end.
    { id: 1, name: 'vercel', command: null, url: 'https://mcp.vercel.com/' } as never,
  ]);
  open('/marketplace?tab=apps');
  const custom = await screen.findByRole('button', { name: 'Add custom' });
  await waitFor(() => expect(custom).toHaveProperty('disabled', false));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Connect Vercel' })).toBeNull());
  expect(screen.getByRole('link', { name: 'Manage Vercel' })).toBeTruthy();
  fireEvent.click(custom);
  // It opens on the form for any server, and not on the list the page already shows.
  const dialog = within(await screen.findByRole('dialog', { name: 'Connect tools' }));
  expect(dialog.queryByLabelText('Search services')).toBeNull();
  expect(dialog.getByLabelText('Command').closest('.field')).toHaveProperty('hidden', false);
  // What can move money is in the list, and says so on its card.
  fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'coinbase' } });
  expect(screen.getByRole('button', { name: 'Connect Coinbase' })).toBeTruthy();
  expect(screen.getByText('Can trade and send your crypto')).toBeTruthy();
  const money =
    'stripe square paypal mercury qonto ramp brex airwallex extend whop coinbase robinhood ibkr moomoo futu longbridge snaptrade aave binance razorpay scalable antom crossmint dodo-payments mercado-pago';
  for (const name of money.split(' '))
    expect(KNOWN_SERVICES.find((s) => s.name === name)?.warning, name).toBeTruthy();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'binance' } });
  expect(screen.getByRole('button', { name: 'Connect Binance' })).toBeTruthy();
  expect(screen.getByText('Can buy and sell with your money')).toBeTruthy();
  // One that turned ProjectBot away says why, and offers nothing to press.
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'etoro' } });
  expect(screen.getByText('It lets in only apps it chose.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Connect / })).toBeNull();
});

it('shows an icon for every app, later service, skill and subagent', async () => {
  // Each has its vendor's real icon as a file: a new one without it fails here (docs/MARKETPLACE.md).
  const files = new Set(readdirSync('client/public/service-icons'));
  const wanted = [...KNOWN_SERVICES.map((s) => s.name), ...LATER.map((l) => l.label)].map(
    (n) => `${iconFile(n)}.webp`,
  );
  expect(wanted.filter((f) => !files.has(f))).toEqual([]);
  expect([...files].filter((f) => !wanted.includes(f))).toEqual([]);

  const apps = open('/marketplace?tab=apps');
  await screen.findByRole('button', { name: 'Connect Gmail' });
  const appIcons = apps.container.querySelectorAll('.market-icon img');
  expect(appIcons.length).toBe(KNOWN_SERVICES.length);
  const laterIcons = apps.container.querySelectorAll('.market-later dt img');
  expect(laterIcons.length).toBe(LATER.length);
  apps.unmount();

  const skills = open('/marketplace?tab=skills');
  await screen.findByRole('button', { name: 'Add Release' });
  const skillPaths = new Set(
    [...skills.container.querySelectorAll('.market-icon svg')].map((el) => el.innerHTML),
  );
  expect(skillPaths.size).toBe(SKILL_LISTINGS.length);
  skills.unmount();

  const subagents = open('/marketplace?tab=subagents');
  await screen.findByRole('button', { name: 'Add Finder' });
  const subagentPaths = new Set(
    [...subagents.container.querySelectorAll('.market-icon svg')].map((el) => el.innerHTML),
  );
  expect(subagentPaths.size).toBeGreaterThanOrEqual(SUBAGENT_LISTINGS.length);
});

it('keeps what you choose with in the head, and starts another list at its beginning', async () => {
  const main = document.createElement('div');
  main.className = 'app-main';
  document.body.append(main);
  render(
    <MemoryRouter>
      <MarketplacePage />
    </MemoryRouter>,
    { container: main },
  );
  const head = main.querySelector<HTMLElement>('.sticky-head')!;
  expect(within(head).getByRole('tab', { name: 'Bots' })).toBeTruthy();
  expect(within(head).getByRole('searchbox')).toBeTruthy();
  main.scrollTop = 400;
  fireEvent.click(within(head).getByRole('button', { name: /^Code/ }));
  expect(main.scrollTop).toBe(0);
  main.scrollTop = 400;
  fireEvent.click(within(head).getByRole('tab', { name: 'Skills' }));
  expect(main.scrollTop).toBe(0);
  cleanup();
  main.remove();
});

it('filters to connected apps and jumps to a category from section headers', async () => {
  vi.spyOn(teamApi, 'toolServers').mockResolvedValue([
    { id: 1, name: 'vercel', command: null, url: 'https://mcp.vercel.com/' } as never,
    { id: 2, name: 'linear', command: null, url: 'https://mcp.linear.app/mcp' } as never,
  ]);
  open('/marketplace?tab=apps');
  const connected = await screen.findByRole('button', { name: '2 connected' });
  expect(connected.getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(connected);
  expect(connected.getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('link', { name: 'Manage Vercel' })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Manage Linear' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Connect Gmail' })).toBeNull();

  fireEvent.click(connected);
  expect(connected.getAttribute('aria-pressed')).toBe('false');
  const seeGoogle = await screen.findByRole('button', { name: /^See all Google \(/ });
  fireEvent.click(seeGoogle);
  expect(await screen.findByRole('button', { name: 'Connect Gmail' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Connect Vercel' })).toBeNull();
});

it('supports All projects for apps, skills and subagents, shows scope at a glance, and lets Manage change scope', async () => {
  localStorage.setItem('pb.marketplace.project', 'all');
  vi.spyOn(teamApi, 'toolServers').mockImplementation(async (pid) =>
    pid === 1
      ? ([
          { id: 1, name: 'vercel', command: null, url: 'https://mcp.vercel.com/', keys: [] },
        ] as never)
      : [],
  );
  const setScope = vi
    .spyOn(teamApi, 'setToolServerProjects')
    .mockResolvedValue({ projects: [1, 2] });
  const startSignIn = vi.spyOn(teamApi, 'toolSignIn').mockResolvedValue({
    id: 's1',
    page: 'https://example.com/auth',
    host: 'example.com',
  });
  vi.spyOn(teamApi, 'toolSignInState').mockResolvedValue({ state: 'waiting' });
  vi.spyOn(teamApi, 'cancelToolSignIn').mockResolvedValue(undefined as never);

  const { container } = open('/marketplace?tab=apps');
  const connected = await screen.findByRole('button', { name: '1 connected' });
  const actions = container.querySelector('.market-actions')!;
  expect(actions).toBeTruthy();
  expect(within(actions as HTMLElement).getByRole('button', { name: '1 connected' })).toBe(
    connected,
  );
  expect(within(actions as HTMLElement).getByRole('button', { name: 'Add custom' })).toBeTruthy();
  expect(within(actions as HTMLElement).getByText('All projects')).toBeTruthy();

  // Vercel is scoped to Garden: card shows the project name at a glance and offers Manage to change scope without re-signing in.
  fireEvent.click(connected);
  expect(screen.getByText('Garden')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Manage Vercel projects' }));
  const scopeEl = await screen.findByRole('dialog', { name: 'Projects for Vercel' });
  let dialog = within(scopeEl);
  fireEvent.click(dialog.getByLabelText('All projects'));
  fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(setScope).toHaveBeenCalledWith(1, 1, [1, 2], true));
  fireEvent(scopeEl, new Event('close'));

  // Connecting an app that neither project has passes alsoProjects: [2] for a single OAuth sign-in.
  fireEvent.click(connected);
  fireEvent.click(await screen.findByRole('button', { name: 'Connect Linear' }));
  dialog = within(await screen.findByRole('dialog', { name: 'Connect tools' }));
  expect(dialog.getByText(/Available to all bots in current and future projects/)).toBeTruthy();
  fireEvent.click(dialog.getByRole('button', { name: 'Continue' }));
  await waitFor(() => expect(startSignIn).toHaveBeenCalledTimes(1));
  expect(startSignIn.mock.calls[0]).toMatchObject([
    1,
    null,
    { name: 'linear', usedBy: 'all', alsoProjects: [2], allProjects: true },
  ]);
  fireEvent.click(dialog.getByRole('button', { name: 'Back' }));
  fireEvent(screen.getByRole('dialog'), new Event('close'));

  // Skills under All projects saves across every project.
  const saveSkill = vi.spyOn(teamApi, 'saveSkill').mockResolvedValue({} as never);
  fireEvent.click(screen.getByRole('tab', { name: 'Skills' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Add Release' }));
  dialog = within(await screen.findByRole('dialog'));
  expect(dialog.getByText(/Added for all bots across 2 projects/)).toBeTruthy();
  fireEvent.click(dialog.getByRole('button', { name: 'Add the skill' }));
  await waitFor(() => expect(saveSkill).toHaveBeenCalledTimes(2));
  expect(saveSkill.mock.calls.map((c) => c[0])).toEqual([1, 2]);
});
