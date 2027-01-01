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
import { sameName } from '../../../shared/names';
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
import { AgentAvatar, portraitIndex } from '../team/AgentAvatar';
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
const ALL_PROJECTS = 0;

type Adding =
  | { kind: 'bot'; bot: BotListing; targetId?: number }
  | { kind: 'skill'; skill: SkillListing; projectIds?: number[] }
  | { kind: 'subagent'; subagent: Partial<SpecialistInput> & SubagentListing }
  /** Null: something that is not in the list. */
  | { kind: 'app'; app: KnownService | null; projectIds?: number[] }
  /** Craft Anything, after its skill is added and the project does not have it yet. */
  | { kind: 'craft'; projectIds?: number[] };

interface ScopeTarget {
  kind: 'app' | 'skill';
  name: string;
  icon: ReactNode;
  /** Existing copies by project ID. */
  existing: { projectId: number; itemId: number }[];
  /** Whether vault keys prevent copying to new projects. */
  hasKeys?: boolean;
  allProjects?: boolean;
}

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
  /** Project scope summary shown at a glance in All projects view. */
  scope?: { label: string; title: string; all: boolean };
  /** Where what was added from it is (when viewing a single project, or global subagents). */
  has: string | null;
  /** Opens the project scope dialog when already added in at least one project under All projects. */
  manage?: ScopeTarget;
  /** Connected in at least one project when viewing All projects. */
  connected?: boolean;
  add: Adding;
}

function scopeBadge(present: { id: number; name: string }[], total: number, includeFuture = true) {
  if (!present.length) return undefined;
  const all = includeFuture && present.length === total;
  const names = present.map((p) => p.name);
  const label = all
    ? 'All projects'
    : names.length <= 2
      ? names.join(', ')
      : `${names[0]}, ${names[1]} +${names.length - 2}`;
  return { label, title: all ? 'All projects' : `Scoped to: ${names.join(', ')}`, all };
}

