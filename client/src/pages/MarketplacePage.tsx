import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import {
  BOT_LISTINGS,
  CATEGORIES,
  CATEGORY_LABELS,
  SKILL_LISTINGS,
  SUBAGENT_LISTINGS,
  type BotListing,
  type SkillListing,
  type SubagentListing,
} from '../../../shared/marketplace';
import type { Skill } from '../../../shared/skills';
import { ownApp } from '../../../shared/ownApp';
import type { SpecialistInput, SpecialistView } from '../../../shared/specialists';
import type { ProjectTeam } from '../../../shared/team';
import {
  APP_GROUP_LABELS,
  APP_GROUPS,
  asKept,
  KNOWN_SERVICES,
  LATER,
  type KnownService,
} from '../../../shared/toolCatalog';
import { CRAFT_SERVER, isCraftCommand } from '../../../shared/craftAnything';
import type { ToolServer } from '../../../shared/toolServers';
import { SkillBadgeIcon, SubagentBadgeIcon } from '../components/AppGlyph';
import { Dropdown } from '../components/Dropdown';
import { FilterChips } from '../components/FilterChips';
import {
  CheckIcon,
  ChevronRightIcon,
  PlugIcon,
  PlusIcon,
  SkillIcon,
  SubagentIcon,
  TeamIcon,
} from '../components/icons';
import { ServiceIcon } from '../components/ServiceIcon';
import { NewSubagent } from '../components/SpecialistsPanel';
import { specialistsApi } from '../components/specialistsApi';
import { STARTER_SUBAGENTS } from '../components/starterSubagents';
import { usePageTitle } from '../components/usePageTitle';
import { serialPoll } from '../lib/serialPoll';
import { AgentAvatar } from '../team/AgentAvatar';
import { AgentDialog } from '../team/AgentDialog';
import { findApps } from '../team/findApps';
import { SkillDialog } from '../team/SkillsPanel';
import { ServerDialog } from '../team/ToolsPanel';
import { teamApi } from '../team/teamApi';
import { useProjectNames } from '../team/useProjectNames';
import '../team/team.css';
import './marketplace.css';

const TABS = ['bots', 'skills', 'subagents', 'apps'] as const;
type Tab = (typeof TABS)[number];
const TAB_LABELS: Record<Tab, string> = {
  bots: 'Bots',
  skills: 'Skills',
  subagents: 'Subagents',
  apps: 'Apps',
};
const TAB_ICONS: Record<Tab, ReactNode> = {
  bots: <TeamIcon />,
  skills: <SkillIcon />,
  subagents: <SubagentIcon />,
  apps: <PlugIcon />,
};
const POPULAR = 'popular';
const LABELS: Record<string, string> = {
  ...CATEGORY_LABELS,
  ...APP_GROUP_LABELS,
  [POPULAR]: 'Popular',
};
const NEEDS: Record<KnownService['how'], string> = {
  page: 'You sign in there',
  client: 'One-time setup, then you sign in',
  key: 'Needs a key',
  open: 'No account needed',
};
const PROJECT_KEY = 'pb.marketplace.project';

type Adding =
  | { kind: 'bot'; bot: BotListing }
  | { kind: 'skill'; skill: SkillListing }
  | { kind: 'subagent'; subagent: Partial<SpecialistInput> & SubagentListing }
  /** Null: something that is not in the list. */
  | { kind: 'app'; app: KnownService | null }
  /** Craft Anything, after its skill is added and the project does not have it yet. */
  | { kind: 'craft' };

interface Listing {
  key: string;
  name: string;
  role?: string;
  about: string;
  /** The first one is where it is shown when all are. */
  groups: string[];
  icon: ReactNode;
  note?: string;
  warning?: string;
  /** Where what was added from it is. */
  has: string | null;
  add: Adding;
}

