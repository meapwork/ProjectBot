#!/usr/bin/env node
// Owner Pages: the pages the owner reads, built into `References/owner-pages/` (local, git-ignored).
//
//   npm run owner:pages               write index, owner-desk, qa-scorecard, feature-parity and practices
//   npm run owner:pages -- --check    run every check and write nothing
//   npm run owner:pages -- --init     start an empty local owner-desk.json
//
// Data: `owner-pages.data/` (tracked), ROADMAP.md, README.md, `owner-pages.config.json`, and the
// desk itself in `References/owner-pages/owner-desk.json`, which is local because it can name
// private things. Generated HTML is never edited by hand. The pages share one shell with the
// styles inlined, so they open from the file system with no server.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Marked } from 'marked';
import {
  GROUPS,
  PRIORITIES,
  REFERENCES,
  RESULTS,
  STATES,
  STATUSES,
  VERDICTS,
  chip,
  deskCounts,
  esc,
  inline,
  parityPercent,
  qaScore,
  rankedGaps,
  renderDeskBody,
  renderParityBody,
  renderPracticesBody,
  staleSources,
  renderQaBody,
} from './owner-pages-static.mjs';

/** A page stays under this size so it opens quickly on a phone. */
export const PAGE_LIMIT = 200 * 1024;

export const PAGES = [
  ['index.html', 'Hub'],
  ['owner-desk.html', 'Owner desk'],
  ['qa-scorecard.html', 'QA scorecard'],
  ['feature-parity.html', 'Feature parity'],
  ['practices.html', 'Learned from others'],
];

const BROKEN_TEXT = /â€|Ã.|\uFFFD/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DASH = '\u2014';

