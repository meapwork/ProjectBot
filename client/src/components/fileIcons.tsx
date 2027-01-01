import type { ReactNode, SVGProps } from 'react';

// File-type icons for the Files tab tree, in the manner of VS Code's Explorer: a glyph per kind of
// file, found by exact name first (package.json, .gitignore, Dockerfile), then by extension, then a
// plain page. Drawn here as small line icons on the shared 16px grid, so there is no icon package
// and nothing to license. Colour comes from `tone`, mapped to design tokens in project-files.css.

export type FileGlyph =
  | 'folder'
  | 'folder-open'
  | 'folder-special'
  | 'file'
  | 'code'
  | 'json'
  | 'markdown'
  | 'config'
  | 'image'
  | 'lock'
  | 'text'
  | 'shell'
  | 'data'
  | 'style'
  | 'html'
  | 'git'
  | 'archive'
  | 'audio'
  | 'video'
  | 'test';

export type FileTone = 'plain' | 'code' | 'data' | 'doc' | 'media' | 'config' | 'shell' | 'danger';

export interface FileIconSpec {
  glyph: FileGlyph;
  tone: FileTone;
}

const BY_NAME: Record<string, FileIconSpec> = {
  'package.json': { glyph: 'json', tone: 'danger' },
  'package-lock.json': { glyph: 'lock', tone: 'config' },
  'pnpm-lock.yaml': { glyph: 'lock', tone: 'config' },
  'yarn.lock': { glyph: 'lock', tone: 'config' },
  'cargo.lock': { glyph: 'lock', tone: 'config' },
  'uv.lock': { glyph: 'lock', tone: 'config' },
  'go.sum': { glyph: 'lock', tone: 'config' },
  dockerfile: { glyph: 'config', tone: 'code' },
  makefile: { glyph: 'shell', tone: 'shell' },
  license: { glyph: 'text', tone: 'doc' },
  'license.md': { glyph: 'text', tone: 'doc' },
  readme: { glyph: 'markdown', tone: 'doc' },
  'readme.md': { glyph: 'markdown', tone: 'doc' },
  '.gitignore': { glyph: 'git', tone: 'config' },
  '.gitattributes': { glyph: 'git', tone: 'config' },
  '.gitmodules': { glyph: 'git', tone: 'config' },
  '.editorconfig': { glyph: 'config', tone: 'config' },
  '.nvmrc': { glyph: 'config', tone: 'config' },
  '.npmrc': { glyph: 'config', tone: 'config' },
  '.prettierrc': { glyph: 'config', tone: 'config' },
  '.prettierignore': { glyph: 'config', tone: 'config' },
  '.eslintrc': { glyph: 'config', tone: 'config' },
  '.env': { glyph: 'config', tone: 'config' },
};

