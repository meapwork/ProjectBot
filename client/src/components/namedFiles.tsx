import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { filePlace, linesHash } from '../../../shared/filePlace';
import { namesIn } from '../../../shared/namedFiles';
import { MAX_NAMED_FILES, type NamedFile } from '../../../shared/types';
import { api } from '../api';
import { Gallery } from './Gallery';

/** The project whose bots are talking. Null: nothing they name becomes a link. */
export const ProjectOfChat = createContext<number | null>(null);
const Found = createContext<{ project: number; files: Map<string, NamedFile> } | null>(null);

const MOST_PICTURES = 6;

// Every answer on the screen asks at the same moment: one request for all of them. What was found stays
// known; what was not is asked again when its answer is next shown, as it may be there by then.
const known = new Map<string, NamedFile>();
const waiting = new Map<number, { names: Set<string>; done: Promise<void> }>();
const keyOf = (project: number, name: string) => `${project} ${name}`;
function find(project: number, names: string[]): Promise<void> {
  let batch = waiting.get(project);
  if (!batch || batch.names.size + names.length > MAX_NAMED_FILES) {
    const asked = new Set<string>();
    batch = {
      names: asked,
      done: new Promise<void>((r) => setTimeout(r, 30)).then(async () => {
        if (waiting.get(project)?.names === asked) waiting.delete(project);
        for (const file of await api.namedFiles(project, [...asked]))
          known.set(keyOf(project, file.name), file);
      }),
    };
    waiting.set(project, batch);
  }
  for (const name of names) batch.names.add(name);
  return batch.done;
}

/** An answer with the files it names as links, and the pictures among them below it. */
export function WithFiles({ text, children }: { text: string; children: ReactNode }) {
  const project = useContext(ProjectOfChat);
  const names = useMemo(() => (project === null ? [] : namesIn(text)), [project, text]);
  const [, looked] = useState(0);
  useEffect(() => {
    if (project === null || !names.length) return;
    let here = true;
    find(project, names).then(
      () => here && looked((n) => n + 1),
      () => undefined,
    );
    return () => {
      here = false;
    };
  }, [project, names]);
  if (project === null) return children;
  const files = new Map(
    names.flatMap((name) => {
      const file = known.get(keyOf(project, name));
      return file ? [[name, file] as const] : [];
    }),
  );
  const pictures = [...new Map([...files.values()].map((f) => [f.path, f])).values()]
    .filter((f) => f.picture)
    .slice(0, MOST_PICTURES);
  return (
    <Found value={{ project, files }}>
      {children}
      {pictures.length > 0 && (
        <div className="answer-pictures">
          <Gallery
            pictures={pictures.map((f) => ({
              src: `${api.projectRawUrl(project, f.path)}&v=${f.changed}`,
              name: f.path,
              ...f.picture!,
            }))}
          />
        </div>
      )}
    </Found>
  );
}

/** A name as a link to the file in Files, or as it is when there is no such file. */
export function NamedFileLink({
  name,
  children,
  otherwise = children,
}: {
  name: string;
  children: ReactNode;
  otherwise?: ReactNode;
}) {
  const found = useContext(Found);
  const file = found?.files.get(name);
  if (!found || !file) return otherwise;
  return (
    <Link
      to={`/projects/${found.project}?tab=files&${file.folder ? 'dir' : 'file'}=${encodeURIComponent(file.path)}${file.folder ? '' : linesHash(filePlace(name).lines)}`}
      title={`Open ${file.path}`}
    >
      {children}
    </Link>
  );
}