const remembered = () => {
  try {
    return Number(localStorage.getItem(PROJECT_KEY)) || null;
  } catch {
    return null;
  }
};
const SUBAGENTS: (Partial<SpecialistInput> & SubagentListing)[] = [
  ...STARTER_SUBAGENTS.map((s, i) => ({
    ...s,
    category: (['design', 'code'] as const)[i] ?? 'code',
  })),
  ...SUBAGENT_LISTINGS,
];
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Ready-made bots and subagents, and services to connect, for one project at a time. */
export function MarketplacePage() {
  usePageTitle('Marketplace');
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = TABS.find((t) => t === params.get('tab')) ?? 'bots';
  const groups: string[] = tab === 'apps' ? [POPULAR, ...APP_GROUPS] : [...CATEGORIES];
  const category = groups.find((c) => c === params.get('category')) ?? 'all';
  const [words, setWords] = useState('');
  const [onlyConnected, setOnlyConnected] = useState(false);
  const [teams, setTeams] = useState<ProjectTeam[] | null>(null);
  const [picked, setPicked] = useState(remembered);
  const [subagents, setSubagents] = useState<SpecialistView[]>([]);
  const [skills, setSkills] = useState<Skill[]>([]);
  const [servers, setServers] = useState<ToolServer[]>([]);
  const [adding, setAdding] = useState<Adding | null>(null);
  /** The skill dialog closes itself after a save, which would wipe the next step. */
  const carry = useRef(false);
  /** The Craft Anything dialog closes itself after it connects. */
  const connected = useRef(false);
  const [added, setAdded] = useState<{ text: string; to: string; label: string } | null>(null);
  const [error, setError] = useState('');
  const projects = useProjectNames(true);
  const projectId = (projects?.find((p) => p.id === picked) ?? projects?.[0])?.id ?? null;
  // A project without bots is not among the teams.
  const agents = teams?.find((t) => t.projectId === projectId)?.agents ?? [];

  const load = useCallback(async () => {
    try {
      setTeams(await teamApi.teams());
      if (projectId === null) return;
      setSubagents(await specialistsApi.list(projectId));
      setSkills(await teamApi.skills(projectId));
      setServers(await teamApi.toolServers(projectId));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, [projectId]);
  // A bot may be added elsewhere while this is open.
  useEffect(() => serialPoll(load, 15_000, { pauseWhenHidden: true }), [load]);

  /** Another list starts at its beginning: the head stays, so it can be chosen from anywhere. */
  const toTop = () => {
    const main = document.querySelector('.app-main');
    if (main) main.scrollTop = 0;
  };
  const set = (next: Record<string, string | null>) => {
    toTop();
    setParams(
      (p) => {
        for (const [key, value] of Object.entries(next))
          if (value) p.set(key, value);
          else p.delete(key);
        return p;
      },
      { replace: true },
    );
  };
  const choose = (id: number) => {
    setPicked(id);
    setAdded(null);
    try {
      localStorage.setItem(PROJECT_KEY, String(id));
    } catch {
      // A convenience of this browser.
    }
  };

  const chat = (view: string) => `/bots?chat=${view}&in=${projectId}`;
  const listings: Record<Tab, Listing[]> = {
    bots: BOT_LISTINGS.map((bot, i) => {
      const mine = agents.find((a) => same(a.name, bot.name));
      return {
        key: bot.name,
        name: bot.name,
        role: bot.title,
        about: bot.does,
        groups: [bot.category],
        icon: <AgentAvatar id={i} size={48} />,
        note: bot.readsOnly ? 'Does not change files' : undefined,
        has: mine ? `/bots?chat=${mine.threads[0]?.id}` : null,
        add: { kind: 'bot', bot },
      };
    }),
    skills: SKILL_LISTINGS.map((s) => ({
      key: s.name,
      name: s.name,
      about: `${s.when}.`,
      groups: [s.category],
      icon: <SkillBadgeIcon name={s.name} size={24} />,
      has: skills.some((x) => same(x.name, s.name)) ? chat('skills') : null,
      add: { kind: 'skill', skill: s },
    })),
    subagents: SUBAGENTS.map((s) => ({
      key: s.name,
      name: s.name,
      about: s.purpose,
      groups: [s.category],
      icon: <SubagentBadgeIcon name={s.name} size={24} />,
      note: s.access === 'read' ? 'Does not change files' : undefined,
      has: subagents.some((x) => same(x.name, s.name)) ? chat('specialists') : null,
      add: { kind: 'subagent', subagent: s },
    })),
    apps: KNOWN_SERVICES.map((s) => ({
      key: s.name,
      name: s.label,
      about: s.about,
      groups: s.popular ? [POPULAR, s.group] : [s.group],
      icon: <ServiceIcon name={s.name} size={32} />,
      // ProjectBot's own app there leaves only the sign-in.
      note: NEEDS[ownApp(s.setup?.key) ? 'page' : s.how],
      warning: s.warning,
      has: servers.some((x) => x.url !== null && asKept(x.url) === asKept(s.url))
        ? chat('tools')
        : null,
      add: { kind: 'app', app: s },
    })),
  };
  const connectedCount = listings.apps.filter((l) => l.has !== null).length;
  const filterConnected = tab === 'apps' && onlyConnected && connectedCount > 0;
  const asked = words.toLowerCase().split(/\s+/).filter(Boolean);
  const matching = listings[tab].filter((l) => {
    const text =
      `${l.name} ${l.role ?? ''} ${l.about} ${l.groups.map((g) => LABELS[g]).join(' ')}`.toLowerCase();
    return asked.every((w) => text.includes(w));
  });
  const shown = matching.filter(
    (l) =>
      (category === 'all' || l.groups.includes(category)) && (!filterConnected || l.has !== null),
  );
  const later =
    tab !== 'apps' || category !== 'all' || filterConnected
      ? []
      : asked.length
        ? findApps(words).later
        : LATER;
  // Bots and skills are few. Apps are many, so they stand under headings.
  const sections =
    tab === 'apps' && category === 'all' && !asked.length && !filterConnected
      ? groups.map((key) => ({
          key,
          list: shown.filter((l) => l.groups[0] === key),
          total: matching.filter((l) => l.groups.includes(key)).length,
        }))
      : [{ key: '', list: shown, total: shown.length }];
  const chips = [
    { key: 'all', label: 'All', count: matching.length },
    ...groups
      .map((key) => ({
        key,
        label: LABELS[key]!,
        count: matching.filter((l) => l.groups.includes(key)).length,
      }))
      .filter((c) => c.count || c.key === category),
  ];
  const close = () => setAdding(null);

  return (
    <main className="page marketplace">
      <div className="sticky-head one-row">
        <div className="page-header">
          <div>
            <h1>Marketplace</h1>
          </div>
          {projectId !== null && (
            <Dropdown
              label="Project"
              value={projectId}
              options={projects!.map((p) => ({ value: p.id, label: p.name }))}
              onChange={choose}
            />
          )}
        </div>
        <div className="tabs" role="tablist" aria-label="Marketplace">
          {TABS.map((t, i) => (
            <button
              key={t}
              type="button"
              role="tab"
              id={`market-${t}`}
              className="tab"
              aria-selected={t === tab}
              aria-controls="market-list"
              tabIndex={t === tab ? 0 : -1}
              onClick={() => {
                setOnlyConnected(false);
                set({ tab: t, category: null });
              }}
              onKeyDown={(e) => {
                const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
                if (!step) return;
                e.preventDefault();
                const next = TABS[(i + step + TABS.length) % TABS.length]!;
                setOnlyConnected(false);
                set({ tab: next, category: null });
                document.getElementById(`market-${next}`)?.focus();
              }}
            >
              {TAB_ICONS[t]}
              {TAB_LABELS[t]}
            </button>
          ))}
        </div>
        <div className="market-filter">
          <input
            type="search"
            className="input"
            aria-label={`Search ${TAB_LABELS[tab].toLowerCase()}`}
            placeholder={`Search ${TAB_LABELS[tab].toLowerCase()}`}
            value={words}
            onChange={(e) => {
              setWords(e.target.value);
              toTop();
            }}
          />
          {tab === 'apps' && connectedCount > 0 && (
            <button
              type="button"
              className="btn market-connected"
              aria-pressed={filterConnected}
              onClick={() => {
                const next = !filterConnected;
                toTop();
                setOnlyConnected(next);
                if (next && category !== 'all') set({ category: null });
              }}
            >
              <CheckIcon size={14} /> {connectedCount} connected
            </button>
          )}
          {tab === 'apps' && (
            <button
              type="button"
              className="btn market-custom"
              disabled={projectId === null}
              title="Connect a server that is not in this list, by its address or its command"
              onClick={() => setAdding({ kind: 'app', app: null })}
            >
              <PlusIcon size={14} /> Add custom
            </button>
          )}
          <FilterChips
            label="Category"
            chips={chips}
            selected={filterConnected ? '' : category}
            onSelect={(key) => {
              setOnlyConnected(false);
              set({ category: key === 'all' ? null : key });
            }}
          />
        </div>
      </div>
      <div id="market-list" role="tabpanel" aria-labelledby={`market-${tab}`}>
        {error && (
          <div className="error-banner" role="alert">
            {error}
          </div>
        )}
        {added && (
          <p className="market-added" role="status">
            {added.text} <Link to={added.to}>{added.label}</Link>
          </p>
        )}
        {projects?.length === 0 && (
          <p className="muted">
            Everything here is added to a project. <Link to="/">Add a project first</Link>
          </p>
        )}
        {!shown.length && !later.length && (
          <p className="muted">
            {filterConnected ? 'No connected apps match your search.' : 'Nothing here matches.'}
          </p>
        )}
        {sections.map(({ key, list, total }) => (
          <section key={key} aria-label={LABELS[key]}>
            {key && list.length > 0 && (
              <div className="market-group-head">
                <h2 className="market-group">{LABELS[key]}</h2>
                <button
                  type="button"
                  className="market-see-all"
                  aria-label={`See all ${LABELS[key]} (${total})`}
                  onClick={() => {
                    setOnlyConnected(false);
                    set({ category: key });
                  }}
                >
                  See all ({total}) <ChevronRightIcon size={14} />
                </button>
              </div>
            )}
            <ul className="market-list">
              {list.map((l) => (
                <li key={l.key} className={l.has ? 'is-connected' : undefined}>
                  <span className={`market-icon is-${tab}`} aria-hidden="true">
                    {l.icon}
                  </span>
                  <div className="market-words">
                    <h3>
                      {l.name}
                      {l.role && <span className="muted"> {l.role}</span>}
                    </h3>
                    <p>{l.about}</p>
                    <span className="faint">
                      {[key ? null : LABELS[l.groups.at(-1)!], l.note].filter(Boolean).join(' · ')}
                    </span>
                    {l.warning && <span className="service-warning">{l.warning}</span>}
                  </div>
                  {l.has ? (
                    <Link className="btn btn-sm" to={l.has} aria-label={`Open ${l.name}`}>
                      Open
                    </Link>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      disabled={projectId === null}
                      aria-label={`${tab === 'apps' ? 'Connect' : 'Add'} ${l.name}`}
                      onClick={() => {
                        setAdded(null);
                        setAdding(l.add);
                      }}
                    >
                      {tab === 'apps' ? 'Connect' : 'Add'}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        ))}
        {later.length > 0 && (
          <details className="market-later" open={asked.length > 0}>
            <summary>Not possible yet ({later.length})</summary>
            <p className="muted">
              Bots can still work on most of these websites in their own browser.
            </p>
            <dl>
              {later.map((l) => (
                <div key={l.label}>
                  <dt className="market-later-head">
                    <ServiceIcon name={l.label} size={20} />
                    <span>{l.label}</span>
                  </dt>
                  <dd>{l.why}</dd>
                </div>
              ))}
            </dl>
          </details>
        )}
      </div>
      {projectId !== null && adding?.kind === 'bot' && (
        <AgentDialog
          projectId={projectId}
          chooseProject
          agent={null}
          initial={{
            name: adding.bot.name,
            title: adding.bot.title,
            instructions: adding.bot.instructions,
          }}
          readsOnly={adding.bot.readsOnly}
          team={teams?.flatMap((t) => t.agents) ?? []}
          onClose={close}
          onSaved={(agent) => {
            choose(agent.projectId);
            setAdded({
              text: `${agent.name} is ready.`,
              to: `/bots?chat=${agent.threads[0]?.id}`,
              label: `Write to ${agent.name}`,
            });
            void load();
          }}
        />
      )}
      {projectId !== null && adding?.kind === 'skill' && (
        <SkillDialog
          projectId={projectId}
          agents={agents}
          skill={null}
          from={{ name: adding.skill.name, when: adding.skill.when, steps: adding.skill.steps }}
          onClose={() => {
            if (carry.current) {
              carry.current = false;
              return;
            }
            close();
          }}
          onSaved={async () => {
            const connect =
              adding.skill.name === 'Rebuild from a look' &&
              !servers.some((s) => !!s.command && isCraftCommand(s.command));
            if (connect) carry.current = true;
            else
              setAdded({
                text: `${adding.skill.name} is ready. Your bots use it when the work comes up.`,
                to: chat('skills'),
                label: 'See your skills',
              });
            await load();
            if (connect) setAdding({ kind: 'craft' });
          }}
        />
      )}
      {projectId !== null && adding?.kind === 'subagent' && (
        <NewSubagent
          projectId={projectId}
          from={adding.subagent}
          onClose={close}
          onSaved={() => {
            setAdded({
              text: `${adding.subagent.name} is ready. Your bots can call it.`,
              to: chat('specialists'),
              label: 'See your subagents',
            });
            void load();
          }}
        />
      )}
      {projectId !== null && adding?.kind === 'craft' && (
        <ServerDialog
          projectId={projectId}
          agents={agents}
          server={null}
          from={null}
          pick={CRAFT_SERVER}
          onVault={() => void navigate(chat('vault'))}
          onClose={() => {
            setAdding(null);
            if (connected.current) {
              connected.current = false;
              return;
            }
            setAdded({
              text: 'Rebuild from a look is ready. Connect Craft Anything when you want bots to use it.',
              to: chat('tools'),
              label: 'Open Tools',
            });
          }}
          onSaved={async () => {
            connected.current = true;
            setAdded({
              text: 'Rebuild from a look is ready, and Craft Anything is connected.',
              to: chat('tools'),
              label: 'See connected tools',
            });
            await load();
          }}
        />
      )}
      {projectId !== null && adding?.kind === 'app' && (
        <ServerDialog
          projectId={projectId}
          agents={agents}
          server={null}
          from={null}
          // Without one it opens on the form for any server, and not on the list this page already is.
          pick={adding.app?.name ?? 'other'}
          onVault={() => void navigate(chat('vault'))}
          onClose={close}
          onSaved={async () => {
            setAdded({
              text: `${adding.app?.label ?? 'It'} is connected.`,
              to: chat('tools'),
              label: 'See connected tools',
            });
            await load();
          }}
        />
      )}
    </main>
  );
}