const BY_EXTENSION: Record<string, FileIconSpec> = {
  ts: { glyph: 'code', tone: 'code' },
  tsx: { glyph: 'code', tone: 'code' },
  js: { glyph: 'code', tone: 'data' },
  jsx: { glyph: 'code', tone: 'data' },
  mjs: { glyph: 'code', tone: 'data' },
  cjs: { glyph: 'code', tone: 'data' },
  py: { glyph: 'code', tone: 'code' },
  rs: { glyph: 'code', tone: 'danger' },
  go: { glyph: 'code', tone: 'code' },
  java: { glyph: 'code', tone: 'danger' },
  kt: { glyph: 'code', tone: 'code' },
  cs: { glyph: 'code', tone: 'code' },
  c: { glyph: 'code', tone: 'code' },
  h: { glyph: 'code', tone: 'code' },
  cpp: { glyph: 'code', tone: 'code' },
  rb: { glyph: 'code', tone: 'danger' },
  php: { glyph: 'code', tone: 'code' },
  swift: { glyph: 'code', tone: 'danger' },
  sql: { glyph: 'data', tone: 'data' },
  json: { glyph: 'json', tone: 'data' },
  jsonc: { glyph: 'json', tone: 'data' },
  jsonl: { glyph: 'json', tone: 'data' },
  yml: { glyph: 'data', tone: 'danger' },
  yaml: { glyph: 'data', tone: 'danger' },
  toml: { glyph: 'data', tone: 'data' },
  csv: { glyph: 'data', tone: 'media' },
  xml: { glyph: 'html', tone: 'data' },
  md: { glyph: 'markdown', tone: 'doc' },
  mdx: { glyph: 'markdown', tone: 'doc' },
  txt: { glyph: 'text', tone: 'doc' },
  log: { glyph: 'text', tone: 'plain' },
  html: { glyph: 'html', tone: 'danger' },
  htm: { glyph: 'html', tone: 'danger' },
  css: { glyph: 'style', tone: 'code' },
  scss: { glyph: 'style', tone: 'danger' },
  less: { glyph: 'style', tone: 'code' },
  sh: { glyph: 'shell', tone: 'shell' },
  bash: { glyph: 'shell', tone: 'shell' },
  zsh: { glyph: 'shell', tone: 'shell' },
  bat: { glyph: 'shell', tone: 'shell' },
  cmd: { glyph: 'shell', tone: 'shell' },
  ps1: { glyph: 'shell', tone: 'shell' },
  png: { glyph: 'image', tone: 'media' },
  jpg: { glyph: 'image', tone: 'media' },
  jpeg: { glyph: 'image', tone: 'media' },
  gif: { glyph: 'image', tone: 'media' },
  webp: { glyph: 'image', tone: 'media' },
  avif: { glyph: 'image', tone: 'media' },
  svg: { glyph: 'image', tone: 'data' },
  ico: { glyph: 'image', tone: 'media' },
  bmp: { glyph: 'image', tone: 'media' },
  jpe: { glyph: 'image', tone: 'media' },
  jfif: { glyph: 'image', tone: 'media' },
  tif: { glyph: 'image', tone: 'media' },
  tiff: { glyph: 'image', tone: 'media' },
  heic: { glyph: 'image', tone: 'media' },
  psd: { glyph: 'image', tone: 'media' },
  mp3: { glyph: 'audio', tone: 'media' },
  wav: { glyph: 'audio', tone: 'media' },
  ogg: { glyph: 'audio', tone: 'media' },
  mp4: { glyph: 'video', tone: 'media' },
  mov: { glyph: 'video', tone: 'media' },
  webm: { glyph: 'video', tone: 'media' },
  zip: { glyph: 'archive', tone: 'data' },
  gz: { glyph: 'archive', tone: 'data' },
  tar: { glyph: 'archive', tone: 'data' },
  '7z': { glyph: 'archive', tone: 'data' },
  lock: { glyph: 'lock', tone: 'config' },
  env: { glyph: 'config', tone: 'config' },
  ini: { glyph: 'config', tone: 'config' },
  cfg: { glyph: 'config', tone: 'config' },
  conf: { glyph: 'config', tone: 'config' },
};

/** Folders VS Code's icon themes treat specially; the same names are recognisable on sight. */
const SPECIAL_FOLDERS = new Set([
  'node_modules',
  '.git',
  '.github',
  '.claude',
  '.vscode',
  'dist',
  'build',
  'out',
  'target',
  'coverage',
]);

/** The icon for one tree entry. Names are matched case-insensitively. */
export function iconFor(entry: { name: string; kind: 'dir' | 'file' }, open = false): FileIconSpec {
  const name = entry.name.toLowerCase();
  if (entry.kind === 'dir') {
    if (SPECIAL_FOLDERS.has(name)) return { glyph: 'folder-special', tone: 'config' };
    return { glyph: open ? 'folder-open' : 'folder', tone: 'plain' };
  }
  const exact = BY_NAME[name];
  if (exact) return exact;
  if (name.startsWith('.env.')) return { glyph: 'config', tone: 'config' };
  if (/\.(test|spec)\.[a-z0-9]+$/.test(name)) return { glyph: 'test', tone: 'shell' };
  const dot = name.lastIndexOf('.');
  const extension = dot > 0 ? name.slice(dot + 1) : '';
  return BY_EXTENSION[extension] ?? { glyph: 'file', tone: 'plain' };
}

function Svg({ size, children, ...props }: SVGProps<SVGSVGElement> & { size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      {children}
    </svg>
  );
}

const PAGE = (
  <>
    <path d="M4.2 2h4.6l3 3v8.8a1 1 0 0 1-1 1H4.2z" />
    <path d="m8.8 2v3h3" />
  </>
);

