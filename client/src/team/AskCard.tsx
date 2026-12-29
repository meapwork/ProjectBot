import { useId, useState, type FormEvent } from 'react';
import type { AskFile, BotAsk } from '../../../shared/team';
import { countLines } from '../../../shared/patch';
import { MessageIcon, ShieldIcon } from '../components/icons';
import { Lines, Patch } from './Patch';
import { teamApi } from './teamApi';

/** Codex says what it wants to do; other tools give the name of the tool. */
const WANTS: Record<string, string> = {
  'Run a command': 'wants to run a command',
  'Change files': 'wants to change files',
  'More access': 'wants more access',
  'Reach outside the project': 'wants to use a file outside this project',
};

const KIND = { add: 'New file', change: null, delete: 'Deletes it' };
const PLACE = {
  outside: 'Outside this project',
  guarded: 'Can change what git and the AI tools may do',
};

function Wanted({ file }: { file: AskFile }) {
  const lines = file.patch && !file.cut ? countLines(file.patch) : { added: 0, removed: 0 };
  return (
    <li>
      <p>
        <code>{file.path}</code>
        {KIND[file.kind] && <small className="muted">{KIND[file.kind]}</small>}
        <Lines {...lines} />
      </p>
      {file.place && <p className="team-ask-place">{PLACE[file.place]}</p>}
      {file.patch && <Patch text={file.patch} />}
      {file.cut ? (
        <p>This is not all of it: the change is too long to show here.</p>
      ) : (
        !file.patch && <p className="muted">What changes in it is not known.</p>
      )}
    </li>
  );
}

interface Begun {
  picked: Record<string, string[]>;
  typed: Record<string, string>;
}
/** The tools count their questions from 0 in each session, so the id alone is not enough. */
const begunKey = (threadId: number, ask: BotAsk) =>
  `ask-begun:${threadId}:${ask.id}:${ask.questions.map((q) => q.question).join('|')}`;

/** An answer that was begun, for this tab only: another chat or a reload does not lose it. */
function begun(key: string): Begun {
  try {
    const kept = JSON.parse(sessionStorage.getItem(key) ?? '{}') as Partial<Begun>;
    return { picked: kept.picked ?? {}, typed: kept.typed ?? {} };
  } catch {
    return { picked: {}, typed: {} };
  }
}
function keepBegun(key: string, now: Begun | null): void {
  try {
    if (now) sessionStorage.setItem(key, JSON.stringify(now));
    else sessionStorage.removeItem(key);
  } catch {
    // Without storage it lives as long as the card.
  }
}

/** A bot waits for the owner: a yes or no before it does something, or a question with options. */
export function AskCard({
  threadId,
  ask,
  name,
  act,
}: {
  threadId: number;
  ask: BotAsk;
  name: string;
  /** Runs the sending, tells when it fails and reads again when not. */
  act: (send: () => Promise<unknown>) => Promise<void>;
}) {
  const heading = useId();
  const key = begunKey(threadId, ask);
  const [sending, setSending] = useState(false);
  const [{ picked, typed }, setBegun] = useState(() => begun(key));
  const change = (next: Begun) => {
    setBegun(next);
    keepBegun(key, next);
  };
  const answerTo = (id: string) => typed[id]?.trim() || (picked[id] ?? []).join(', ');
  const ready = ask.questions.every((q) => answerTo(q.id));

  async function answer(allow: boolean, answers?: Record<string, string>) {
    setSending(true);
    await act(async () => {
      await teamApi.answerAsk(threadId, ask.id, allow, answers);
      keepBegun(key, null);
    });
    setSending(false);
  }
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    void answer(true, Object.fromEntries(ask.questions.map((q) => [q.id, answerTo(q.id)])));
  };

  if (ask.kind === 'approval')
    return (
      <section className="team-ask" aria-labelledby={heading}>
        <h3 id={heading}>
          <ShieldIcon size={16} className="team-ask-icon" />
          <span>
            {name} {WANTS[ask.title] ?? `wants to use ${ask.title}`}
          </span>
        </h3>
        {ask.files && (
          <ul className="team-ask-files">
            {ask.files.map((f) => (
              <Wanted key={f.path} file={f} />
            ))}
          </ul>
        )}
        {ask.detail && (
          <pre className="team-ask-detail" tabIndex={0}>
            {ask.detail}
          </pre>
        )}
        <div className="team-ask-actions">
          <button
            type="button"
            className="btn btn-primary"
            disabled={sending}
            onClick={() => void answer(true)}
          >
            Allow
          </button>
          <button
            type="button"
            className="btn"
            disabled={sending}
            onClick={() => void answer(false)}
          >
            Don’t allow
          </button>
        </div>
      </section>
    );

  return (
    <form className="team-ask" aria-labelledby={heading} onSubmit={submit}>
      <h3 id={heading}>
        <MessageIcon size={16} className="team-ask-icon" />
        <span>{name} asks you</span>
      </h3>
      {ask.questions.map((q) => (
        <fieldset key={q.id}>
          <legend>{q.question}</legend>
          {q.options.map((o) => (
            <label key={o.label} className="team-ask-option">
              <input
                type={q.several ? 'checkbox' : 'radio'}
                name={`${heading}-${q.id}`}
                checked={(picked[q.id] ?? []).includes(o.label)}
                onChange={(e) => {
                  const others = q.several ? (picked[q.id] ?? []) : [];
                  change({
                    picked: {
                      ...picked,
                      [q.id]: e.target.checked
                        ? [...others, o.label]
                        : others.filter((label) => label !== o.label),
                    },
                    typed: { ...typed, [q.id]: '' },
                  });
                }}
              />
              <span>
                {o.label}
                {o.description && <small>{o.description}</small>}
              </span>
            </label>
          ))}
          <input
            className="input"
            aria-label={`Your own answer to: ${q.question}`}
            placeholder={q.options.length ? 'Or write your own answer' : 'Your answer'}
            maxLength={4000}
            value={typed[q.id] ?? ''}
            onChange={(e) => change({ picked, typed: { ...typed, [q.id]: e.target.value } })}
          />
        </fieldset>
      ))}
      <div className="team-ask-actions">
        <button type="submit" className="btn btn-primary" disabled={!ready || sending}>
          Answer
        </button>
        <button type="button" className="btn" disabled={sending} onClick={() => void answer(false)}>
          Skip
        </button>
      </div>
    </form>
  );
}
