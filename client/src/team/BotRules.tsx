import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { BotRules, BrowserProfile, TeamAgent } from '../../../shared/team';
import { Dropdown, type DropdownOption } from '../components/Dropdown';
import { CloseIcon, ShieldIcon } from '../components/icons';
import { teamApi } from './teamApi';

const STEPS = [1, 2, 4, 8, 15, 30];
const HOURLY = [5, 10, 30, 60, 100, 200];

/** Keeps a value that was set another way in the list, so it shows as it is. */
const withValue = (list: number[], value: number) =>
  [...new Set([...list, value])].sort((a, b) => a - b);

const WORK: DropdownOption<BotRules['work']>[] = [
  {
    value: 'tool',
    label: 'As its AI tool is set up',
    sub: 'That tool decides what it asks you first, which can be nothing. Codex may let a model of its own answer in your place',
  },
  {
    value: 'read',
    label: 'Only read',
    sub: 'It cannot change files or cards, or run commands',
  },
  { value: 'edit', label: 'Change files, and ask me for the rest' },
  {
    value: 'auto',
    label: 'Decide by itself',
    sub: 'It works on while you are away. Claude Code can then write outside the project too. Only Claude Code and Codex can do this, others ask',
  },
];
const BROWSER: DropdownOption<BotRules['browser']>[] = [
  { value: 'any', label: 'Any website' },
  { value: 'listed', label: 'Only websites I list' },
  { value: 'off', label: 'No browser' },
];

const DESKTOP: DropdownOption<BotRules['desktop']>[] = [
  { value: 'off', label: 'Off' },
  { value: 'on', label: 'On', sub: 'It uses anything on your screen without asking' },
];
/** The earlier, careful choice: shown only where it is in use. */
const EACH_APP: DropdownOption<BotRules['desktop']> = {
  value: 'ask',
  label: 'On, but ask me for each app',
  sub: 'It also asks before it buys, sends or deletes. Your browser stays out of reach',
};
const SERIOUS: DropdownOption<BotRules['serious']>[] = [
  {
    value: 'ask',
    label: 'Ask me first',
    sub: 'It recognises buttons by their words, so it can miss one',
  },
  { value: 'free', label: 'Do it without asking' },
];
/** The rules in one line, for who has not opened them. */
function inWords(rules: BotRules): string {
  const of = <T extends string>(list: DropdownOption<T>[], value: T) =>
    list.find((o) => o.value === value)?.label;
  return [
    `The project's files: ${of(WORK, rules.work)}`,
    `Web browser: ${of(BROWSER, rules.browser)}`,
    ...(rules.desktop === 'off'
      ? []
      : [`Screen Use: ${rules.desktop === 'on' ? 'on' : 'the apps you allow'}`]),
    `May talk to: ${rules.talksTo === 'all' ? 'Every bot in the project' : 'No other bot'}`,
  ].join('. ');
}

