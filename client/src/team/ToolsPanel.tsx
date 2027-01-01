import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { CRAFT_SERVER, isCraftCommand, type CraftProgram } from '../../../shared/craftAnything';
import { isGoogle } from '../../../shared/aiTraining';
import type { TeamAgent } from '../../../shared/team';
import type {
  ToolServer,
  ToolSetups,
  ToolSignIn,
  ToolSuggestion,
} from '../../../shared/toolServers';
import type { VaultKeyEntry } from '../../../shared/vault';
import { ConfirmDelete } from '../components/ConfirmDelete';
import { CopyButton } from '../components/CopyButton';
import { Dropdown } from '../components/Dropdown';
import { GlobeIcon, PlugIcon, PlusIcon, SearchIcon, TerminalIcon } from '../components/icons';
import { ServiceIcon } from '../components/ServiceIcon';
import { serialPoll } from '../lib/serialPoll';
import { specialistsApi } from '../components/specialistsApi';
import type { SpecialistView } from '../../../shared/specialists';
import { KNOWN_SERVICES, serviceAt, type KnownService } from '../../../shared/toolCatalog';
import { AppsPanel } from './AppsPanel';
import { ServicePicker } from './ServicePicker';
import { SubagentTicks, ticksOf, type Ticks } from './SubagentTicks';
import { teamApi } from './teamApi';
import { TrainingPanel } from './TrainingPanel';
import { WhoMayUse, whoWords } from './VaultPanel';

