/** The end of `src/app.ts:12`, `src/app.ts:12-20` or `src/app.ts#L12-L20`: a place in a file. */
const PLACE = /(?:#L(\d+)(?:-L?(\d+))?|:(\d+)(?::\d+)?(?:-(\d+))?)$/;

export interface Lines {
  from: number;
  to: number;
}

/** A file as a bot names it: its path, and the lines when it says which. */
export function filePlace(name: string): { path: string; lines: Lines | null } {
  const m = PLACE.exec(name);
  if (!m) return { path: name, lines: null };
  const from = Number(m[1] ?? m[3]);
  return {
    path: name.slice(0, m.index),
    lines: from ? { from, to: Math.max(from, Number(m[2] ?? m[4] ?? from)) } : null,
  };
}

/** As it stands in an address, after the file. */
export const linesHash = (l: Lines | null) =>
  l ? `#L${l.from}${l.to > l.from ? `-L${l.to}` : ''}` : '';