const remembered = (): number | null => {
  try {
    const raw = localStorage.getItem(PROJECT_KEY);
    if (raw === 'all') return ALL_PROJECTS;
    return Number(raw) || null;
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

/** Ready-made bots, skills, subagents and apps, for one project or all projects. */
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
  const [skillsByProject, setSkillsByProject] = useState<Record<number, Skill[]>>({});
  const [serversByProject, setServersByProject] = useState<Record<number, ToolServer[]>>({});
  const [adding, setAdding] = useState<Adding | null>(null);
  const [scoping, setScoping] = useState<ScopeTarget | null>(null);
  /** The skill dialog closes itself after a save, which would wipe the next step. */
  const carry = useRef(false);
  /** The Craft Anything dialog closes itself after it connects. */
  const connected = useRef(false);
  const [added, setAdded] = useState<{ text: string; to: string; label: string } | null>(null);
  const [error, setError] = useState('');
  const projects = useProjectNames(true);
  const canAll =
    !!projects &&
    (projects.length > 1 || tab === 'subagents' || (tab === 'apps' && projects.length > 0));
  const allProjects = picked === ALL_PROJECTS && canAll;
  const projectId = allProjects
    ? null
    : ((projects?.find((p) => p.id === picked) ?? projects?.[0])?.id ?? null);
  const firstProjectId = projects?.[0]?.id ?? null;
  const hasTarget = allProjects ? (projects?.length ?? 0) > 0 : projectId !== null;
  // A project without bots is not among the teams.
  const agents =
    projectId !== null ? (teams?.find((t) => t.projectId === projectId)?.agents ?? []) : [];
  const skills = projectId !== null ? (skillsByProject[projectId] ?? []) : [];
  const servers = projectId !== null ? (serversByProject[projectId] ?? []) : [];

  const load = useCallback(async () => {
    try {
      setTeams(await teamApi.teams());
      if (allProjects) {
        setSubagents(await specialistsApi.list(null));
        const list = projects ?? [];
        if (list.length > 0) {
          const [skillPairs, serverPairs] = await Promise.all([
            Promise.all(list.map(async (p) => [p.id, await teamApi.skills(p.id)] as const)),
            Promise.all(list.map(async (p) => [p.id, await teamApi.toolServers(p.id)] as const)),
          ]);
          setSkillsByProject(Object.fromEntries(skillPairs));
          setServersByProject(Object.fromEntries(serverPairs));
        }
        setError('');
        return;
      }
      if (projectId === null) return;
      const [subs, projectSkills, projectServers] = await Promise.all([
        specialistsApi.list(projectId),
        teamApi.skills(projectId),
        teamApi.toolServers(projectId),
      ]);
      setSubagents(subs);
      setSkillsByProject((prev) => ({ ...prev, [projectId]: projectSkills }));
      setServersByProject((prev) => ({ ...prev, [projectId]: projectServers }));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, [allProjects, projectId, projects]);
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
      localStorage.setItem(PROJECT_KEY, id === ALL_PROJECTS ? 'all' : String(id));
    } catch {
      // A convenience of this browser.
    }
  };

  const chat = (view: string, inId = projectId ?? firstProjectId) =>
    inId !== null ? `/bots?chat=${view}&in=${inId}` : `/bots?chat=${view}`;
  const allList = projects ?? [];
  const listings: Record<Tab, Listing[]> = {
    bots: BOT_LISTINGS.map((bot, i) => {
      if (allProjects && allList.length > 0) {
        const present = allList
          .map((p) => ({
            project: p,
            agent: teams
              ?.find((t) => t.projectId === p.id)
              ?.agents.find((a) => sameName(a.name, bot.name)),
          }))
          .filter((x) => x.agent);
        const missing = allList.find((p) => !present.some((x) => x.project.id === p.id));
        return {
          key: bot.name,
          name: bot.name,
          role: bot.title,
          about: bot.does,
          groups: [bot.category],
          icon: <AgentAvatar id={i} size={48} />,
          note: bot.readsOnly ? 'Does not change files' : undefined,
          scope: scopeBadge(
            present.map((x) => x.project),
            allList.length,
          ),
          has:
            !missing && present[0]?.agent ? `/bots?chat=${present[0].agent.threads[0]?.id}` : null,
          add: { kind: 'bot', bot, targetId: missing?.id ?? firstProjectId ?? undefined },
        };
      }
      const mine = agents.find((a) => sameName(a.name, bot.name));
      return {
        key: bot.name,
        name: bot.name,
        role: bot.title,
        about: bot.does,
        groups: [bot.category],
        icon: (
          <AgentAvatar
            id={mine?.id ?? i}
            size={48}
            avatar={mine?.avatar}
            image={mine?.avatarImage}
            color={mine?.color}
          />
        ),
        note: bot.readsOnly ? 'Does not change files' : undefined,
        has: mine ? `/bots?chat=${mine.threads[0]?.id}` : null,
        add: { kind: 'bot', bot },
      };
    }),
    skills: SKILL_LISTINGS.map((s) => {
      const icon = <SkillBadgeIcon name={s.name} size={24} />;
      if (allProjects && allList.length > 0) {
        const present = allList.flatMap((p) => {
          const found = (skillsByProject[p.id] ?? []).find((x) => sameName(x.name, s.name));
          return found ? [{ project: p, skill: found }] : [];
        });
        const missing = allList.filter((p) => !present.some((x) => x.project.id === p.id));
        return {
          key: s.name,
          name: s.name,
          about: `${s.when}.`,
          groups: [s.category],
          icon,
          scope: scopeBadge(
            present.map((x) => x.project),
            allList.length,
          ),
          has: present[0] ? chat('skills', present[0].project.id) : null,
          manage:
            present.length > 0
              ? {
                  kind: 'skill',
                  name: s.name,
                  icon,
                  existing: present.map((x) => ({ projectId: x.project.id, itemId: x.skill.id })),
                }
              : undefined,
          add: { kind: 'skill', skill: s, projectIds: missing.map((p) => p.id) },
        };
      }
      return {
        key: s.name,
        name: s.name,
        about: `${s.when}.`,
        groups: [s.category],
        icon,
        has: skills.some((x) => sameName(x.name, s.name)) ? chat('skills') : null,
        add: { kind: 'skill', skill: s },
      };
    }),
    subagents: SUBAGENTS.map((s) => {
      const hasOne = subagents.some((x) => sameName(x.name, s.name));
      return {
        key: s.name,
        name: s.name,
        about: s.purpose,
        groups: [s.category],
        icon: <SubagentBadgeIcon name={s.name} size={24} />,
        note: s.access === 'read' ? 'Does not change files' : undefined,
        scope:
          allProjects && hasOne
            ? { label: 'All projects', title: 'Available in all projects', all: true }
            : undefined,
        has: hasOne ? chat('specialists') : null,
        add: { kind: 'subagent', subagent: s },
      };
    }),
    apps: KNOWN_SERVICES.map((s) => {
      const baseNote = NEEDS[ownApp(s.setup?.key) ? 'page' : s.how];
      const icon = <ServiceIcon name={s.name} size={32} />;
      if (allProjects && allList.length > 0) {
        const present = allList.flatMap((p) => {
          const found = (serversByProject[p.id] ?? []).find(
            (x) => x.url !== null && asKept(x.url) === asKept(s.url),
          );
          return found ? [{ project: p, server: found }] : [];
        });
        const missing = allList.filter((p) => !present.some((x) => x.project.id === p.id));
        return {
          key: s.name,
          name: s.label,
          about: s.about,
          groups: s.popular ? [POPULAR, s.group] : [s.group],
          icon,
          note: baseNote,
          warning: s.warning,
          scope: scopeBadge(
            present.map((x) => x.project),
            allList.length,
            present.some((x) => x.server.allProjects),
          ),
          has: present[0] ? chat('tools', present[0].project.id) : null,
          manage:
            present.length > 0
              ? {
                  kind: 'app',
                  name: s.label,
                  icon,
                  existing: present.map((x) => ({
                    projectId: x.project.id,
                    itemId: x.server.id,
                  })),
                  hasKeys: present.some((x) => x.server.keys.length > 0),
                  allProjects: present.some((x) => x.server.allProjects),
                }
              : undefined,
          connected: present.length > 0,
          add: { kind: 'app', app: s, projectIds: missing.map((p) => p.id) },
        };
      }
      const hasUrl = servers.some((x) => x.url !== null && asKept(x.url) === asKept(s.url));
      return {
        key: s.name,
        name: s.label,
        about: s.about,
        groups: s.popular ? [POPULAR, s.group] : [s.group],
        icon,
        // ProjectBot's own app there leaves only the sign-in.
        note: baseNote,
        warning: s.warning,
        has: hasUrl ? chat('tools') : null,
        connected: hasUrl,
        add: { kind: 'app', app: s },
      };
    }),
  };
  const connectedCount = listings.apps.filter((l) => l.connected).length;
  const filterConnected = tab === 'apps' && onlyConnected && connectedCount > 0;
  const asked = words.toLowerCase().split(/\s+/).filter(Boolean);
  const matching = listings[tab].filter((l) => {
    const text =
      `${l.name} ${l.role ?? ''} ${l.about} ${l.groups.map((g) => LABELS[g]).join(' ')}`.toLowerCase();
    return asked.every((w) => text.includes(w));
  });
  const shown = matching.filter(
    (l) =>
      (category === 'all' || l.groups.includes(category)) && (!filterConnected || !!l.connected),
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
  const projectOptions = projects
    ? [
        ...(canAll ? [{ value: ALL_PROJECTS, label: 'All projects' }] : []),
        ...projects.map((p) => ({ value: p.id, label: p.name })),
      ]
    : [];
  const selectedProject = allProjects ? ALL_PROJECTS : projectId;
  const close = () => setAdding(null);

  const skillTargetIds = adding?.kind === 'skill' ? adding.projectIds : undefined;
  const skillPrimaryId = skillTargetIds?.[0] ?? projectId ?? firstProjectId;
  const appTargetIds = adding?.kind === 'app' ? adding.projectIds : undefined;
  const appPrimaryId = appTargetIds?.[0] ?? projectId ?? firstProjectId;
  const craftTargetIds = adding?.kind === 'craft' ? adding.projectIds : undefined;
  const craftPrimaryId = craftTargetIds?.[0] ?? projectId ?? firstProjectId;
  const botPrimaryId =
    (adding?.kind === 'bot' ? adding.targetId : undefined) ?? projectId ?? firstProjectId;

  return (
    <main className="page marketplace">
      <div className="sticky-head one-row">
        <div className="page-header">
          <div>
            <h1>Marketplace</h1>
          </div>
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
          <div className="market-actions">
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
                disabled={!hasTarget}
                title="Connect a server that is not in this list, by its address or its command"
                onClick={() =>
                  setAdding({
                    kind: 'app',
                    app: null,
                    projectIds: allProjects ? allList.map((p) => p.id) : undefined,
                  })
                }
              >
                <PlusIcon size={14} /> Add custom
              </button>
            )}
            {selectedProject !== null && (
              <Dropdown
                label="Project"
                value={selectedProject}
                options={projectOptions}
                onChange={choose}
              />
            )}
          </div>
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
                <li
                  key={l.key}
                  className={
                    l.has || l.manage
                      ? l.has
                        ? 'is-connected is-clickable'
                        : 'is-connected'
                      : undefined
                  }
                  onClick={
                    l.has
                      ? (e) => {
                          if ((e.target as HTMLElement).closest('button, a')) return;
                          void navigate(l.has!);
                        }
                      : undefined
                  }
                >
                  <span className={`market-icon is-${tab}`} aria-hidden="true">
                    {l.icon}
                  </span>
                  <div className="market-words">
                    <h3>
                      {l.name}
                      {l.role && <span className="muted"> {l.role}</span>}
                    </h3>
                    <p>{l.about}</p>
                    <span className="market-meta-line">
                      {l.scope && (
                        <span
                          className={`market-scope${l.scope.all ? ' is-all' : ''}`}
                          title={l.scope.title}
                        >
                          {l.scope.label}
                        </span>
                      )}
                      <span className="faint">
                        {[key ? null : LABELS[l.groups.at(-1)!], l.note]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </span>
                    {l.warning && <span className="service-warning">{l.warning}</span>}
                  </div>
                  {l.manage ? (
                    <button
                      type="button"
                      className="btn btn-sm"
                      aria-label={`Manage ${l.name} projects`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setAdded(null);
                        setScoping(l.manage!);
                      }}
                    >
                      Manage
                    </button>
                  ) : l.has ? (
                    <Link
                      className="btn btn-sm"
                      to={l.has}
                      aria-label={`Manage ${l.name}`}
                      onClick={(e) => e.stopPropagation()}
                    >
                      Manage
                    </Link>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      disabled={!hasTarget}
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
      {botPrimaryId !== null && adding?.kind === 'bot' && (
        <AgentDialog
          projectId={botPrimaryId}
          chooseProject
          agent={null}
          initial={{
            name: adding.bot.name,
            avatar: portraitIndex(BOT_LISTINGS.indexOf(adding.bot)),
            title: adding.bot.title,
            instructions: adding.bot.instructions,
          }}
          readsOnly={adding.bot.readsOnly}
          team={teams?.flatMap((t) => t.agents) ?? []}
          onClose={close}
          onSaved={(agent) => {
            if (!allProjects) choose(agent.projectId);
            setAdded({
              text: `${agent.name} is ready.`,
              to: `/bots?chat=${agent.threads[0]?.id}`,
              label: `Write to ${agent.name}`,
            });
            void load();
          }}
        />
      )}
      {skillPrimaryId !== null && adding?.kind === 'skill' && (
        <SkillDialog
          projectId={skillPrimaryId}
          projectIds={skillTargetIds}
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
            const missingCraft = allProjects
              ? allList
                  .filter(
                    (p) =>
                      !(serversByProject[p.id] ?? []).some(
                        (s) => !!s.command && isCraftCommand(s.command),
                      ),
                  )
                  .map((p) => p.id)
              : !servers.some((s) => !!s.command && isCraftCommand(s.command)) && projectId !== null
                ? [projectId]
                : [];
            const connect = adding.skill.name === 'Rebuild from a look' && missingCraft.length > 0;
            if (connect) carry.current = true;
            else
              setAdded({
                text: `${adding.skill.name} is ready. Your bots use it when the work comes up.`,
                to: chat('skills', skillPrimaryId),
                label: 'See your skills',
              });
            await load();
            if (connect)
              setAdding({
                kind: 'craft',
                projectIds: allProjects ? missingCraft : undefined,
              });
          }}
        />
      )}
      {hasTarget && adding?.kind === 'subagent' && (
        <NewSubagent
          projectId={allProjects ? null : projectId}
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
      {craftPrimaryId !== null && adding?.kind === 'craft' && (
        <ServerDialog
          projectId={craftPrimaryId}
          projectIds={craftTargetIds}
          agents={agents}
          server={null}
          from={null}
          pick={CRAFT_SERVER}
          onVault={() => void navigate(chat('vault', craftPrimaryId))}
          onClose={() => {
            setAdding(null);
            if (connected.current) {
              connected.current = false;
              return;
            }
            setAdded({
              text: 'Rebuild from a look is ready. Connect Craft Anything when you want bots to use it.',
              to: chat('tools', craftPrimaryId),
              label: 'Open Tools',
            });
          }}
          onSaved={async () => {
            connected.current = true;
            setAdded({
              text: 'Rebuild from a look is ready, and Craft Anything is connected.',
              to: chat('tools', craftPrimaryId),
              label: 'See connected tools',
            });
            await load();
          }}
        />
      )}
      {appPrimaryId !== null && adding?.kind === 'app' && (
        <ServerDialog
          projectId={appPrimaryId}
          projectIds={appTargetIds}
          allProjects={!!appTargetIds}
          agents={agents}
          server={null}
          from={null}
          // Without one it opens on the form for any server, and not on the list this page already is.
          pick={adding.app?.name ?? 'other'}
          onVault={() => void navigate(chat('vault', appPrimaryId))}
          onClose={close}
          onSaved={async () => {
            setAdded({
              text: `${adding.app?.label ?? 'It'} is connected.`,
              to: chat('tools', appPrimaryId),
              label: 'See connected tools',
            });
            await load();
          }}
        />
      )}
      {scoping && allList.length > 0 && (
        <ScopeDialog
          target={scoping}
          projects={allList}
          onClose={() => setScoping(null)}
          onSaved={async (chosen, includeFuture) => {
            const pickedProjects = allList.filter((p) => chosen.includes(p.id));
            const label =
              pickedProjects.length === 0
                ? `${scoping.name} was removed from all projects.`
                : includeFuture
                  ? `${scoping.name} is available in current and future projects.`
                  : pickedProjects.length === allList.length
                    ? `${scoping.name} is now available in all current projects.`
                    : `${scoping.name} is now scoped to ${pickedProjects.map((p) => p.name).join(', ')}.`;
            setAdded(
              pickedProjects.length > 0
                ? {
                    text: label,
                    to: chat(scoping.kind === 'app' ? 'tools' : 'skills', pickedProjects[0]!.id),
                    label: scoping.kind === 'app' ? 'See connected tools' : 'See your skills',
                  }
                : null,
            );
            await load();
          }}
        />
      )}
    </main>
  );
}

/** Changes which projects a connected app or skill is scoped to, without re-signing in. */
function ScopeDialog({
  target,
  projects,
  onClose,
  onSaved,
}: {
  target: ScopeTarget;
  projects: { id: number; name: string }[];
  onClose: () => void;
  onSaved: (chosen: number[], includeFuture: boolean) => Promise<void>;
}) {
  const initialIds = target.existing.map((e) => e.projectId);
  const [selected, setSelected] = useState<number[]>(initialIds);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const allBox = useRef<HTMLInputElement>(null);
  const existingByProject = new Map(target.existing.map((e) => [e.projectId, e.itemId]));
  const [includeFuture, setIncludeFuture] = useState(!!target.allProjects);
  const allSelected = target.kind === 'app' ? includeFuture : selected.length === projects.length;
  const someSelected = selected.length > 0 && !allSelected;

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  useEffect(() => {
    if (allBox.current) allBox.current.indeterminate = someSelected;
  }, [someSelected]);

  const toggleAll = (checked: boolean) => {
    setIncludeFuture(target.kind === 'app' && checked);
    setSelected(checked ? projects.map((p) => p.id) : []);
  };
  const toggleOne = (id: number, checked: boolean) => {
    setIncludeFuture(false);
    setSelected((prev) => (checked ? [...new Set([...prev, id])] : prev.filter((x) => x !== id)));
  };

  const addingNew = selected.some((pid) => !existingByProject.has(pid));
  const keyBlocked = target.kind === 'app' && !!target.hasKeys && (addingNew || includeFuture);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const source = target.existing[0]!;
      if (target.kind === 'app') {
        await teamApi.setToolServerProjects(source.projectId, source.itemId, selected, allSelected);
      } else {
        const toAdd = selected.filter((pid) => !existingByProject.has(pid));
        const toRemove = target.existing.filter((x) => !selected.includes(x.projectId));
        if (toAdd.length > 0) await teamApi.copySkill(source.projectId, source.itemId, toAdd);
        for (const item of toRemove) await teamApi.deleteSkill(item.projectId, item.itemId);
      }
      await onSaved(selected, includeFuture);
      dialog.current?.close();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  const view = target.kind === 'app' ? 'tools' : 'skills';
  return (
    <dialog
      ref={dialog}
      className="confirm-dialog team-dialog"
      aria-label={`Projects for ${target.name}`}
      onClose={onClose}
    >
      <form onSubmit={save}>
        <div className="dialog-body">
          <div className="market-scope-head">
            <span className="tool-icon" aria-hidden="true">
              {target.icon}
            </span>
            <div>
              <h2>{target.name}</h2>
              <p className="muted" style={{ margin: 0 }}>
                Choose which projects can use this {target.kind === 'app' ? 'app' : 'skill'}.
              </p>
            </div>
          </div>

          <div className="market-scope-list">
            <div className="market-scope-row is-all-row">
              <label>
                <input
                  ref={allBox}
                  type="checkbox"
                  checked={allSelected}
                  disabled={busy}
                  onChange={(e) => toggleAll(e.target.checked)}
                />
                <span>
                  <strong>All projects</strong>
                </span>
              </label>
              {target.kind === 'app' && <span className="muted">Includes new projects</span>}
            </div>
            {projects.map((p) => {
              const hasIt = existingByProject.has(p.id);
              const checked = includeFuture || selected.includes(p.id);
              return (
                <div key={p.id} className="market-scope-row">
                  <label>
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={busy}
                      onChange={(e) => toggleOne(p.id, e.target.checked)}
                    />
                    <span>{p.name}</span>
                  </label>
                  {hasIt && (
                    <Link className="market-scope-open" to={`/bots?chat=${view}&in=${p.id}`}>
                      Open
                    </Link>
                  )}
                </div>
              );
            })}
          </div>

          {keyBlocked && (
            <p className="muted" style={{ margin: 0 }}>
              This app uses a project vault key, so it cannot be copied to other projects here.
            </p>
          )}
          {selected.length === 0 && (
            <p className="muted" style={{ margin: 0 }}>
              Unticking every project{' '}
              {target.kind === 'app' ? 'disconnects this app' : 'removes this skill'}.
            </p>
          )}
          {error && (
            <div className="error-banner" role="alert">
              {error}
            </div>
          )}
        </div>
        <div className="dialog-footer">
          <button type="button" className="btn" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button
            type="submit"
            className={selected.length === 0 ? 'btn btn-danger' : 'btn btn-primary'}
            disabled={busy || keyBlocked}
          >
            {busy
              ? 'Saving…'
              : selected.length === 0
                ? target.kind === 'app'
                  ? 'Disconnect'
                  : 'Remove'
                : 'Save'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
