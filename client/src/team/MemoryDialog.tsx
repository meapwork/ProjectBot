import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { LOOK_BACK_EVERY, MEMORY_MAX, type Memory, type Noted } from '../../../shared/memory';
import type { TeamAgent } from '../../../shared/team';
import { CopyButton } from '../components/CopyButton';
import { Dropdown } from '../components/Dropdown';
import { BookmarkIcon, ChevronRightIcon, PlusIcon } from '../components/icons';
import { teamApi } from './teamApi';

const IMPORT_LIMIT = 30;
const IMPORT_PROMPT =
  'List my standing preferences, rules, and key facts from our chats as short plain lines (one per line, no headings, no extra commentary, under 200 characters each).';

/** Turns pasted lines or bullets into clean, unique memory notes capped at the limit. */
export function parseImportLines(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || /^#+\s/.test(trimmed)) continue;
    const cleaned = trimmed
      .replace(/^[-*•]\s+|^\d+[.)]\s+/, '')
      .trim()
      .slice(0, MEMORY_MAX)
      .trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= IMPORT_LIMIT) break;
  }
  return out;
}

/** What a bot keeps in mind in every conversation, for the owner to read and change. */
export function MemoryDialog({ agent, onClose }: { agent: TeamAgent; onClose: () => void }) {
  const [own, setOwn] = useState<Memory[] | null>(null);
  const [all, setAll] = useState<Memory[] | null>(null);
  const [every, setEvery] = useState<number | null>();
  const [text, setText] = useState('');
  const [who, setWho] = useState<'own' | 'all'>('own');
  const [importText, setImportText] = useState('');
  const [importWho, setImportWho] = useState<'own' | 'all'>('own');
  const [importing, setImporting] = useState(false);
  const [importNote, setImportNote] = useState('');
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  const load = useCallback(
    () =>
      Promise.all([
        teamApi.memories(agent.id),
        teamApi.projectMemories(agent.projectId),
        teamApi.lookBack(agent.id),
      ]).then(
        ([mine, everyone, back]) => {
          setEvery(back.every);
          setOwn(mine);
          setAll(everyone);
        },
        (e: Error) => setError(e.message),
      ),
    [agent.id, agent.projectId],
  );
  useEffect(() => void load(), [load]);
  const act = async (run: () => Promise<unknown>, after?: () => void) => {
    setError('');
    try {
      await run();
      after?.();
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const add = (event: FormEvent) => {
    event.preventDefault();
    void act(
      () =>
        who === 'all'
          ? teamApi.addProjectMemory(agent.projectId, text)
          : teamApi.addMemory(agent.id, text),
      () => setText(''),
    );
  };
  const importLines = parseImportLines(importText);
  const runImport = async (event: FormEvent) => {
    event.preventDefault();
    if (!importLines.length || importing) return;
    setImporting(true);
    setImportNote('');
    setError('');
    try {
      for (const line of importLines) {
        if (importWho === 'all') await teamApi.addProjectMemory(agent.projectId, line);
        else await teamApi.addMemory(agent.id, line);
      }
      setImportText('');
      setImportNote(`Added ${importLines.length} ${importLines.length === 1 ? 'note' : 'notes'}.`);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setImporting(false);
    }
  };
  return (
    <dialog
      ref={dialog}
      className="confirm-dialog team-dialog"
      aria-labelledby={`${id}-heading`}
      onClose={onClose}
    >
      <div className="dialog-body">
        <h2 id={`${id}-heading`}>
          <BookmarkIcon size={16} className="team-head-icon" />
          <span>What {agent.name} remembers</span>
        </h2>
        <p className="muted">
          It knows these in every thread. It adds one when you tell it something that lasts.
        </p>
        {error && (
          <div className="error-banner" role="alert">
            {error}
          </div>
        )}
        {own?.length === 0 && all?.length === 0 && <p>Nothing yet.</p>}
        {!!own?.length && (
          <Notes
            title={`Only ${agent.name}`}
            notes={own}
            act={act}
            change={teamApi.changeMemory}
            forget={teamApi.forgetMemory}
            share={teamApi.shareMemory}
          />
        )}
        {!!all?.length && (
          <Notes
            title="All bots in this project"
            notes={all}
            act={act}
            change={teamApi.changeProjectMemory}
            forget={teamApi.forgetProjectMemory}
          />
        )}
        <form className="memory-add" onSubmit={add}>
          <input
            className="input"
            aria-label="Something to remember"
            placeholder={who === 'all' ? 'Prices are always with tax' : 'I prefer short answers'}
            maxLength={MEMORY_MAX}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <Dropdown
            label="Who remembers it"
            value={who}
            options={[
              { value: 'own', label: `Only ${agent.name}` },
              { value: 'all', label: 'All bots' },
            ]}
            onChange={setWho}
          />
          <button type="submit" className="btn btn-sm" disabled={!text.trim()}>
            <PlusIcon size={14} /> Add
          </button>
        </form>
        <details className="memory-import">
          <summary>
            <ChevronRightIcon size={14} className="changes-chevron" />
            <span>Import from another AI</span>
          </summary>
          <div className="memory-import-body">
            <div className="memory-import-step">
              <div className="memory-import-head">
                <strong>1. Copy this prompt into your other AI chat</strong>
                <CopyButton text={IMPORT_PROMPT} what="prompt" />
              </div>
              <pre className="memory-import-prompt">{IMPORT_PROMPT}</pre>
            </div>
            <form className="memory-import-step" onSubmit={(e) => void runImport(e)}>
              <label htmlFor={`${id}-import`}>
                <strong>2. Paste the lines here</strong>
              </label>
              <textarea
                id={`${id}-import`}
                className="textarea"
                rows={4}
                placeholder="One note per line"
                value={importText}
                onChange={(e) => {
                  setImportText(e.target.value);
                  if (importNote) setImportNote('');
                }}
              />
              <div className="memory-import-actions">
                <Dropdown
                  label="Who remembers imported notes"
                  value={importWho}
                  options={[
                    { value: 'own', label: `Only ${agent.name}` },
                    { value: 'all', label: 'All bots' },
                  ]}
                  onChange={setImportWho}
                />
                <button
                  type="submit"
                  className="btn btn-sm btn-primary"
                  disabled={!importLines.length || importing}
                >
                  {importing
                    ? 'Importing…'
                    : importLines.length
                      ? `Import ${importLines.length} ${importLines.length === 1 ? 'note' : 'notes'}`
                      : 'Import notes'}
                </button>
              </div>
              {importNote && (
                <p className="memory-import-status" role="status">
                  {importNote}
                </p>
              )}
            </form>
          </div>
        </details>
        {every !== undefined && (
          <div className="look-back">
            <div>
              <strong>Look for what it missed</strong>
              <p className="muted">
                Reads only what you wrote, not the answers. Each time costs one extra call.
              </p>
            </div>
            <Dropdown
              label="Look for what it missed"
              value={String(every)}
              options={[
                { value: 'null', label: 'Off' },
                ...LOOK_BACK_EVERY.map((n) => ({
                  value: String(n),
                  label: `Every ${n} messages`,
                })),
              ]}
              onChange={(v) =>
                void act(() => teamApi.setLookBack(agent.id, v === 'null' ? null : Number(v)))
              }
            />
          </div>
        )}
      </div>
      <div className="dialog-footer">
        <span />
        <div className="actions">
          <button type="button" className="btn" onClick={() => dialog.current?.close()}>
            Close
          </button>
        </div>
      </div>
    </dialog>
  );
}

function Notes({
  title,
  notes,
  act,
  change,
  forget,
  share,
}: {
  title: string;
  notes: Memory[];
  act: (run: () => Promise<unknown>, after?: () => void) => Promise<void>;
  change: (id: number, text: string) => Promise<unknown>;
  forget: (id: number) => Promise<unknown>;
  share?: (id: number) => Promise<unknown>;
}) {
  const [editing, setEditing] = useState<{ id: number; text: string } | null>(null);
  const id = useId();
  return (
    <section aria-labelledby={id}>
      <h3 id={id} className="memories-title">
        {title}
      </h3>
      <ul className="memories">
        {notes.map((n) => (
          <li key={n.id}>
            {editing?.id === n.id ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void act(
                    () => change(n.id, editing.text),
                    () => setEditing(null),
                  );
                }}
              >
                <input
                  className="input"
                  aria-label="Change the note"
                  autoFocus
                  maxLength={MEMORY_MAX}
                  value={editing.text}
                  onChange={(e) => setEditing({ id: n.id, text: e.target.value })}
                />
                <button type="submit" className="btn btn-sm" disabled={!editing.text.trim()}>
                  Save
                </button>
              </form>
            ) : (
              <>
                <span>{n.text}</span>
                <div className="memory-actions">
                  {share && (
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      aria-label={`Tell all bots: ${n.text}`}
                      onClick={() => void act(() => share(n.id))}
                    >
                      Tell all bots
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    aria-label={`Change: ${n.text}`}
                    onClick={() => setEditing({ id: n.id, text: n.text })}
                  >
                    Change
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    aria-label={`Forget: ${n.text}`}
                    onClick={() => void act(() => forget(n.id))}
                  >
                    Forget
                  </button>
                </div>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Under the answer in which it noted something. */
export function Remembered({
  notes,
  act,
}: {
  notes: Noted[] | undefined;
  act: (action: () => Promise<unknown>) => Promise<void>;
}) {
  return notes?.map((n) => (
    <p key={`${n.shared ? 'all' : 'own'}${n.id}`} className="remembered">
      <BookmarkIcon size={13} className="team-head-icon" />
      <span>
        {n.shared ? 'All bots will remember' : 'Will remember'}: {n.text}
      </span>
      {!n.shared && (
        <button
          type="button"
          className="link-button"
          aria-label={`Tell all bots: ${n.text}`}
          onClick={() => void act(() => teamApi.shareMemory(n.id))}
        >
          Tell all bots
        </button>
      )}
      <button
        type="button"
        className="link-button"
        aria-label={`Forget: ${n.text}`}
        onClick={() =>
          void act(() =>
            n.shared ? teamApi.forgetProjectMemory(n.id) : teamApi.forgetMemory(n.id),
          )
        }
      >
        Forget
      </button>
    </p>
  ));
}