/** MCP servers: tools of other programs and services that chosen bots can use. */
export function ToolsPanel({
  projectId,
  agents,
  onVault,
  back,
}: {
  projectId: number;
  agents: TeamAgent[];
  onVault: () => void;
  /** The way back to the list on a phone, or to reopen a hidden bot list. */
  back?: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [servers, setServers] = useState<ToolServer[] | null>(null);
  const [suggestions, setSuggestions] = useState<ToolSuggestion[]>([]);
  const [editing, setEditing] = useState<ToolServer | ToolSuggestion | 'new' | null>(null);
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  /** Whether Craft Anything is already on this computer, when a bot has suggested it. */
  const [craftOffer, setCraftOffer] = useState<CraftProgram | null>(null);
  /** The suggestion whose Install and connect is running. */
  const [connecting, setConnecting] = useState<number | null>(null);
  const load = useCallback(async () => {
    try {
      const next = await teamApi.toolSuggestions(projectId);
      setSuggestions(next);
      setServers(await teamApi.toolServers(projectId));
      if (next.some((s) => !!s.command && isCraftCommand(s.command))) {
        try {
          setCraftOffer(await teamApi.craftProgram());
        } catch {
          setCraftOffer(null);
        }
      }
    } catch (e) {
      setError((e as Error).message);
    }
  }, [projectId]);
  const connectSuggestion = async (suggestion: ToolSuggestion) => {
    if (!craftOffer || connecting !== null) return;
    setConnecting(suggestion.id);
    setError('');
    try {
      await connectCraft(projectId, suggestion, craftOffer);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setConnecting(null);
    }
  };
  // A bot may suggest one while this is open.
  useEffect(() => serialPoll(load, 5000, { pauseWhenHidden: true }), [load]);
  const q = query.trim().toLowerCase();
  const filteredServers =
    servers && q
      ? servers.filter((s) =>
          `${s.name} ${s.command ?? ''} ${s.url ?? ''} ${s.tools.join(' ')}`
            .toLowerCase()
            .includes(q),
        )
      : servers;
  const toTop = () => {
    const scroller = root.current?.closest('.team-specialists');
    if (scroller && scroller.scrollTop > 0) scroller.scrollTo({ top: 0 });
  };
  return (
    <div className="vault" ref={root}>
      <header className="team-sticky-head">
        <div className="team-sticky-title">
          {back}
          <PlugIcon size={16} className="team-head-icon" />
          <h1>Tools</h1>
        </div>
        {servers && servers.length >= 4 && (
          <div className="vault-toolbar">
            <div className="vault-search">
              <SearchIcon size={14} />
              <input
                type="search"
                className="input"
                aria-label="Filter connected tools"
                placeholder="Filter connected tools"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  toTop();
                }}
              />
            </div>
          </div>
        )}
      </header>
      <section className="panel" aria-label="Connected tools">
        <div className="panel-header">
          <PlugIcon size={16} className="team-head-icon" />
          <h2>Connected tools</h2>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => setEditing('new')}
          >
            <PlusIcon size={14} /> Connect
          </button>
        </div>
        <p className="muted">
          Tools of another program or online service, through an MCP server. A tool may act outside
          the project, so connect only what you trust.
        </p>
        {error && (
          <div className="error-banner" role="alert">
            {error}
          </div>
        )}
        {suggestions.length > 0 && (
          <ul className="routines sign-ins" aria-label="Suggested by your bots">
            {suggestions.map((s) => {
              const known = serviceAt(s.url);
              const craft = !!s.command && isCraftCommand(s.command);
              const offer =
                craft && craftOffer
                  ? craftOffer.ready
                    ? 'Connect'
                    : 'Install and connect'
                  : 'Look at it';
              return (
                <li key={s.id}>
                  <span className="tool-icon" aria-hidden="true">
                    {craft ? (
                      <ServiceIcon name={CRAFT_SERVER} size={20} />
                    ) : known ? (
                      <ServiceIcon name={known.name} size={20} />
                    ) : s.url ? (
                      <GlobeIcon width={18} height={18} />
                    ) : (
                      <TerminalIcon width={18} height={18} />
                    )}
                  </span>
                  <div className="routine-words">
                    <strong>
                      {agents.find((a) => a.id === s.agentId)?.name ?? 'A bot'} suggests {s.name}
                    </strong>
                    <span>{s.why}</span>
                    <span className="tool-server-at">
                      <code>{s.command ?? s.url}</code>
                    </span>
                    <span>
                      {craft && craftOffer && !craftOffer.ready ? (
                        <>
                          It is not on this computer yet. Install and connect fetches the official
                          build and checks its checksum.{' '}
                          <span className="craft-offer-who">
                            Only {agents.find((a) => a.id === s.agentId)?.name ?? 'that bot'} can
                            use it.{' '}
                            <button
                              type="button"
                              className="link-button"
                              onClick={() => setEditing(s)}
                            >
                              Choose bots
                            </button>
                          </span>
                        </>
                      ) : craft && craftOffer?.ready ? (
                        <>
                          It is on this computer.{' '}
                          <span className="craft-offer-who">
                            Only {agents.find((a) => a.id === s.agentId)?.name ?? 'that bot'} can
                            use it.{' '}
                            <button
                              type="button"
                              className="link-button"
                              onClick={() => setEditing(s)}
                            >
                              Choose bots
                            </button>
                          </span>
                        </>
                      ) : (
                        'Not connected. Nothing has been started.'
                      )}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    aria-label={offer === 'Look at it' ? `Look at ${s.name}` : `${offer} ${s.name}`}
                    disabled={connecting === s.id}
                    onClick={() => {
                      if (craft && craftOffer) void connectSuggestion(s);
                      else setEditing(s);
                    }}
                  >
                    {connecting === s.id
                      ? craftOffer && !craftOffer.ready
                        ? 'Installing…'
                        : 'Trying…'
                      : offer}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    aria-label={`Dismiss ${s.name}`}
                    onClick={() =>
                      void teamApi
                        .dismissToolSuggestion(s.id)
                        .then(load, (e: Error) => setError(e.message))
                    }
                  >
                    Dismiss
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {servers?.length === 0 && !suggestions.length && (
          <div className="team-empty-card">
            <PlugIcon size={24} />
            <p>Nothing is connected yet.</p>
            <span className="muted">
              Connect an online service or local tool so chosen bots can use it.
            </span>
            <button type="button" className="btn btn-sm" onClick={() => setEditing('new')}>
              Choose from catalog
            </button>
          </div>
        )}
        {filteredServers?.length === 0 && !!q && (
          <div className="team-empty-card">
            <SearchIcon size={24} />
            <p>No connected tools match “{query.trim()}”.</p>
            <button type="button" className="btn btn-sm" onClick={() => setQuery('')}>
              Clear filter
            </button>
          </div>
        )}
        <ul className="routines sign-ins">
          {filteredServers?.map((s) => {
            const known = serviceAt(s.url);
            return (
              <li key={s.id}>
                <span className="tool-icon" aria-hidden="true">
                  {known ? (
                    <ServiceIcon name={known.name} size={20} />
                  ) : s.url ? (
                    <GlobeIcon width={18} height={18} />
                  ) : (
                    <TerminalIcon width={18} height={18} />
                  )}
                </span>
                <div className="routine-words">
                  <strong>{s.name}</strong>
                  <span className="tool-server-at">
                    <code>{s.command ?? s.url}</code>
                  </span>
                  <span title={s.tools.join(', ')}>
                    {s.tools.length === 1 ? '1 tool' : `${s.tools.length} tools`} ·{' '}
                    {whoWords(s.usedBy, agents)}
                  </span>
                  {s.subagents.length > 0 && (
                    <span>
                      {s.subagents.length === 1 ? '1 subagent' : `${s.subagents.length} subagents`}{' '}
                      may use some of them
                    </span>
                  )}
                  {s.signIn === 'ok' && <span>You are signed in</span>}
                  {s.signIn && s.signIn !== 'ok' && (
                    <span className="tool-server-ended">
                      {s.signIn === 'ended'
                        ? 'Your sign-in has ended, so bots cannot use it'
                        : 'A tool needs more rights than you gave it'}
                    </span>
                  )}
                  {s.without.map((w) => (
                    <span key={w.agentId}>
                      Not for {agents.find((a) => a.id === w.agentId)?.name ?? 'a bot'}: {w.why}
                    </span>
                  ))}
                </div>
                <button
                  type="button"
                  className="btn btn-sm"
                  aria-label={
                    s.signIn && s.signIn !== 'ok' ? `Sign in to ${s.name} again` : `Edit ${s.name}`
                  }
                  onClick={() => setEditing(s)}
                >
                  {s.signIn && s.signIn !== 'ok' ? 'Sign in again' : 'Edit'}
                </button>
                <ConfirmDelete
                  label={`Disconnect ${s.name}`}
                  heading={`Disconnect ${s.name}?`}
                  message="Bots lose its tools with their next message."
                  confirmLabel="Disconnect"
                  onConfirm={async () => {
                    await teamApi.deleteToolServer(s.id);
                    await load();
                  }}
                />
              </li>
            );
          })}
        </ul>
        {servers?.some((s) => isGoogle(s.url)) && <TrainingPanel />}
        {editing && (
          <ServerDialog
            projectId={projectId}
            agents={agents}
            server={editing !== 'new' && 'tools' in editing ? editing : null}
            from={editing !== 'new' && 'why' in editing ? editing : null}
            onVault={onVault}
            onClose={() => setEditing(null)}
            onSaved={load}
          />
        )}
      </section>
      <AppsPanel projectId={projectId} agents={agents} />
    </div>
  );
}

const onItsPage = (s?: KnownService | null) => s?.how === 'page' || s?.how === 'client';

export function ServerDialog({
  projectId,
  projectIds,
  allProjects = false,
  agents,
  server,
  from,
  pick = '',
  onVault,
  onClose,
  onSaved,
}: {
  projectId: number;
  /** When connecting across multiple projects from Marketplace (All projects). */
  projectIds?: number[];
  allProjects?: boolean;
  agents: TeamAgent[];
  server: ToolServer | null;
  from: ToolSuggestion | null;
  /** The service it starts with. */
  pick?: string;
  onVault: () => void;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const targets =
    !server && projectIds && (allProjects || projectIds.length > 1) ? projectIds : null;
  const start = server ?? from;
  const first = KNOWN_SERVICES.find((s) => s.name === pick);
  /** A bot suggested Craft Anything, so the form is that program rather than a raw command. */
  const craftFrom = !!from?.command && isCraftCommand(from.command);
  /** Opened on Craft Anything, for example after its skill is added. */
  const craftPick = !start && pick === CRAFT_SERVER;
  /** One of the list, 'other', or nothing yet. */
  const [service, setService] = useState(craftFrom ? CRAFT_SERVER : start ? 'other' : pick);
  const known = KNOWN_SERVICES.find((s) => s.name === service);
  const [kind, setKind] = useState<'command' | 'url'>((start ?? first)?.url ? 'url' : 'command');
  const [at, setAt] = useState(start?.command ?? start?.url ?? first?.url ?? '');
  const [name, setName] = useState(craftPick ? CRAFT_SERVER : ((start ?? first)?.name ?? ''));
  const [keys, setKeys] = useState<number[]>(server?.keys ?? []);
  /** The header the key goes in, for a service that does not take it as a bearer token. */
  const [keyHeader, setKeyHeader] = useState(server?.keyHeader ?? '');
  /** It is signed in to on its own web page. */
  const [onPage, setOnPage] = useState(server ? !!server.signIn : onItsPage(first));
  const [again, setAgain] = useState(!!server?.signIn && server.signIn !== 'ok');
  const [byHand, setByHand] = useState(false);
  const [client, setClient] = useState({ id: '', secret: '' });
  const [setups, setSetups] = useState<ToolSetups | null>(null);
  /** Another client than the one made before. */
  const [another, setAnother] = useState(false);
  const [signIn, setSignIn] = useState<ToolSignIn | null>(null);
  const [usedBy, setUsedBy] = useState<'all' | number[]>(
    server?.usedBy ?? (from ? [from.agentId] : craftPick || targets ? 'all' : []),
  );
  const [subagents, setSubagents] = useState<SpecialistView[]>([]);
  const [ticks, setTicks] = useState<Ticks>(server ? ticksOf(server) : {});
  const [vault, setVault] = useState<VaultKeyEntry[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  /** Null while Craft Anything's install is still being looked up. */
  const [craftState, setCraftState] = useState<CraftProgram | null>(null);
  /** A suggestion already names its bot. The owner can still pick others. */
  const [pickBots, setPickBots] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
    teamApi.vaultKeys(projectId).then(setVault, (e: Error) => setError(e.message));
    specialistsApi.list(projectId).then(setSubagents, (e: Error) => setError(e.message));
    teamApi.toolSetups().then(setSetups, (e: Error) => setError(e.message));
  }, [projectId]);
  const craft =
    !server && (service === 'craft-anything' || (kind === 'command' && isCraftCommand(at)));
  useEffect(() => {
    if (!craft) return;
    let stop = false;
    teamApi.craftProgram().then(
      (program) => {
        if (stop) return;
        setCraftState(program);
        if (program.command) setAt(program.command);
      },
      (e: Error) => {
        if (stop) return;
        setCraftState({ ready: false, command: null });
        setError(e.message);
      },
    );
    return () => {
      stop = true;
    };
  }, [craft]);
  useEffect(() => {
    if (craftFrom && craftState && !busy) confirm.current?.focus();
  }, [craftFrom, craftState, busy]);
  const suggested = serverName(at, kind);
  const setup = known?.setup;
  const ready = !!setup && !!setups?.ready.includes(setup.key) && !another;
  /** ProjectBot has an app of its own there, so there is nothing to set up. */
  const ours = !!setup && !ready && !another && !!setups?.ours.includes(setup.key);
  const toSetUp = !!setup && !ready && !ours;
  const signsIn = kind === 'url' && onPage && (again || !server?.signIn || at !== server.url);
  /** Only for an address the owner typed, with a key: a service of the list says itself how it takes one. */
  const ownHeader = service === 'other' && kind === 'url' && !onPage && keys.length === 1;
  /** What it offered there may be something else at another address. */
  const moved = at !== (server?.command ?? server?.url);
  const done = async () => {
    if (server && !moved) {
      const before = ticksOf(server);
      for (const { id } of subagents)
        if (String(ticks[id] ?? []) !== String(before[id] ?? []))
          await teamApi.saveSubagentTools(projectId, server.id, id, ticks[id] ?? []);
    }
    if (from) await teamApi.dismissToolSuggestion(from.id);
    await onSaved();
    dialog.current?.close();
  };
  const finish = useEffectEvent(done);
  useEffect(() => {
    if (!signIn) return;
    let over = false;
    const stop = serialPoll(async () => {
      const now = await teamApi.toolSignInState(signIn.id);
      if (over || now.state === 'waiting') return;
      over = true;
      if (now.state === 'done') return finish();
      setSignIn(null);
      setError(now.why);
    }, 1500);
    return () => {
      over = true;
      stop();
      // Nothing is saved for a form that was closed.
      void teamApi.cancelToolSignIn(signIn.id).catch(() => undefined);
    };
  }, [signIn]);
  async function save(event: FormEvent) {
    event.preventDefault();
    if (known?.how === 'key' && !keys.length) return setError('Choose its key first.');
    setBusy(true);
    setError('');
    try {
      let command = kind === 'command' ? at : null;
      if (craft && craftState && !craftState.ready) {
        const program = await teamApi.installCraft();
        if (!program.command) throw new Error('Craft Anything did not install.');
        setCraftState(program);
        setAt(program.command);
        command = program.command;
      }
      const input = {
        name: name || suggested,
        command,
        url: kind === 'url' ? at : null,
        // One that was deleted from the vault meanwhile goes too.
        keys: onPage || targets ? [] : keys.filter((k) => vault.some((v) => v.id === k)),
        keyHeader: ownHeader && !targets ? keyHeader.trim() || null : null,
        signIn: kind === 'url' && onPage,
        usedBy: targets ? ('all' as const) : usedBy,
        ...(allProjects && { allProjects: true }),
      };
      if (targets && known?.how === 'key')
        throw new Error('Keys are kept per project. Choose a project above to connect this app.');
      let toPage = signsIn;
      if (!toPage)
        try {
          await teamApi.saveToolServer(projectId, server?.id ?? null, input);
          if (targets && !allProjects)
            for (const pid of targets.slice(1))
              await teamApi.saveToolServer(pid, null, input).catch((err: Error) => {
                if (!err.message.includes('connected already')) throw err;
              });
        } catch (e) {
          if (!(e as Error).message.startsWith('It asks for a sign-in')) throw e;
          setOnPage(true);
          toPage = true;
        }
      if (!toPage) return await done();
      const own =
        (setup ? toSetUp : byHand) && client.id
          ? { id: client.id, secret: client.secret || null }
          : null;
      setSignIn(
        await teamApi.toolSignIn(projectId, server?.id ?? null, {
          ...input,
          client: own,
          ...(targets ? { alsoProjects: targets.slice(1) } : {}),
        }),
      );
    } catch (e) {
      const why = (e as Error).message;
      if (why.includes('client ID')) {
        if (setup) setAnother(true);
        else setByHand(true);
      }
      setError(why);
    } finally {
      setBusy(false);
    }
  }
  const clientFields = (needed: boolean) => (
    <>
      <input
        className="input"
        aria-label="Client ID"
        placeholder="Client ID"
        spellCheck={false}
        required={needed}
        value={client.id}
        onChange={(e) => setClient({ ...client, id: e.target.value.trim() })}
      />
      {setup?.secret !== false && (
        <input
          className="input"
          type="password"
          aria-label={needed ? 'Client secret' : 'Client secret, if it has one'}
          placeholder={needed ? 'Client secret' : 'Client secret, if it has one'}
          required={needed}
          value={client.secret}
          onChange={(e) => setClient({ ...client, secret: e.target.value.trim() })}
        />
      )}
    </>
  );
  return (
    <dialog
      ref={dialog}
      className="confirm-dialog team-dialog"
      aria-labelledby={`${id}-heading`}
      onClose={onClose}
    >
      {signIn && (
        <div>
          <div className="dialog-body">
            <h2 id={`${id}-heading`}>Sign in to {name || suggested}</h2>
            <p>
              The page of <strong>{signIn.host}</strong> opens in a new tab. Sign in there and allow
              ProjectBot. It is connected as soon as you are back.
            </p>
            <p className="muted">
              ProjectBot keeps the sign-in locked on this computer. Bots use the tools without
              getting it.
            </p>
            <p className="tool-sign-in-wait" role="status">
              Waiting for you to finish there…
            </p>
          </div>
          <div className="dialog-footer">
            <button type="button" className="btn" onClick={() => setSignIn(null)}>
              Back
            </button>
            <a className="btn btn-primary" href={signIn.page} target="_blank" rel="noreferrer">
              Open {signIn.host}
            </a>
          </div>
        </div>
      )}
      <form onSubmit={save} autoComplete="off" hidden={!!signIn}>
        <div className="dialog-body">
          <h2 id={signIn ? undefined : `${id}-heading`}>
            {server ? `Edit ${server.name}` : 'Connect tools'}
          </h2>
          {from && (
            <div className="team-notice is-inline tool-suggested">
              {agents.find((a) => a.id === from.agentId)?.name ?? 'A bot'} wrote this. Check that
              you know and trust it before you connect.
              <span>{from.why}</span>
              <code>{from.command ?? from.url}</code>
            </div>
          )}
          {!service && (
            <ServicePicker
              onPick={(chosen) => {
                if (chosen === 'craft-anything') {
                  setService('craft-anything');
                  setKind('command');
                  setAt('');
                  setName('craft-anything');
                  setOnPage(false);
                  setKeys([]);
                  setByHand(false);
                  setAnother(false);
                  setClient({ id: '', secret: '' });
                  setUsedBy('all');
                  setCraftState(null);
                  return;
                }
                setService(chosen?.name ?? 'other');
                setKind(chosen ? 'url' : 'command');
                setAt(chosen?.url ?? '');
                setName(chosen?.name ?? '');
                setOnPage(onItsPage(chosen));
                setKeys([]);
                setByHand(false);
                setAnother(false);
                setClient({ id: '', secret: '' });
                setCraftState(null);
              }}
            />
          )}
          {(craftFrom || (service && !start)) && (
            <div className="service-chosen">
              {(known || service === 'craft-anything') && (
                <span className="tool-icon" aria-hidden="true">
                  <ServiceIcon name={known?.name ?? 'craft-anything'} size={22} />
                </span>
              )}
              <div>
                <strong>
                  {service === 'craft-anything'
                    ? 'Craft Anything'
                    : (known?.label ?? 'Something else')}
                </strong>
                <span>
                  {service === 'craft-anything'
                    ? craftState?.ready
                      ? 'It is on this computer. Connect gives it to the bots you choose.'
                      : craftState
                        ? 'It is not on this computer yet. Install and connect fetches the official build and checks its checksum.'
                        : 'Checking this computer…'
                    : !known
                      ? 'By the command or address in its guide'
                      : known.how === 'open'
                        ? 'It is open to all, without an account'
                        : known.how === 'key'
                          ? 'With a key you make there and keep in the vault'
                          : toSetUp
                            ? 'A setup of a few minutes, once. Then you sign in on its web page'
                            : 'Next, you sign in on its web page and allow there what bots may do'}
                </span>
                {known?.warning && <span className="service-warning">{known.warning}</span>}
              </div>
              {!from && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    setService('');
                    setError('');
                    setCraftState(null);
                  }}
                >
                  Change
                </button>
              )}
            </div>
          )}
          {setup && ready && (
            <p className="muted">
              It uses the {setup.whose} client you made before.{' '}
              <button type="button" className="link-button" onClick={() => setAnother(true)}>
                Use another
              </button>
            </p>
          )}
          {setup && ours && (
            <p className="muted">
              ProjectBot signs you in with its own {setup.whose} app, so there is nothing to set up.{' '}
              <button type="button" className="link-button" onClick={() => setAnother(true)}>
                Use a client of my own
              </button>
            </p>
          )}
          {setup && setups && toSetUp && (
            <section className="service-setup" aria-label={`Set up ${setup.whose}`}>
              <p>
                {setups.ours.includes(setup.key)
                  ? `With a client of your own, nothing of your sign-in passes ProjectBot’s website, and its tools can ask ${setup.whose} for more.`
                  : `${setup.whose} lets in only apps that you register there yourself.`}
                {setup.key === 'google' && ' You do this once for all Google apps here.'}
              </p>
              <ol>
                {setup.steps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
              <a className="btn btn-sm" href={setup.page} target="_blank" rel="noreferrer">
                Open {setup.whose}’s page
              </a>
              {setup.wantsAddress && (
                <div className="service-address">
                  <code>{setups.address}</code>
                  <CopyButton text={setups.address} what="the address" />
                </div>
              )}
              {clientFields(true)}
            </section>
          )}
          <div className="field" hidden={service !== 'other'}>
            <label>Where it runs</label>
            <Dropdown
              label="Where it runs"
              value={kind}
              options={[
                { value: 'command', label: 'On this computer' },
                { value: 'url', label: 'On the web' },
              ]}
              onChange={(value) => {
                setKind(value as 'command' | 'url');
                setAt('');
                setKeys([]);
                setOnPage(false);
              }}
            />
          </div>
          <div className="field" hidden={service !== 'other'}>
            <label htmlFor={`${id}-at`}>{kind === 'command' ? 'Command' : 'Address'}</label>
            <input
              id={`${id}-at`}
              className="input"
              required={service === 'other'}
              spellCheck={false}
              placeholder={
                kind === 'command' ? 'npx -y @example/mcp-server' : 'https://mcp.example.com/mcp'
              }
              value={at}
              onChange={(e) => {
                const next = e.target.value;
                if (isCraftCommand(next) !== isCraftCommand(at)) setCraftState(null);
                setAt(next);
                setError('');
              }}
            />
            <small className="muted">
              {kind === 'command'
                ? `Connect runs this program in ${from?.folder ?? 'the project’s folder'}, with your rights on this computer.${from?.ownFile ? ' It uses a file of the project, so a bot could change later what it does.' : ''}${service === 'other' && craft && craftState && !craftState.ready ? ' It is not on this computer yet. Install and connect fetches the official build and checks its checksum.' : ''}`
                : 'Connect calls this address once to see its tools.'}
            </small>
          </div>
          <div className="field" hidden={!service || craftFrom}>
            <label htmlFor={`${id}-name`}>Name</label>
            <input
              id={`${id}-name`}
              className="input"
              required={!!service && !suggested && !craftFrom}
              maxLength={30}
              spellCheck={false}
              autoCapitalize="none"
              placeholder={suggested || 'notes'}
              value={name}
              onChange={(e) => setName(e.target.value.toLowerCase().replace(/[\s_]/g, '-'))}
            />
          </div>
          <div
            className="field"
            role="group"
            hidden={service !== 'other' && !byHand && known?.how !== 'key'}
            aria-label={kind === 'url' ? 'How bots get in' : 'Keys it needs'}
          >
            <label>{kind === 'url' ? 'How bots get in' : 'Keys it needs'}</label>
            {kind === 'url' ? (
              <Dropdown
                label="How bots get in"
                value={onPage ? 'page' : String(keys[0] ?? '')}
                options={[
                  ...(known?.how === 'key'
                    ? [
                        {
                          value: '',
                          label: vault.length ? 'Choose a key' : 'No key in the vault yet',
                        },
                      ]
                    : [
                        { value: '', label: 'It is open to all' },
                        {
                          value: 'page',
                          label: 'I sign in on its web page',
                          sub: 'For most online services',
                        },
                      ]),
                  ...vault.map((k) => ({ value: String(k.id), label: `With the key ${k.name}` })),
                ]}
                onChange={(value) => {
                  setOnPage(value === 'page');
                  setKeys(Number(value) ? [Number(value)] : []);
                }}
              />
            ) : (
              vault.length > 0 && (
                <div className="bot-rules-who">
                  {vault.map((k) => (
                    <label key={k.id}>
                      <input
                        type="checkbox"
                        checked={keys.includes(k.id)}
                        onChange={(e) =>
                          setKeys(
                            e.target.checked ? [...keys, k.id] : keys.filter((x) => x !== k.id),
                          )
                        }
                      />
                      {k.name}
                    </label>
                  ))}
                </div>
              )
            )}
            {onPage && server?.signIn === 'ok' && (
              <label className="bot-rules-check">
                <input
                  type="checkbox"
                  checked={again}
                  onChange={(e) => setAgain(e.target.checked)}
                />
                <span>
                  Sign in again
                  <small>To use another account</small>
                </span>
              </label>
            )}
            {onPage && byHand && clientFields(false)}
            {known?.keyPage && (
              <a href={known.keyPage} target="_blank" rel="noreferrer">
                How to make a key there
              </a>
            )}
            {ownHeader && (
              <label className="tool-key-header">
                <span>Header for the key</span>
                <input
                  className="input"
                  aria-label="Header for the key"
                  placeholder="Authorization"
                  value={keyHeader}
                  maxLength={64}
                  spellCheck={false}
                  autoComplete="off"
                  onChange={(e) => setKeyHeader(e.target.value)}
                />
                <small className="muted">
                  Leave it empty unless the service wants its key in a header of its own, such as
                  X-API-Key.
                </small>
              </label>
            )}
            <small className="muted" hidden={onPage}>
              Keys come from the{' '}
              <button type="button" className="link-button" onClick={onVault}>
                vault
              </button>
              . A bot needs to be allowed the key there too.
            </small>
          </div>
          {service && targets ? (
            <p className="muted">
              {known?.how === 'key'
                ? 'Keys are kept per project. Choose a project above to connect this app.'
                : allProjects
                  ? 'Available to all bots in current and future projects.'
                  : `Available to all bots across ${targets.length} projects.`}
            </p>
          ) : service && craftFrom && !pickBots ? (
            <p>
              Only {agents.find((a) => a.id === from?.agentId)?.name ?? 'This bot'} can use it.{' '}
              <button type="button" className="link-button" onClick={() => setPickBots(true)}>
                Choose bots
              </button>
            </p>
          ) : (
            service && <WhoMayUse agents={agents} usedBy={usedBy} onChange={setUsedBy} />
          )}
          {server && !moved && (
            <SubagentTicks
              subagents={subagents}
              tools={server.tools}
              ticks={ticks}
              onChange={setTicks}
            />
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
          {service && (
            <button
              ref={confirm}
              type="submit"
              className="btn btn-primary"
              disabled={
                busy ||
                (!!setup && !setups) ||
                (craft && !craftState) ||
                (!!targets && known?.how === 'key')
              }
            >
              {busy
                ? craft && !craftState?.ready
                  ? 'Installing…'
                  : 'Trying it…'
                : signsIn
                  ? 'Continue'
                  : server
                    ? 'Save'
                    : craft && craftState && !craftState.ready
                      ? 'Install and connect'
                      : craft && !craftState
                        ? 'Checking…'
                        : 'Connect'}
            </button>
          )}
        </div>
      </form>
    </dialog>
  );
}

/** Install when it is missing, then connect that suggestion for the bot that wrote it. */
async function connectCraft(
  projectId: number,
  suggestion: ToolSuggestion,
  offer: CraftProgram,
): Promise<void> {
  let command = offer.command;
  if (!offer.ready) {
    const program = await teamApi.installCraft();
    if (!program.command) throw new Error('Craft Anything did not install.');
    command = program.command;
  }
  if (!command) throw new Error('Craft Anything did not install.');
  await teamApi.saveToolServer(projectId, null, {
    name: suggestion.name,
    command,
    url: null,
    keys: [],
    signIn: false,
    usedBy: [suggestion.agentId],
  });
  await teamApi.dismissToolSuggestion(suggestion.id);
}

/** "npx -y @example/notes-mcp-server" and "https://mcp.notes.com/mcp" are "notes" until the owner says
 *  otherwise. */
export function serverName(at: string, kind: 'command' | 'url'): string {
  let word: string;
  if (kind === 'url') {
    const url = URL.canParse(at.trim()) ? new URL(at.trim()) : null;
    word = url?.hostname.split('.').slice(-2)[0] ?? '';
  } else {
    const words = at.trim().match(/"[^"]*"|'[^']*'|\S+/g) ?? [];
    const what = words.slice(1).find((w) => !w.startsWith('-')) ?? words[0] ?? '';
    word = what
      .replace(/["']/g, '')
      .split(/[\\/]/)
      .pop()!
      .replace(/(.)@.*$/, '$1')
      .replace(/\.\w+$/, '');
  }
  return word
    .toLowerCase()
    .replace(/(^|[-_])(mcp|server)(?=[-_]|$)/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^[^a-z]+|-+$/g, '')
    .slice(0, 30);
}

/** This bot's Craft Anything suggestion, shown in the chat as well as under Tools. */
export function CraftSuggestCard({
  agent,
  agents,
  visible,
  onVault,
}: {
  agent: TeamAgent;
  agents: TeamAgent[];
  visible: boolean;
  onVault: () => void;
}) {
  const [suggestion, setSuggestion] = useState<ToolSuggestion | null>(null);
  const [offer, setOffer] = useState<CraftProgram | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    const next = await teamApi.toolSuggestions(agent.projectId);
    const craft =
      next.find(
        (item) => item.agentId === agent.id && !!item.command && isCraftCommand(item.command),
      ) ?? null;
    setSuggestion(craft);
    if (!craft) {
      setOffer(null);
      setOpen(false);
      return;
    }
    try {
      setOffer(await teamApi.craftProgram());
    } catch {
      setOffer(null);
    }
  }, [agent.id, agent.projectId]);
  useEffect(() => {
    if (!visible) return;
    return serialPoll(load, 5000, { pauseWhenHidden: true });
  }, [visible, load]);
  if (!suggestion) return null;
  const label = offer ? (offer.ready ? 'Connect' : 'Install and connect') : 'Look at it';
  const why = suggestion.why.trim().replace(/([^.!?])$/, '$1.');
  const connect = async () => {
    if (!offer || busy) return;
    setBusy(true);
    setError('');
    try {
      await connectCraft(agent.projectId, suggestion, offer);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="skill-draft">
      <span>
        <strong>{agent.name}</strong> suggests Craft Anything. {why}{' '}
        {offer && !offer.ready
          ? 'It is not on this computer yet. Install and connect fetches the official build and checks its checksum.'
          : offer?.ready
            ? 'It is on this computer.'
            : 'Nothing has been started.'}{' '}
        <span className="craft-offer-who">
          Only {agent.name} can use it.{' '}
          <button
            type="button"
            className="link-button"
            disabled={busy}
            onClick={() => setOpen(true)}
          >
            Choose bots
          </button>
        </span>
      </span>
      <button
        type="button"
        className="btn btn-sm btn-primary"
        aria-label={
          label === 'Look at it' ? `Look at ${suggestion.name}` : `${label} ${suggestion.name}`
        }
        disabled={busy}
        onClick={() => {
          if (offer) void connect();
          else setOpen(true);
        }}
      >
        {busy ? (offer && !offer.ready ? 'Installing…' : 'Trying…') : label}
      </button>
      <button
        type="button"
        className="btn btn-sm"
        aria-label={`Dismiss ${suggestion.name}`}
        onClick={() => {
          void teamApi
            .dismissToolSuggestion(suggestion.id)
            .then(load)
            .catch((e: Error) => setError(e.message));
        }}
      >
        Dismiss
      </button>
      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}
      {open && (
        <ServerDialog
          projectId={agent.projectId}
          agents={agents}
          server={null}
          from={suggestion}
          onVault={onVault}
          onClose={() => setOpen(false)}
          onSaved={load}
        />
      )}
    </div>
  );
}
