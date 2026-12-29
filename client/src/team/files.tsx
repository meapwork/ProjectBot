import { useRef, useState } from 'react';
import {
  isPicture,
  MAX_FILES,
  MAX_FILES_BYTES,
  type MessageFile,
  type FileUpload,
  fileUrl,
} from '../../../shared/messageFiles';
import { CloseIcon, PaperclipIcon } from '../components/icons';
import { Gallery } from '../components/Gallery';
import { FileTypeIcon, iconFor } from '../components/fileIcons';
import { formatBytes } from '../format';
import { base64, isImageFile, prepareImage } from '../sessionImages';

interface Draft extends FileUpload {
  key: number;
  /** Of one that an earlier message has. */
  bytes?: number;
}
/** What was picked and not sent, by conversation. Too large for the browser's own storage. */
const drafts = new Map<number | string, Draft[]>();
let last = 0;
const bytesOf = (f: Draft) => f.bytes ?? (f.data.length * 3) / 4;

/** Files of a message that was sent, for the box of another conversation. */
export function bringFiles(threadId: number, files: MessageFile[]): void {
  drafts.set(
    threadId,
    files.map((f) => {
      const type = isPicture(f) ? 'image/*' : '';
      return { name: f.name, type, data: '', kept: f.file, bytes: f.bytes, key: ++last };
    }),
  );
}
/** What a model can look at. Of the rest the browser makes a JPEG when it can. */
const shows = (type: string) =>
  ['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(type);

async function prepareFile(file: File): Promise<FileUpload> {
  if (isImageFile(file) && file.type !== 'image/svg+xml')
    try {
      return await prepareImage(file, undefined, true);
    } catch (e) {
      if (shows(file.type)) throw e;
    }
  if (file.size > MAX_FILES_BYTES) throw new Error('it is too large to send');
  const data = await base64(file);
  if (!data) throw new Error('it is empty');
  return { name: file.name || 'file', type: file.type, data };
}
const urlOf = (p: FileUpload) => (p.kept ? fileUrl(p.kept) : `data:${p.type};base64,${p.data}`);

/** Files for the message being written. */
export function useFiles(threadId: number | string) {
  const [files, setFiles] = useState<Draft[]>(() => drafts.get(threadId) ?? []);
  const [reading, setReading] = useState(0);
  const [error, setError] = useState('');
  const change = (next: (now: Draft[]) => Draft[]) => {
    const now = next(drafts.get(threadId) ?? []);
    drafts.set(threadId, now);
    setFiles(now);
  };
  const add = async (picked: File[]) => {
    if (!picked.length) return;
    setError('');
    setReading((n) => n + 1);
    // One at a time: a phone cannot hold several large photos open at once.
    for (const file of picked) {
      if ((drafts.get(threadId) ?? []).length >= MAX_FILES) {
        setError(`A message can have ${MAX_FILES} files.`);
        break;
      }
      try {
        const upload = await prepareFile(file);
        const size = (drafts.get(threadId) ?? []).reduce(
          (sum, d) => sum + bytesOf(d),
          bytesOf({ ...upload, key: 0 }),
        );
        if (size > MAX_FILES_BYTES) throw new Error('it is too large to send');
        change((now) => [...now, { ...upload, key: ++last }]);
      } catch (e) {
        setError(`${file.name || 'The file'}: ${(e as Error).message}`);
      }
    }
    setReading((n) => n - 1);
  };
  return {
    files,
    reading: reading > 0,
    error,
    add,
    remove: (key: number) => change((now) => now.filter((p) => p.key !== key)),
    /** Those that were sent. One added meanwhile stays. */
    clear: (sent: Draft[]) => change((now) => now.filter((p) => !sent.includes(p))),
    uploads: () =>
      files.map(({ name, type, data, kept }) => ({ name, type, data, ...(kept ? { kept } : {}) })),
  };
}

export function FileDrafts({ of }: { of: ReturnType<typeof useFiles> }) {
  if (!of.files.length && !of.reading) return null;
  return (
    <ul className="file-drafts" aria-label="Files to send">
      {of.files.map((p) => (
        <li key={p.key}>
          {(p.kept ? p.type : shows(p.type)) ? (
            <img src={urlOf(p)} alt={p.name} />
          ) : (
            <span className="file-draft">
              <FileTypeIcon spec={iconFor({ name: p.name, kind: 'file' })} size={20} />
              <span>{p.name}</span>
            </span>
          )}
          <button
            type="button"
            aria-label={`Remove ${p.name}`}
            title="Remove"
            onClick={() => of.remove(p.key)}
          >
            <CloseIcon size={14} />
          </button>
        </li>
      ))}
      {of.reading && (
        <li className="is-reading" role="status">
          Adding…
        </li>
      )}
    </ul>
  );
}

export function AddFiles({ onPick }: { onPick: (files: File[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          onPick([...(e.target.files ?? [])]);
          e.target.value = '';
        }}
      />
      <button
        type="button"
        className="team-add"
        aria-label="Add files"
        title="Add files or pictures. You can also paste or drop them."
        onClick={() => input.current?.click()}
      >
        <PaperclipIcon size={18} />
      </button>
    </>
  );
}

/** What went with a message: pictures to look at, other files to save. */
export function SentFiles({ files = [] }: { files?: MessageFile[] | undefined }) {
  const others = files.filter((f) => !isPicture(f));
  return (
    <>
      <Gallery
        pictures={files.filter(isPicture).map(({ file, name, width, height }) => ({
          src: fileUrl(file),
          name,
          width,
          height,
        }))}
      />
      {others.map((f) => (
        <a
          key={f.file}
          className="team-file"
          href={`${fileUrl(f.file)}?name=${encodeURIComponent(f.name)}`}
          download={f.name}
          title={`Save ${f.name}`}
        >
          <FileTypeIcon spec={iconFor({ name: f.name, kind: 'file' })} size={20} />
          <span>{f.name}</span>
          <small className="muted">{formatBytes(f.bytes)}</small>
        </a>
      ))}
    </>
  );
}