/** The owner's own calendar day: the UTC day is yesterday for part of a morning east of Greenwich. */
export function localDay(now = new Date()) {
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

// ---- validation -------------------------------------------------------------------------------

const isText = (v) => typeof v === 'string' && v.trim() !== '';
const isTexts = (v) => Array.isArray(v) && v.every(isText);

/** Collects problems for one entry: `need(condition, message)`. */
function checker(problems, at) {
  return (ok, message) => {
    if (!ok) problems.push(`${at}: ${message}`);
  };
}

function eachUnique(problems, name, list, visit) {
  if (!Array.isArray(list)) return void problems.push(`"${name}" must be a list`);
  const seen = new Set();
  list.forEach((entry, i) => {
    const need = checker(problems, `${name}[${i}]${entry?.id ? ` (${entry.id})` : ''}`);
    need(isText(entry?.id), 'needs an "id"');
    need(!seen.has(entry?.id), 'the id is used twice');
    seen.add(entry?.id);
    visit(entry ?? {}, need);
  });
}

export function validateDesk(data) {
  const problems = [];
  eachUnique(problems, 'tasks', data?.tasks, (t, need) => {
    need(/^[A-Z]{1,4}-\d{1,5}$/.test(t.id), 'the id must look like OD-1');
    for (const key of ['title', 'tag', 'why', 'done', 'continues'])
      need(isText(t[key]), `needs "${key}"`);
    need(t.group in GROUPS, `group must be one of ${Object.keys(GROUPS).join(', ')}`);
    need(PRIORITIES.includes(t.priority), `priority must be one of ${PRIORITIES.join(', ')}`);
    need(STATUSES.includes(t.status), `status must be one of ${STATUSES.join(', ')}`);
    need(isTexts(t.steps) && t.steps.length > 0, '"steps" must be a list of text');
    for (const key of ['commands', 'prerequisites'])
      need(t[key] === undefined || isTexts(t[key]), `"${key}" must be a list of text`);
    need(
      t.links === undefined ||
        (Array.isArray(t.links) &&
          t.links.every((l) => isText(l?.label) && /^https?:\/\//.test(l?.url))),
      '"links" need a label and an http(s) url',
    );
    for (const key of ['created', 'updated'])
      need(DATE.test(t[key]), `"${key}" must be YYYY-MM-DD`);
    need(
      t.status !== 'Completed' || isText(t.evidence),
      'a Completed task needs "evidence" (what showed it was done)',
    );
  });
  return problems;
}

export function validateQa(qa, sections) {
  const problems = [];
  eachUnique(problems, 'items', qa?.items, (i, need) => {
    need(isText(i.title), 'needs a "title"');
    need(
      sections.some((s) => s.id === i.section),
      `unknown section "${i.section}"`,
    );
    need(RESULTS.includes(i.result), `result must be one of ${RESULTS.join(', ')}`);
    if (['pass', 'partial', 'fail'].includes(i.result)) {
      need(isTexts(i.evidence) && i.evidence.length > 0, 'a graded result needs "evidence"');
      need(DATE.test(i.audited), 'a graded result needs an "audited" date');
    }
  });
  eachUnique(problems, 'findings', qa?.findings, (f, need) => {
    for (const key of ['title', 'detail']) need(isText(f[key]), `needs "${key}"`);
    need(PRIORITIES.includes(f.severity), 'severity must be High, Medium or Low');
    need(['Open', 'Fixed'].includes(f.status), 'status must be Open or Fixed');
    need(isTexts(f.evidence) && f.evidence.length > 0, 'needs "evidence"');
  });
  return problems;
}

export function validateParity(parity) {
  const problems = [];
  if (!isText(parity?.openbotCommit)) problems.push('"openbotCommit" is missing');
  eachUnique(problems, 'features', parity?.features, (f, need) => {
    for (const key of ['title', 'area']) need(isText(f[key]), `needs "${key}"`);
    need(PRIORITIES.includes(f.impact), 'impact must be High, Medium or Low');
    for (const [key] of [['projectbot'], ...REFERENCES]) {
      const side = f[key];
      need(STATES.includes(side?.state), `${key}.state must be one of ${STATES.join(', ')}`);
      need(isText(side?.note), `${key} needs a "note"`);
      need(
        !['yes', 'partial'].includes(side?.state) ||
          (isTexts(side.evidence) && side.evidence.length > 0),
        `${key} says it has this, so it needs "evidence"`,
      );
    }
    need(isText(f.gap), 'needs "gap" (say "None" when there is none)');
  });
  for (const key of ['resolved', 'wontClose'])
    if (!Array.isArray(parity?.[key])) problems.push(`"${key}" must be a list`);
  for (const r of parity?.resolved ?? [])
    if (!DATE.test(r.date) || !isText(r.title) || !r.evidence?.length)
      problems.push(`resolved "${r.title}": needs a date, a title and evidence`);
  return problems;
}

export function validatePractices(data) {
  const problems = [];
  eachUnique(problems, 'sources', data?.sources, (s, need) => {
    for (const key of ['name', 'licence', 'note']) need(isText(s[key]), `needs "${key}"`);
    need(
      ['github', 'windows-app', 'website'].includes(s.kind),
      'kind must be github, windows-app or website',
    );
    // It becomes a part of an address or of a command. A website is only shown: the script never opens it.
    need(
      (s.kind === 'github'
        ? /^[\w.-]+\/[\w.-]+$/
        : s.kind === 'website'
          ? /^[\w-]+(\.[\w-]+)+(\/[\w./-]*)?$/
          : /^[\w.-]+$/
      ).test(s.where ?? ''),
      '"where" must be owner/name on GitHub, the name of an installed package, or a website without its https://',
    );
    need(['ideas', 'code with its notice'].includes(s.use), 'use must be ideas or code');
    need(
      isText(s.seen?.version) && /^[\w.-]+$/.test(s.seen.version) && DATE.test(s.seen?.date),
      'needs "seen" with a version and a date',
    );
    need(s.watch === undefined || isTexts(s.watch), '"watch" must be a list of text');
    need(
      s.branch === undefined ||
        (s.kind === 'github' &&
          isText(s.branch) &&
          s.branch.split('/').every((part) => /^[\w-]+(?:\.[\w-]+)*$/.test(part))),
      '"branch" must be a GitHub branch name',
    );
    need(
      s.group === undefined || (isText(s.group) && /^[a-z0-9-]+$/.test(s.group)),
      'invalid group',
    );
  });
  const known = new Set((data?.sources ?? []).map((s) => s?.id));
  eachUnique(problems, 'practices', data?.practices, (p, need) => {
    for (const key of ['title', 'area', 'what', 'why']) need(isText(p[key]), `needs "${key}"`);
    need(p.verdict in VERDICTS, `verdict must be one of ${Object.keys(VERDICTS).join(', ')}`);
    need(
      isTexts(p.from) && p.from.length > 0 && p.from.every((id) => known.has(id)),
      '"from" must name sources of this list',
    );
    need(p.verdict !== 'adopted' || (isTexts(p.here) && p.here.length > 0), 'needs "here"');
    need(p.verdict !== 'planned' || isText(p.card), 'needs "card"');
  });
  return problems;
}

/** Local paths cited as evidence must exist, so a claim cannot point at nothing. */
export function missingEvidence(data, rootDir) {
  const paths = [
    ...(data.qa.items ?? []).flatMap((i) => i.evidence ?? []),
    ...(data.qa.findings ?? []).flatMap((f) => f.evidence ?? []),
    ...(data.parity.features ?? []).flatMap((f) =>
      ['projectbot', ...REFERENCES.map(([k]) => k)].flatMap((k) => f[k]?.evidence ?? []),
    ),
    ...(data.parity.resolved ?? []).flatMap((r) => r.evidence ?? []),
    ...(data.practices?.practices ?? []).flatMap((p) => p.here ?? []),
  ];
  return [...new Set(paths)]
    .filter((p) => !/^https?:\/\//.test(p) && !existsSync(join(rootDir, p)))
    .map((p) => `evidence points at a file that is not there: ${p}`);
}

// ---- the roadmap ------------------------------------------------------------------------------

const cells = (line) =>
  line
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((c) => c.trim());

/** Draft only when the roadmap says so about itself, not when it merely mentions a draft. */
export function isDraft(lines) {
  return lines.some(
    (line) =>
      /^#{1,3}\s.*\bdraft\b/i.test(line) ||
      /^[>*_\s-]*(status|state)[*_\s]*[:=-][*_\s]*draft\b/i.test(line) ||
      /^[>*_\s]*draft[*_\s.!]*$/i.test(line),
  );
}

/** The vision and the phase table out of ROADMAP.md. */
export function parseRoadmap(markdown) {
  const lines = markdown.replace(/^\uFEFF/, '').split(/\r?\n/);
  const section = (name) => {
    const start = lines.findIndex((l) => new RegExp(`^##\\s+${name}\\b`, 'i').test(l));
    if (start < 0) return [];
    const end = lines.findIndex((l, i) => i > start && /^##\s/.test(l));
    return lines.slice(start + 1, end < 0 ? undefined : end);
  };
  const table = section('Phases').filter((l) => l.trim().startsWith('|'));
  const header = table.length ? cells(table[0]) : [];
  const found = header.findIndex((h) => /^status\b/i.test(h));
  const statusAt = found >= 0 ? found : header.length - 1;
  const phases = table.slice(2).map((row) => {
    const values = cells(row);
    return {
      name: values[0] ?? '',
      status: values[statusAt] ?? '',
      done: /^(done|completed)\b/i.test(values[statusAt] ?? ''),
      details: header
        .map((h, i) => [h, values[i] ?? ''])
        .filter(([, v], i) => i > 0 && i !== statusAt && v),
    };
  });
  return {
    vision: section('Vision').join(' ').replace(/\s+/g, ' ').trim(),
    draft: isDraft(lines.slice(0, 40)),
    phases,
    done: phases.filter((p) => p.done).length,
  };
}

const phaseTone = (status) =>
  /^(done|completed)/i.test(status)
    ? 'ok'
    : /^in progress/i.test(status)
      ? 'info'
      : /^blocked/i.test(status)
        ? 'danger'
        : 'muted';

function renderRoadmap(roadmap) {
  const steps = roadmap.phases
    .map((p) => {
      const tone = phaseTone(p.status);
      return (
        `<li class="phase p-${tone}"><details><summary><span class="phase-name">${inline(p.name)}</span> ${chip(tone, p.status || 'No status')}</summary>` +
        `<dl>${p.details.map(([h, v]) => `<dt>${esc(h)}</dt><dd>${inline(v)}</dd>`).join('')}</dl></details></li>`
      );
    })
    .join('');
  return `<h2 id="roadmap">Roadmap ${roadmap.draft ? chip('warn', 'Draft') : ''}</h2>
<p>${inline(roadmap.vision)}</p>
<p class="note">${roadmap.done} of ${roadmap.phases.length} phases done.${roadmap.draft ? ' A draft until you confirm it.' : ''}</p>
${steps ? `<ol class="timeline">${steps}</ol>` : '<p class="empty">ROADMAP.md has no phase table.</p>'}`;
}

// ---- the README -------------------------------------------------------------------------------

const slug = (text) =>
  text
    .toLowerCase()
    .replace(/<[^>]+>/g, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s+/g, '-');

/**
 * README.md as HTML inside the hub. Raw HTML in it is dropped, relative links point back to the
 * project, and an image that is not in the repository yet is named instead of shown broken.
 */
export function renderReadme(markdown, { rootDir, up }) {
  const warnings = [];
  const local = (href) => !/^([a-z][a-z0-9+.-]*:|#)/i.test(href);
  const marked = new Marked({
    renderer: {
      html: () => '',
      heading({ tokens, depth }) {
        const text = this.parser.parseInline(tokens);
        const level = Math.min(depth + 2, 6);
        return `<h${level} id="readme-${slug(text)}">${text}</h${level}>`;
      },
      link({ href, tokens }) {
        const text = this.parser.parseInline(tokens);
        if (href.startsWith('#')) return `<a href="#readme-${esc(href.slice(1))}">${text}</a>`;
        if (/^(https?|mailto):/i.test(href)) return `<a href="${esc(href)}">${text}</a>`;
        return local(href) ? `<a href="${esc(`${up}/${href}`)}">${text}</a>` : text;
      },
      image({ href, text }) {
        if (local(href) && existsSync(join(rootDir, href)))
          return `<img src="${esc(`${up}/${href}`)}" alt="${esc(text)}">`;
        if (local(href)) warnings.push(`README image not in the repository yet: ${href}`);
        return `<span class="note">Image not shown: ${esc(text)} (${esc(href)})</span>`;
      },
    },
  });
  return { html: marked.parse(markdown.replace(/^\uFEFF/, '')), warnings };
}

// ---- the shared shell -------------------------------------------------------------------------

/** The app's colours (DESIGN.md section 2): grey wells, inverted selection, one red for marks. */
export const TOKENS = {
  light: {
    bg: '#ffffff',
    well: '#f2f2f2',
    line: '#e5e5e5',
    text: '#0f0f0f',
    'text-2': '#606060',
    red: '#ff0033',
    ok: '#0d6e2d',
    'ok-bg': '#e4f3e8',
    warn: '#8a5300',
    'warn-bg': '#fdf0d5',
    danger: '#c30027',
    'danger-bg': '#fde8ec',
    info: '#065fd4',
    'info-bg': '#e8f1fd',
    muted: '#575757',
    'muted-bg': '#f2f2f2',
  },
  dark: {
    bg: '#0f0f0f',
    well: '#272727',
    line: '#3f3f3f',
    text: '#f1f1f1',
    'text-2': '#aaaaaa',
    red: '#ff0033',
    ok: '#57c878',
    'ok-bg': '#13301d',
    warn: '#f2b84b',
    'warn-bg': '#3a2a0c',
    danger: '#ff6685',
    'danger-bg': '#3d1620',
    info: '#3ea6ff',
    'info-bg': '#12283f',
    muted: '#c4c4c4',
    'muted-bg': '#2c2c2c',
  },
};

const vars = (tokens) =>
  Object.entries(tokens)
    .map(([k, v]) => `--${k}:${v}`)
    .join(';');

const CSS = `
:root{color-scheme:light;${vars(TOKENS.light)};--head:57px}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){color-scheme:dark;${vars(TOKENS.dark)}}}
:root[data-theme=dark]{color-scheme:dark;${vars(TOKENS.dark)}}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;scroll-padding-top:calc(var(--head) + 84px)}
body{margin:0;background:var(--bg);color:var(--text);font:15px/1.55 Roboto,system-ui,-apple-system,'Segoe UI',sans-serif;overflow-wrap:break-word}
a{color:var(--text);text-underline-offset:3px}
:focus-visible{outline:2px solid var(--info);outline-offset:2px}
.js-only{display:none!important}
.js .js-only{display:revert!important}
.js .filters.js-only{display:flex!important}
.js .tick.js-only{display:flex!important}
[hidden]{display:none!important}
.skip{position:absolute;left:8px;top:-80px;z-index:10;padding:10px 16px;border-radius:999px;background:var(--text);color:var(--bg)}
.skip:focus{top:8px}
.topbar{position:sticky;top:0;z-index:5;display:flex;align-items:center;gap:12px;height:var(--head);padding:6px 16px;background:var(--bg);border-bottom:1px solid var(--line)}
.brand{display:inline-flex;align-items:center;gap:8px;min-height:44px;font-weight:700;font-size:17px;text-decoration:none;white-space:nowrap}
.brand::before{content:'';width:12px;height:12px;border-radius:3px;background:var(--red)}
.topbar nav{display:flex;flex:1;gap:4px;min-width:0;overflow-x:auto}
.topbar nav a,.btn{display:inline-flex;align-items:center;justify-content:center;min-height:40px;padding:0 14px;border:0;border-radius:999px;background:var(--well);color:var(--text);font:500 14px/1 inherit;font-family:inherit;text-decoration:none;white-space:nowrap;cursor:pointer}
.topbar nav a[aria-current=page]{background:var(--text);color:var(--bg)}
main{max-width:960px;margin:0 auto;padding:24px 16px 48px}
h1{margin:0 0 4px;font-size:28px;line-height:1.2}
h2{margin:32px 0 10px;font-size:20px;line-height:1.3}
h3{margin:0 0 6px;font-size:16px;line-height:1.4}
.lede,.note,.sub,.empty,footer{color:var(--text-2)}
.note,.sub{font-size:13.5px}
footer{max-width:960px;margin:0 auto;padding:0 16px 40px;font-size:13px}
.tiles{display:flex;flex-wrap:wrap;gap:8px;margin:16px 0}
.tile{flex:1 1 130px;padding:12px 16px;border-radius:12px;background:var(--well);color:var(--text-2);font-size:13px}
.tile b{display:block;color:var(--text);font-size:22px;line-height:1.3}
.card{display:block;margin:10px 0;padding:14px 16px;border:1px solid var(--line);border-radius:12px}
a.card{text-decoration:none}
a.card:hover{background:var(--well)}
.card b{font-size:16px}
.id{color:var(--text-2);font-weight:500}
.chips{display:flex;flex-wrap:wrap;gap:6px;margin:4px 0 8px}
.chip{display:inline-block;padding:1px 10px;border-radius:999px;font-size:12.5px;font-weight:600;white-space:nowrap}
.t-ok{background:var(--ok-bg);color:var(--ok)}
.t-warn{background:var(--warn-bg);color:var(--warn)}
.t-danger{background:var(--danger-bg);color:var(--danger)}
.t-info{background:var(--info-bg);color:var(--info)}
.t-muted{background:var(--muted-bg);color:var(--muted)}
.t-none{color:var(--text-2)}
dl{display:grid;grid-template-columns:minmax(0,11rem) minmax(0,1fr);gap:6px 14px;margin:8px 0;font-size:14px}
dt{color:var(--text-2);font-weight:600}
dd{margin:0;min-width:0}
dd ul,dd ol{margin:0;padding-left:20px}
code{font:13px ui-monospace,Consolas,monospace;padding:1px 5px;border-radius:4px;background:var(--well)}
pre{margin:0;padding:10px 12px;border-radius:8px;background:var(--well);overflow-x:auto}
pre code{padding:0;background:none}
.command{display:flex;gap:8px;align-items:center;margin-bottom:6px}
.command pre{flex:1;min-width:0}
.strip{position:sticky;top:var(--head);z-index:4;margin:16px 0;padding:8px 0;background:var(--bg);border-bottom:1px solid var(--line)}
.strip p{margin:0 0 6px}
progress{width:100%;height:6px;appearance:none;border:0;border-radius:999px;overflow:hidden;background:var(--well);display:block}
progress::-webkit-progress-bar{background:var(--well)}
progress::-webkit-progress-value{background:var(--red)}
progress::-moz-progress-bar{background:var(--red)}
.filters{flex-wrap:wrap;gap:8px;margin:12px 0}
.filters label{display:grid;gap:2px;flex:1 1 150px;font-size:12.5px;color:var(--text-2)}
select,input[type=search]{min-height:40px;width:100%;padding:0 14px;border:1px solid var(--line);border-radius:999px;background:var(--bg);color:var(--text);font:inherit}
.group>summary,.fold>summary{display:flex;align-items:center;gap:10px;min-height:44px;cursor:pointer;list-style:none}
summary::-webkit-details-marker{display:none}
.group>summary::before,.fold>summary::before,.phase summary::before{content:'\\25b8';width:1em;color:var(--text-2)}
details[open]>summary::before{content:'\\25be'}
.group>summary h2,.fold>summary h2{margin:8px 0}
.count{padding:0 10px;border-radius:999px;background:var(--well);color:var(--text-2);font-size:13px;font-weight:600}
.tick{align-items:center;gap:10px;min-height:44px;font-size:14px;cursor:pointer}
.tick input{width:20px;height:20px;accent-color:var(--red)}
.task.ticked h3{text-decoration:line-through;color:var(--text-2)}
.timeline{list-style:none;margin:0;padding:0}
.phase{position:relative;margin:0 0 0 8px;padding:0 0 8px 22px;border-left:2px solid var(--line)}
.phase::before{content:'';position:absolute;left:-7px;top:16px;width:12px;height:12px;border-radius:50%;border:2px solid var(--line);background:var(--bg)}
.p-ok::before{background:var(--ok);border-color:var(--ok)}
.p-info::before{background:var(--info);border-color:var(--info)}
.p-danger::before{background:var(--danger);border-color:var(--danger)}
.phase summary{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;min-height:44px;cursor:pointer;list-style:none}
.phase-name{font-weight:600}
.ladder{display:flex;flex-wrap:wrap;gap:4px;padding:0;list-style:none;font-size:13px}
.ladder li{padding:6px 12px;border-radius:999px;background:var(--well);color:var(--text-2)}
.ladder li.current{background:var(--text);color:var(--bg);font-weight:600}
.scroll{overflow-x:auto;border:1px solid var(--line);border-radius:12px}
table{width:100%;border-collapse:collapse;font-size:13.5px}
th,td{padding:8px 10px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
tbody tr:last-child>*{border-bottom:0}
th small{display:block;font-weight:400;color:var(--text-2)}
.gaps li{margin-bottom:10px}
.warning{margin:16px 0;padding:12px 16px;border-radius:12px;background:var(--warn-bg);color:var(--warn)}
.readme img{max-width:100%;height:auto;border-radius:12px}
@media (max-width:640px){
:root{--head:101px}
.topbar{flex-wrap:wrap;gap:4px 12px}
.brand{flex:1}
.topbar nav{order:3;flex:0 0 100%}
.topbar nav a{flex:1 0 auto;padding:0 8px;font-size:13px}
th,td{padding:6px 5px}
table{font-size:12.5px}
dl{grid-template-columns:minmax(0,1fr);gap:0}
dt{margin-top:8px}
h1{font-size:23px}
}
@media print{.topbar,.filters,.skip{display:none}.strip{position:static}}`;

/** Runs before first paint: the saved theme applies with no flash, and script-only controls show. */
const boot = (key) =>
  `document.documentElement.classList.add('js');try{var t=localStorage.getItem('${key}.theme.v1');if(t==='light'||t==='dark')document.documentElement.dataset.theme=t}catch(e){}`;

/** Theme button, filters, copy buttons, the owner's ticks and "new since last visit". */
const script = (key) => `(function(){
var d=document.documentElement,K=${JSON.stringify(key)};
function load(n,f){try{return JSON.parse(localStorage.getItem(K+n))||f}catch(e){return f}}
function save(n,v){try{localStorage.setItem(K+n,JSON.stringify(v))}catch(e){}}
function all(s){return [].slice.call(document.querySelectorAll(s))}
var b=document.getElementById('theme'),O=['system','light','dark'],now='system';
if(d.dataset.theme)now=d.dataset.theme;
function show(){b.textContent='Theme: '+now}
b.addEventListener('click',function(){now=O[(O.indexOf(now)+1)%3];
try{if(now==='system')localStorage.removeItem(K+'.theme.v1');else localStorage.setItem(K+'.theme.v1',now)}catch(e){}
if(now==='system')d.removeAttribute('data-theme');else d.dataset.theme=now;show()});show();
var controls=all('[data-filter]'),page=location.pathname.split('/').pop()||'index.html';
var saved=load('.filters.v1',{}),mine=saved[page]||{};
function regroup(){all('.group').forEach(function(g){
var items=g.querySelectorAll('[data-item]'),n=g.querySelectorAll('[data-item]:not([hidden])').length;
g.querySelector('.count').textContent=n===items.length?n:n+' of '+items.length;
g.querySelector('.empty').hidden=n!==0;if(g.dataset.group==='new')g.hidden=items.length===0})}
function apply(){var items=all('[data-item]'),shown=0,on={};
controls.forEach(function(c){var v=c.value.trim().toLowerCase();if(v)on[c.dataset.filter]=c.value});
items.forEach(function(el){var ok=Object.keys(on).every(function(k){
var hay=(el.dataset.text||el.textContent||'').toLowerCase();
return k==='text'?hay.indexOf(on[k].trim().toLowerCase())>=0:el.dataset[k]===on[k]});
el.hidden=!ok;if(ok)shown++});
if(Object.keys(on).length)all('.group').forEach(function(g){g.open=true});
var say=document.getElementById('shown');if(say)say.textContent=shown+' of '+items.length+' shown';
regroup();saved[page]=on;save('.filters.v1',saved)}
controls.forEach(function(c){if(mine[c.dataset.filter])c.value=mine[c.dataset.filter];
c.addEventListener(c.tagName==='INPUT'?'input':'change',apply)});
var fresh=document.querySelector('[data-group=new]');
if(fresh){var seen=load('.seen.v1',null),ids=all('.task').map(function(t){return t.id});
if(seen)all('.task').forEach(function(t){var from=t.closest('.group').dataset.group;
if(seen.indexOf(t.id)<0&&from!=='blocking'&&from!=='done')fresh.insertBefore(t,fresh.querySelector('.empty'))});
save('.seen.v1',ids)}
var ticks=load('.ticks.v1',{});
all('[data-tick]').forEach(function(box){var id=box.getAttribute('data-tick'),card=document.getElementById(id);
function mark(){card.classList.toggle('ticked',box.checked)}
box.checked=!!ticks[id];mark();box.addEventListener('change',function(){
if(box.checked)ticks[id]=true;else delete ticks[id];save('.ticks.v1',ticks);mark()})});
all('[data-copy]').forEach(function(btn){btn.addEventListener('click',function(){
var done=function(t){btn.textContent=t;setTimeout(function(){btn.textContent='Copy'},1500)};
if(navigator.clipboard)navigator.clipboard.writeText(btn.getAttribute('data-copy')).then(function(){done('Copied')},function(){done('Select and copy')});
else done('Select and copy')})});
function reveal(){var el=location.hash&&document.getElementById(decodeURIComponent(location.hash.slice(1)));
if(el&&el.closest('[hidden]')){controls.forEach(function(c){c.value=''});apply()}
for(var p=el;p;p=p.parentElement)if(p.tagName==='DETAILS')p.open=true}
addEventListener('hashchange',reveal);if(controls.length)apply();else regroup();reveal();
if(location.hash){var at=document.getElementById(decodeURIComponent(location.hash.slice(1)));if(at&&at.scrollIntoView)at.scrollIntoView()}})();`;

function shell({ config, file, body, stamp }) {
  const nav = PAGES.map(
    ([href, label]) =>
      `<a href="${href}"${href === file ? ' aria-current="page"' : ''}>${label}</a>`,
  ).join('');
  const title = PAGES.find(([href]) => href === file)[1];
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${esc(config.project)}: ${title}</title>
<script>${boot(config.storagePrefix)}</script>
<style>${CSS}</style>
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="topbar"><a class="brand" href="index.html">${esc(config.project)}</a>
<nav aria-label="Owner pages">${nav}</nav>
<button class="btn js-only" id="theme" type="button" title="Switch between system, light and dark">Theme</button></header>
<main id="main">${body}</main>
<footer>Generated ${stamp} by <code>scripts/owner-pages.mjs</code>. Local only: do not publish this folder. Change the data and rebuild; do not edit this file.</footer>
<script>${script(config.storagePrefix)}</script>
</body>
</html>
`;
}

// ---- building ---------------------------------------------------------------------------------

function hubBody({ config, data, roadmap, readme, today }) {
  const desk = deskCounts(data.desk.tasks);
  const qa = qaScore(data.qa.items, config.qaSections, today, config.staleDays);
  const { features } = data.parity;
  const { practices, sources } = data.practices;
  const old = staleSources(sources, today).length;
  const card = (href, title, line) =>
    `<a class="card" href="${href}"><b>${title}</b><br><span class="sub">${esc(line)}</span></a>`;
  const percent = (v) => (v === null ? 'not measured' : `${v}%`);
  return `<h1>${esc(config.project)} owner pages</h1>
<p class="lede">${esc(config.purpose)}</p>
${card(
  'owner-desk.html',
  'Owner desk',
  `${desk.open} open, ${desk.blocking} blocking now, ${desk.done} done.${desk.next ? ` Next: ${desk.next.id}, ${desk.next.title}.` : ''}`,
)}
${card(
  'qa-scorecard.html',
  'QA scorecard',
  `${qa.status}. Completion ${percent(qa.completion)} on ${qa.coverage}% coverage, ${qa.fail} failing, ${qa.stale} stale.`,
)}
${card(
  'feature-parity.html',
  'Feature parity',
  `${percent(parityPercent(features, 'projectmanager'))} of ProjectManager, ${percent(parityPercent(features, 'openbot'))} of OpenBot, ${rankedGaps(features).length} open gaps.`,
)}
${card(
  'practices.html',
  'Learned from others',
  `${practices.filter((p) => p.verdict === 'adopted').length} ideas taken over, ${practices.filter((p) => p.verdict === 'planned').length} planned, from ${sources.length} apps.${old ? ` ${old} not looked at lately.` : ''}`,
)}
${renderRoadmap(roadmap)}
<details class="fold"><summary><h2>README</h2></summary><div class="readme">${readme}</div></details>`;
}

/** Every local link and anchor on the generated pages has to lead somewhere. */
export function brokenLinks(pages, outDir) {
  const ids = Object.fromEntries(
    Object.entries(pages).map(([name, html]) => [
      name,
      new Set([...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1])),
    ]),
  );
  const broken = [];
  for (const [name, html] of Object.entries(pages)) {
    const markup = html.replace(/<script>[\s\S]*?<\/script>|<style>[\s\S]*?<\/style>/g, '');
    for (const [, target] of markup.matchAll(/ (?:href|src)="([^"]*)"/g)) {
      if (/^(https?|mailto):/i.test(target)) continue;
      const [path, anchor] = target.replace(/&amp;/g, '&').split('#');
      const page = path || name;
      const found = page in ids ? !anchor || ids[page].has(anchor) : existsSync(join(outDir, path));
      if (!found) broken.push(`${name}: broken link "${target}"`);
    }
  }
  return broken;
}

function readJson(file, problems) {
  try {
    const text = readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
    if (BROKEN_TEXT.test(text))
      problems.push(`${file}: broken characters (UTF-8 read as Windows-1252); save it as UTF-8`);
    if (text.includes(DASH)) problems.push(`${file}: contains an em dash`);
    return JSON.parse(text);
  } catch (error) {
    problems.push(`${file}: ${error.code === 'ENOENT' ? 'missing' : error.message}`);
    return null;
  }
}

/** All pages in memory, with every problem that should stop them being written. */
export function build(rootDir, today = localDay()) {
  const problems = [];
  const config = readJson(join(rootDir, 'owner-pages.config.json'), problems);
  if (!config) return { problems, warnings: [], pages: {} };
  const outDir = join(rootDir, config.outDir);
  const read = (file) => readJson(join(rootDir, config.dataDir, file), problems);
  const desk = join(outDir, 'owner-desk.json');
  if (!existsSync(desk))
    problems.push(`No ${desk}. Run "npm run owner:pages -- --init" to start an empty desk.`);
  const data = {
    desk: existsSync(desk) ? readJson(desk, problems) : null,
    qa: read('qa-scorecard.json'),
    parity: read('feature-parity.json'),
    practices: read('practices.json'),
  };
  const text = {};
  for (const name of ['ROADMAP.md', 'README.md']) {
    if (existsSync(join(rootDir, name))) text[name] = readFileSync(join(rootDir, name), 'utf8');
    else problems.push(`${name} is missing from the project root`);
  }
  if (problems.length) return { config, outDir, problems, warnings: [], pages: {} };

  problems.push(
    ...validateDesk(data.desk),
    ...validateQa(data.qa, config.qaSections),
    ...validateParity(data.parity),
    ...validatePractices(data.practices),
  );
  if (!problems.length) problems.push(...missingEvidence(data, rootDir));
  if (problems.length) return { config, outDir, problems, warnings: [], pages: {} };

  const up = relative(outDir, resolve(rootDir)).replaceAll('\\', '/') || '.';
  const evidence = (list = []) =>
    list.length
      ? `<ul class="sub">${list
          .map((item) => {
            const web = /^https?:\/\//.test(item);
            // Reference media is local: name it when it is not on this machine.
            if (!web && !existsSync(join(rootDir, item))) return `<li>${esc(item)}</li>`;
            const label = web ? item.replace(/^.*\//, '') : item;
            return `<li><a href="${esc(web ? item : `${up}/${item}`)}">${esc(label)}</a></li>`;
          })
          .join('')}</ul>`
      : '';
  const readme = renderReadme(text['README.md'], { rootDir, up });
  const roadmap = parseRoadmap(text['ROADMAP.md']);
  const bodies = {
    'index.html': hubBody({ config, data, roadmap, readme: readme.html, today }),
    'owner-desk.html': renderDeskBody(data.desk.tasks),
    'qa-scorecard.html': renderQaBody({
      qa: data.qa,
      sections: config.qaSections,
      today,
      staleDays: config.staleDays,
      evidence,
    }),
    'feature-parity.html': renderParityBody({
      parity: data.parity,
      evidence,
      hasMedia: (f) => (f.media ?? []).some((m) => existsSync(join(rootDir, m))),
    }),
    'practices.html': renderPracticesBody({ data: data.practices, today, evidence }),
  };
  const pages = Object.fromEntries(
    Object.entries(bodies).map(([file, body]) => [
      file,
      shell({ config, file, body, stamp: today }),
    ]),
  );
  for (const [name, html] of Object.entries(pages)) {
    if (Buffer.byteLength(html) > PAGE_LIMIT)
      problems.push(`${name} is over ${PAGE_LIMIT / 1024} KB; shorten the text`);
    if (html.includes(DASH)) problems.push(`${name} contains an em dash`);
  }
  problems.push(...brokenLinks(pages, outDir));
  return { config, outDir, problems, warnings: readme.warnings, pages };
}

export function run(
  argv = process.argv.slice(2),
  rootDir = join(dirname(fileURLToPath(import.meta.url)), '..'),
  log = console.log,
) {
  if (argv.includes('--init')) {
    const dir = join(rootDir, 'References', 'owner-pages');
    const file = join(dir, 'owner-desk.json');
    if (existsSync(file)) return (log(`${file} already exists; left as it is.`), 0);
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, '{\n  "tasks": []\n}\n', 'utf8');
    return (log(`Wrote an empty ${file}`), 0);
  }
  const { outDir, problems, warnings, pages } = build(rootDir);
  for (const warning of warnings) log(`Warning: ${warning}`);
  if (problems.length) {
    log(`Owner pages have ${problems.length} problem(s):\n- ${problems.join('\n- ')}`);
    return 1;
  }
  const sizes = Object.entries(pages)
    .map(([name, html]) => `${name} ${Math.round(Buffer.byteLength(html) / 1024)} KB`)
    .join(', ');
  if (argv.includes('--check')) return (log(`Owner pages are valid. ${sizes}.`), 0);
  mkdirSync(outDir, { recursive: true });
  for (const [name, html] of Object.entries(pages)) writeFileSync(join(outDir, name), html, 'utf8');
  log(`Wrote ${outDir}: ${sizes}.`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = run();
}