const GLYPHS: Record<FileGlyph, ReactNode> = {
  folder: (
    <path d="M1.9 4.9a1 1 0 0 1 1-1.1h2.7l1.4 1.7h6a1 1 0 0 1 1 1v5.7a1 1 0 0 1-1 1H2.9a1 1 0 0 1-1-1z" />
  ),
  'folder-open': (
    <>
      <path d="M1.9 12.2V4.9a1 1 0 0 1 1-1.1h2.7l1.4 1.7h5.4a1 1 0 0 1 1 1V6.2" />
      <path d="m2.1 12.4 1.5-4.9a1 1 0 0 1 1-.8h9a.6.6 0 0 1 .6.8l-1.4 4.9a1 1 0 0 1-1 .7H2.9a.8.8 0 0 1-.8-.7z" />
    </>
  ),
  'folder-special': (
    <>
      <path d="M1.9 4.9a1 1 0 0 1 1-1.1h2.7l1.4 1.7h6a1 1 0 0 1 1 1v5.7a1 1 0 0 1-1 1H2.9a1 1 0 0 1-1-1z" />
      <path d="m6.2 9.1h3.6" />
    </>
  ),
  file: PAGE,
  code: (
    <>
      {PAGE}
      <path d="m7.2 8.4-1.1 1.1 1.1 1.1m1.8-2.2 1.1 1.1-1.1 1.1" />
    </>
  ),
  json: (
    <>
      {PAGE}
      <path d="M7.1 7.8c-.6 0-.8.3-.8.8v.5c0 .4-.2.6-.6.6.4 0 .6.2.6.6v.5c0 .5.2.8.8.8m1.8-3.8c.6 0 .8.3.8.8v.5c0 .4.2.6.6.6-.4 0-.6.2-.6.6v.5c0 .5-.2.8-.8.8" />
    </>
  ),
  markdown: (
    <>
      {PAGE}
      <path d="M6 11.2V8.8l.9 1.1.9-1.1v2.4m3.2-2.4v2.4m-.7-.7.7.8.7-.8" />
    </>
  ),
  config: (
    <>
      {PAGE}
      <circle cx="8" cy="9.7" r="1.2" />
      <path d="m8 7.9v.6m0 2.4v.6m-1.8-1.8h.6m2.4 0h.6" />
    </>
  ),
  image: (
    <>
      {PAGE}
      <path d="m5.8 11.9 1.9-2 .9 1 1.2-1.3 1.4 2.3" />
    </>
  ),
  lock: (
    <>
      {PAGE}
      <rect x="6.1" y="9.4" width="3.8" height="2.6" rx=".7" />
      <path d="m6.9 9.4v-.7a1.1 1.1 0 0 1 2.2 0v.7" />
    </>
  ),
  text: (
    <>
      {PAGE}
      <path d="M6 8.4h4.2M6 10.1h4.2M6 11.8h2.4" />
    </>
  ),
  shell: (
    <>
      {PAGE}
      <path d="m6 8.6 1.5 1.1-1.5 1.1m2.7.3h1.7" />
    </>
  ),
  data: (
    <>
      {PAGE}
      <path d="M6 8.4h4.2M6 10.1h4.2M6 11.8h4.2M8 8.4v3.4" />
    </>
  ),
  style: (
    <>
      {PAGE}
      <path d="m6.8 8.3-.5 3.5m3.5-3.5-.5 3.5M5.7 9.4h4.5m-4.7 1.5h4.6" />
    </>
  ),
  html: (
    <>
      {PAGE}
      <path d="m6.9 8.5-1 1.2 1 1.2m2.2-2.4 1 1.2-1 1.2" />
    </>
  ),
  git: (
    <>
      {PAGE}
      <circle cx="6.7" cy="8.8" r=".65" />
      <circle cx="9.3" cy="11.3" r=".65" />
      <path d="m6.7 9.5v.4c0 .8.7 1.4 1.5 1.4h.4" />
    </>
  ),
  archive: (
    <>
      {PAGE}
      <path d="M8.1 6.4v.9m0 1.9v.9m0 1.9v.8M7.1 7.4h2m-2 1.9h2" />
    </>
  ),
  audio: (
    <>
      {PAGE}
      <path d="M7.7 11.3V8.6l2.3-.5v2.6" />
      <circle cx="6.9" cy="11.4" r=".7" />
      <circle cx="9.3" cy="10.8" r=".7" />
    </>
  ),
  video: (
    <>
      {PAGE}
      <path d="m7.2 8.6 2.4 1.4-2.4 1.4z" />
    </>
  ),
  test: (
    <>
      {PAGE}
      <path d="m6 10.2 1.3 1.3 2.8-2.9" />
    </>
  ),
};

/** One entry's icon, tinted by its tone through CSS (`.fi-<tone>`). */
export function FileTypeIcon({ spec, size = 14 }: { spec: FileIconSpec; size?: number }) {
  return (
    <span className={`fi fi-${spec.tone}`} data-glyph={spec.glyph}>
      <Svg size={size}>{GLYPHS[spec.glyph]}</Svg>
    </span>
  );
}

/** VS Code's chevron: points right when closed and turns down when open (CSS rotates it). */
export function ChevronIcon({ size = 12 }: { size?: number }) {
  return (
    <Svg size={size} strokeWidth={1.8}>
      <path d="m5.8 3.2 4.2 4.8-4.2 4.8" />
    </Svg>
  );
}
