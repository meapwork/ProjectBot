import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router';
import type { Library, LibraryItem } from '../../../shared/library';
import { fileUrl } from '../../../shared/messageFiles';
import type { TeamAgent } from '../../../shared/team';
import { api } from '../api';
import { Dropdown } from '../components/Dropdown';
import { FileTypeIcon, iconFor } from '../components/fileIcons';
import { FilterChips } from '../components/FilterChips';
import { FoldersIcon, LinkIcon, MessageIcon } from '../components/icons';
import { Lightbox } from '../components/Lightbox';
import { formatBytes } from '../format';
import { teamApi } from './teamApi';
import { dayOf, dayWords } from './words';

type Kind = 'all' | 'files' | 'links';
/** Drawn at once. The rest comes with a click. */
const PAGE = 100;

const siteOf = (url: string) => new URL(url).host.replace(/^www\./, '');
/** What tells it apart from another of the same name. */
function detailOf(item: LibraryItem): string {
  // An address says it already.
  if (item.kind === 'link') return item.name === item.target ? '' : siteOf(item.target);
  if (item.kind === 'project') return item.target;
  return item.bytes === null ? 'Sent' : formatBytes(item.bytes);
}

/** Every file and web link in the chats of a bot. */
export function LibraryDialog({ agent, onClose }: { agent: TeamAgent; onClose: () => void }) {
  const [library, setLibrary] = useState<Library | null>(null);
  const [error, setError] = useState('');
  const [kind, setKind] = useState<Kind>('all');
  const [order, setOrder] = useState<'newest' | 'oldest'>('newest');
  const [most, setMost] = useState(PAGE);
  const [picture, setPicture] = useState<LibraryItem | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  useEffect(() => {
    let here = true;
    teamApi.library(agent.id).then(
      (l) => here && setLibrary(l),
      (e: Error) => here && setError(e.message),
    );
    return () => {
      here = false;
    };
  }, [agent.id]);

  const items = library?.items ?? [];
  const links = items.filter((i) => i.kind === 'link');
  const files = items.filter((i) => i.kind !== 'link');
  const chosen = kind === 'all' ? items : kind === 'links' ? links : files;
  const sorted = order === 'newest' ? chosen : chosen.toReversed();
  const shown = sorted.slice(0, most);
  const srcOf = (item: LibraryItem) =>
    item.kind === 'sent'
      ? fileUrl(item.target)
      : `${api.projectRawUrl(agent.projectId, item.target)}&v=${item.changed}`;
  const close = () => dialog.current?.close();

  const name = (item: LibraryItem) => {
    if (item.picture)
      return (
        <button type="button" className="library-name" onClick={() => setPicture(item)}>
          {item.name}
        </button>
      );
    if (item.kind === 'project')
      return (
        <Link
          className="library-name"
          to={`/projects/${agent.projectId}?tab=files&file=${encodeURIComponent(item.target)}`}
          onClick={close}
        >
          {item.name}
        </Link>
      );
    if (item.kind === 'sent')
      return (
        <a
          className="library-name"
          href={`${fileUrl(item.target)}?name=${encodeURIComponent(item.name)}`}
          download={item.name}
          title={`Save ${item.name}`}
        >
          {item.name}
        </a>
      );
    return (
      <a
        className="library-name"
        href={item.target}
        target="_blank"
        rel="noreferrer noopener"
        title={item.target}
      >
        {item.name.replace(/^https?:\/\/(?:www\.)?/, '')}
      </a>
    );
  };

  return (
    <dialog
      ref={dialog}
      className="confirm-dialog team-dialog library"
      aria-labelledby={`${id}-heading`}
      onClose={(e) => {
        // The large picture is a dialog of its own in this one.
        if (e.target === dialog.current) onClose();
      }}
    >
      <div className="library-head">
        <h2 id={`${id}-heading`}>
          <FoldersIcon size={16} className="team-head-icon" />
          <span>Files and links with {agent.name}</span>
        </h2>
        {items.length > 0 && (
          <div className="library-tools">
            <FilterChips
              label="What to show"
              chips={[
                { key: 'all', label: 'All', count: items.length },
                { key: 'files', label: 'Files', count: files.length },
                { key: 'links', label: 'Links', count: links.length },
              ]}
              selected={kind}
              onSelect={(k) => {
                setKind(k);
                setMost(PAGE);
              }}
            />
            <Dropdown
              label="Order"
              value={order}
              options={[
                { value: 'newest', label: 'Newest first' },
                { value: 'oldest', label: 'Oldest first' },
              ]}
              onChange={setOrder}
            />
          </div>
        )}
      </div>
      <div className="dialog-body library-body">
        {error && (
          <div className="error-banner" role="alert">
            {error}
          </div>
        )}
        {!library && !error && (
          <p className="muted" role="status">
            Looking through its chats…
          </p>
        )}
        {library && !chosen.length && (
          <div className="team-empty-card">
            <FoldersIcon size={24} />
            <p>
              {items.length
                ? kind === 'links'
                  ? 'No links yet.'
                  : 'No files yet.'
                : `Nothing yet. Files you send, files ${agent.name} names and web links show here.`}
            </p>
          </div>
        )}
        <ul className="library-list">
          {shown.map((item, i) => (
            <li key={`${item.kind} ${item.target}`}>
              {dayOf(item.at) !== dayOf(shown[i - 1]?.at) && (
                <h3 className="memories-title">{dayWords(item.at)}</h3>
              )}
              <div className="library-row">
                <span className="library-icon" aria-hidden="true">
                  {item.picture ? (
                    <img src={srcOf(item)} alt="" loading="lazy" />
                  ) : item.kind === 'link' ? (
                    <LinkIcon size={18} />
                  ) : (
                    <FileTypeIcon spec={iconFor({ name: item.name, kind: 'file' })} size={20} />
                  )}
                </span>
                <span className="library-words">
                  {name(item)}
                  <small className="muted">
                    {[detailOf(item), item.who ?? 'You'].filter(Boolean).join(' · ')}
                  </small>
                </span>
                <Link
                  className="icon-btn"
                  to={`/bots?chat=${item.room === null ? item.thread : `c${item.room}`}&message=${item.message}`}
                  state={{ jump: true }}
                  aria-label={`Show in chat: ${item.name}`}
                  title="Show in chat"
                  onClick={close}
                >
                  <MessageIcon size={16} />
                </Link>
              </div>
            </li>
          ))}
        </ul>
        {sorted.length > most && (
          <button type="button" className="btn btn-sm" onClick={() => setMost(most + PAGE)}>
            Show more
          </button>
        )}
        {library?.more && (
          <p className="muted">
            This is from its latest messages. Older ones are not looked through.
          </p>
        )}
        <Lightbox
          src={picture && srcOf(picture)}
          alt={picture?.name ?? ''}
          caption={picture?.name ?? ''}
          onClose={() => setPicture(null)}
        />
      </div>
      <div className="dialog-footer">
        <span />
        <div className="actions">
          <button type="button" className="btn" onClick={close}>
            Close
          </button>
        </div>
      </div>
    </dialog>
  );
}