/** The rules themselves. `others` lets the owner pick bots one by one. */
export function RulesFields({
  projectId,
  rules,
  others,
  onChange,
}: {
  projectId: number;
  rules: BotRules;
  others?: TeamAgent[];
  onChange: (rules: BotRules) => void;
}) {
  const set = (patch: Partial<BotRules>) => onChange({ ...rules, ...patch });
  const talks = rules.talksTo;
  const [desktop, setDesktop] = useState(false);
  useEffect(() => {
    let here = true;
    teamApi.desktop().then(
      (d) => here && setDesktop(d.available && d.here),
      () => undefined,
    );
    return () => {
      here = false;
    };
  }, []);
  return (
    <div className="bot-rules">
      <div className="field">
        <label>The project's files</label>
        <Dropdown
          label="The project's files"
          value={rules.work}
          options={WORK}
          onChange={(work) => set({ work })}
        />
      </div>
      <div className="field">
        <label>Its web browser</label>
        <Dropdown
          label="Its web browser"
          value={rules.browser}
          options={BROWSER}
          onChange={(browser) => set({ browser })}
        />
        {rules.browser === 'listed' && (
          <Sites sites={rules.sites} onChange={(sites) => set({ sites })} />
        )}
      </div>
      {rules.browser !== 'off' && (
        <SignedIn
          projectId={projectId}
          value={rules.signIns}
          alone={!!others}
          onChange={(signIns) => set({ signIns })}
        />
      )}
      {(desktop || rules.desktop !== 'off') && (
        <div className="field">
          <label>Screen Use</label>
          <Dropdown
            label="Screen Use"
            value={rules.desktop}
            options={rules.desktop === 'ask' ? [...DESKTOP, EACH_APP] : DESKTOP}
            onChange={(value) => set({ desktop: value })}
          />
        </div>
      )}
      {(rules.browser !== 'off' || rules.desktop === 'ask') && (
        <div className="field">
          <label>Before it buys, sends, publishes or deletes</label>
          <Dropdown
            label="Before it buys, sends, publishes or deletes"
            value={rules.serious}
            options={SERIOUS}
            onChange={(serious) => set({ serious })}
          />
        </div>
      )}
      <div className="field">
        <label>May talk to</label>
        <Dropdown
          label="May talk to"
          value={talks === 'all' ? 'all' : talks.length || others ? 'some' : 'none'}
          options={[
            { value: 'all', label: 'Every bot in the project' },
            others
              ? { value: 'some', label: 'Only the bots ticked here' }
              : { value: 'none', label: 'No other bot' },
          ]}
          onChange={(value) => set({ talksTo: value === 'all' ? 'all' : [] })}
        />
        {talks !== 'all' && others && (
          <div className="bot-rules-who" role="group" aria-label="Bots it may talk to">
            {others.length === 0 && <p className="muted">There are no other bots yet.</p>}
            {others.map((a) => (
              <label key={a.id}>
                <input
                  type="checkbox"
                  checked={talks.includes(a.id)}
                  onChange={(e) =>
                    set({
                      talksTo: e.target.checked
                        ? [...talks, a.id]
                        : talks.filter((id) => id !== a.id),
                    })
                  }
                />
                {a.name}
              </label>
            ))}
          </div>
        )}
      </div>
      <details className="team-more">
        <summary>More teamwork rules</summary>
        <div className="field">
          <label>What the other bot gets</label>
          <Dropdown
            label="What the other bot gets"
            value={rules.context}
            options={[
              { value: 'message', label: 'Only the message' },
              {
                value: 'recent',
                label: 'The message and the recent chat',
                sub: 'Fewer misunderstandings, and it uses more of your plan',
              },
            ]}
            onChange={(context) => set({ context })}
          />
        </div>
        <label className="bot-rules-check">
          <input
            type="checkbox"
            checked={rules.mayRead}
            onChange={(e) => set({ mayRead: e.target.checked })}
          />
          <span>
            May read the chats of those bots
            <small>It looks them up itself when it needs to</small>
          </span>
        </label>
        <label className="bot-rules-check">
          <input
            type="checkbox"
            checked={rules.confirm}
            onChange={(e) => set({ confirm: e.target.checked })}
          />
          <span>
            Ask me before a message goes to another bot
            <small>Answers to a question always go back</small>
          </span>
        </label>
        <div className="bot-rules-limits">
          <div className="field">
            <label>Stop and tell me after</label>
            <Dropdown
              label="Stop and tell me after"
              value={rules.maxHops}
              options={withValue(STEPS, rules.maxHops).map((n) => ({
                value: n,
                label: n === 1 ? '1 step without me' : `${n} steps without me`,
              }))}
              onChange={(maxHops) => set({ maxHops })}
            />
          </div>
          <div className="field">
            <label>At most</label>
            <Dropdown
              label="At most"
              value={rules.perHour}
              options={withValue(HOURLY, rules.perHour).map((n) => ({
                value: n,
                label: `${n} messages an hour`,
              }))}
              onChange={(perHour) => set({ perHour })}
            />
          </div>
        </div>
      </details>
    </div>
  );
}

function Sites({ sites, onChange }: { sites: string[]; onChange: (sites: string[]) => void }) {
  const [text, setText] = useState('');
  const add = () => {
    const site = text
      .trim()
      .toLowerCase()
      .replace(/^[a-z]+:\/\//, '')
      .replace(/^www\./, '')
      .replace(/[/?#:].*$/, '');
    if (site) onChange([...new Set([...sites, site])]);
    setText('');
  };
  return (
    <div className="bot-rules-sites">
      {sites.length > 0 && (
        <ul aria-label="Websites it may visit">
          {sites.map((site) => (
            <li key={site}>
              {site}
              <button
                type="button"
                className="icon-round"
                aria-label={`Remove ${site}`}
                onClick={() => onChange(sites.filter((s) => s !== site))}
              >
                <CloseIcon />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="bot-rules-add">
        <input
          className="input"
          aria-label="Add a website"
          placeholder="example.com"
          inputMode="url"
          autoCapitalize="none"
          value={text}
          onChange={(e) => setText(e.target.value)}
          // What is typed counts, also when Save comes right after it.
          onBlur={add}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            add();
          }}
        />
        <button type="button" className="btn" onClick={add}>
          Add
        </button>
      </div>
    </div>
  );
}

/** Which bots it shares its browser with. A new profile is made right here. */
function SignedIn({
  projectId,
  value,
  alone,
  onChange,
}: {
  projectId: number;
  value: BotRules['signIns'];
  /** These are the rules of one bot. */
  alone: boolean;
  onChange: (value: BotRules['signIns']) => void;
}) {
  const [browsers, setBrowsers] = useState<BrowserProfile[]>([]);
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(
    () => teamApi.browsers(projectId).then(setBrowsers, (e: Error) => setError(e.message)),
    [projectId],
  );
  useEffect(() => void load(), [load]);
  const add = async () => {
    if (!name?.trim()) return;
    setError('');
    try {
      const made = await teamApi.addBrowserProfile(projectId, name);
      await load();
      setName(null);
      onChange(made.id!);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <div className="field">
      <label>Signed in to websites</label>
      <Dropdown
        label="Signed in to websites"
        value={name === null ? String(value) : 'new'}
        options={[
          { value: 'project', label: 'Together with the bots of this project' },
          {
            value: 'own',
            label: alone ? 'On its own' : 'Each bot on its own',
            sub: alone
              ? 'A browser for this bot alone, signed in nowhere at first'
              : 'A browser for every bot, signed in nowhere at first',
          },
          ...browsers.flatMap((b) =>
            b.id === null
              ? []
              : [
                  {
                    value: String(b.id),
                    label: b.name,
                    sub: b.usedBy.length ? `Used by ${b.usedBy.join(', ')}` : 'No bot uses it yet',
                  },
                ],
          ),
          {
            value: 'new',
            label: 'A new profile…',
            sub: 'A browser that only the bots you choose it for share',
          },
        ]}
        onChange={(to) => {
          setError('');
          setName(to === 'new' ? '' : null);
          if (to !== 'new') onChange(to === 'project' || to === 'own' ? to : Number(to));
        }}
      />
      {name !== null && (
        <div className="bot-rules-add">
          <input
            className="input"
            // Save must not pass over a name that was typed and not added.
            ref={(field) => field?.setCustomValidity('Add it first, or choose another browser')}
            aria-label="Name of the profile"
            placeholder="Shop account"
            maxLength={40}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              // Not the form around it.
              e.preventDefault();
              void add();
            }}
          />
          <button type="button" className="btn" disabled={!name.trim()} onClick={() => void add()}>
            Add
          </button>
        </div>
      )}
      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}

/** In the form of one bot: the project's rules, or its own. */
export function OwnRules({
  projectId,
  others,
  rules,
  onChange,
}: {
  projectId: number;
  others: TeamAgent[];
  rules: BotRules | null;
  onChange: (rules: BotRules | null) => void;
}) {
  const [error, setError] = useState('');
  const [shared, setShared] = useState<BotRules | null>(null);
  // Its own rules begin as a copy of the project's.
  const own = () => teamApi.rules(projectId).then(onChange, (e: Error) => setError(e.message));
  return (
    // A field that keeps the form from being saved must be seen.
    <details
      className="team-more"
      onInvalidCapture={(e) => (e.currentTarget.open = true)}
      onToggle={(e) => {
        if (!e.currentTarget.open || shared) return;
        // Only a help: without it the choice still works.
        teamApi.rules(projectId).then(setShared, () => undefined);
      }}
    >
      <summary>What it may do</summary>
      <Dropdown
        label="Rules"
        value={rules ? 'own' : 'project'}
        options={[
          { value: 'project', label: 'Same as the project' },
          { value: 'own', label: 'Its own rules' },
        ]}
        onChange={(value) => (value === 'own' ? void own() : onChange(null))}
      />
      {!rules && shared && <p className="muted bot-rules-words">{inWords(shared)}.</p>}
      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}
      {rules && (
        <RulesFields projectId={projectId} rules={rules} others={others} onChange={onChange} />
      )}
    </details>
  );
}

/** The rules every bot of the project follows, unless it has its own. */
export function RulesDialog({ projectId, onClose }: { projectId: number; onClose: () => void }) {
  const [rules, setRules] = useState<BotRules | null>(null);
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
    teamApi.rules(projectId).then(setRules, (e: Error) => setError(e.message));
  }, [projectId]);
  async function save(event: FormEvent) {
    event.preventDefault();
    try {
      await teamApi.setRules(projectId, rules!);
      dialog.current?.close();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="confirm-dialog team-dialog"
      aria-labelledby={heading}
      onClose={onClose}
    >
      <form onSubmit={save}>
        <div className="dialog-body">
          <h2 id={heading}>
            <ShieldIcon size={16} className="team-head-icon" />
            <span>What bots may do</span>
          </h2>
          <p>For every bot in this project. A bot can get its own rules when you edit it.</p>
          {rules && <RulesFields projectId={projectId} rules={rules} onChange={setRules} />}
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
          <button type="submit" className="btn btn-primary" disabled={!rules}>
            Save
          </button>
        </div>
      </form>
    </dialog>
  );
}
