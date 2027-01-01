// The bodies of the Owner Pages as plain HTML, called by `owner-pages.mjs`. Everything the owner
// needs to read is in the markup, so the pages work where scripts do not run. Elements marked
// `js-only` (filters, ticks, copy buttons) stay hidden unless the page's script is running.

// ---- text -------------------------------------------------------------------------------------

export const esc = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** Escaped text with http(s) addresses made into links and `code` spans shown as code. */
export const inline = (value) =>
  esc(value)
    .replace(
      /https?:\/\/[^\s<`]+[^\s<`.,;:)'"]/g,
      (url) => `<a href="${url}" target="_blank" rel="noreferrer noopener">${url}</a>`,
    )
    .replace(/`([^`]+)`/g, '<code>$1</code>');

// ---- vocabulary -------------------------------------------------------------------------------

export const STATUSES = ['Not Started', 'In Progress', 'Blocked', 'Completed', 'Not Applicable'];
export const PRIORITIES = ['High', 'Medium', 'Low'];
/** Desk groups a task can ask for, in page order. */
export const GROUPS = {
  blocking: 'Blocking now',
  unblocks: 'Unblocks work',
  launch: 'Before launch',
  design: 'Design',
  housekeeping: 'Housekeeping',
};
export const RESULTS = ['fail', 'partial', 'not-audited', 'pass', 'na'];
/** What became of an idea from another app. */
export const VERDICTS = {
  adopted: ['ok', 'Taken over'],
  planned: ['info', 'Planned'],
  no: ['muted', 'Decided against'],
};
/** These apps change every week, so a look at one is old after two. */
const SOURCE_DAYS = 14;
export const STATES = ['yes', 'partial', 'building', 'no', 'unchecked'];

const STATUS_CHIP = {
  'Not Started': ['muted', 'Not started'],
  'In Progress': ['info', 'In progress'],
  Blocked: ['danger', 'Blocked'],
  Completed: ['ok', 'Completed'],
  'Not Applicable': ['muted', 'Not applicable'],
};
const RESULT_CHIP = {
  pass: ['ok', 'Pass'],
  partial: ['warn', 'Partial'],
  fail: ['danger', 'Fail'],
  'not-audited': ['muted', 'Not audited'],
  na: ['muted', 'N/A'],
};
const STATE_CHIP = {
  yes: ['ok', 'Has it'],
  partial: ['warn', 'Part of it'],
  building: ['info', 'In progress'],
  no: ['danger', 'Missing'],
  unchecked: ['muted', 'Not checked'],
};
const VERDICT_CHIP = {
  Ahead: 'ok',
  Level: 'ok',
  Behind: 'warn',
  Building: 'info',
  Missing: 'danger',
  'Not compared': 'muted',
};

/** A status is always a word; the colour only repeats it. */
export const chip = (tone, text) => `<span class="chip t-${tone}">${esc(text)}</span>`;
const statusChip = (map, key) => chip(...(map[key] ?? ['muted', key]));

const tile = (value, label) => `<div class="tile"><b>${esc(value)}</b>${esc(label)}</div>`;

const select = (key, label, values) =>
  `<label>${esc(label)}<select data-filter="${key}"><option value="">All</option>${values
    .map(([value, text]) => `<option value="${esc(value)}">${esc(text)}</option>`)
    .join('')}</select></label>`;

const filterBar = (selects, what) =>
  `<div class="filters js-only" role="search" aria-label="Filter ${esc(what)}">${selects}` +
  `<label>Search<input type="search" data-filter="text" autocomplete="off"></label></div>` +
  `<p class="note js-only" aria-live="polite" id="shown"></p>`;

/** Fields the filters read. Search uses the card's own words, so they are not stored on the page again. */
const itemAttrs = (fields) =>
  ` data-item ${Object.entries(fields)
    .map(([k, v]) => `data-${k}="${esc(v)}"`)
    .join(' ')}`;

// ---- the desk ---------------------------------------------------------------------------------

export const isDone = (task) => task.status === 'Completed' || task.status === 'Not Applicable';

const byPriority = (a, b) =>
  PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority) ||
  a.id.localeCompare(b.id, undefined, { numeric: true });

export function deskCounts(tasks) {
  const open = tasks.filter((t) => !isDone(t));
  return {
    total: tasks.length,
    done: tasks.length - open.length,
    open: open.length,
    blocking: open.filter((t) => t.group === 'blocking').length,
    next:
      [...open].sort(
        (a, b) => (b.group === 'blocking') - (a.group === 'blocking') || byPriority(a, b),
      )[0] ?? null,
  };
}

const list = (label, values, render = inline, tag = 'ul') =>
  values?.length
    ? `<dt>${label}</dt><dd><${tag}>${values.map((v) => `<li>${render(v)}</li>`).join('')}</${tag}></dd>`
    : '';
const field = (label, value) => (value ? `<dt>${label}</dt><dd>${inline(value)}</dd>` : '');

function taskCard(task) {
  const open = !isDone(task);
  const commands = (task.commands ?? [])
    .map(
      (c) =>
        `<div class="command"><pre><code>${esc(c)}</code></pre><button type="button" class="btn js-only" data-copy="${esc(c)}">Copy</button></div>`,
    )
    .join('');
  const links = (l) => `<a href="${esc(l.url)}" rel="noreferrer noopener">${esc(l.label)}</a>`;
  return (
    `<article class="card task" id="${esc(task.id)}"${itemAttrs({
      group: isDone(task) ? 'done' : task.group,
      status: task.status,
      priority: task.priority,
    })}>` +
    `<h3><span class="id">${esc(task.id)}</span> ${esc(task.title)}</h3>` +
    `<p class="chips">${statusChip(STATUS_CHIP, task.status)}` +
    (open && task.group === 'blocking' ? chip('warn', 'Blocking now') : '') +
    chip('muted', `${task.priority} priority`) +
    chip('muted', task.tag) +
    `</p><dl>` +
    field('Why it needs you', task.why) +
    list('Steps', task.steps, inline, 'ol') +
    (commands ? `<dt>Commands</dt><dd>${commands}</dd>` : '') +
    list('Before you start', task.prerequisites) +
    list('Links', task.links, links) +
    field('How to tell it is done', task.done) +
    field('The agent continues with', task.continues) +
    field('Evidence', task.evidence) +
    `<dt>Dates</dt><dd>Created ${esc(task.created)}, updated ${esc(task.updated)}</dd></dl>` +
    (open
      ? `<label class="tick js-only"><input type="checkbox" data-tick="${esc(task.id)}"> I have done this (kept in this browser only)</label>`
      : '') +
    `</article>`
  );
}

const group = (key, title, tasks, extra = '') =>
  `<details class="group" data-group="${key}"${key === 'done' ? '' : ' open'}${extra}>` +
  `<summary><h2>${esc(title)}</h2> <span class="count">${tasks.length}</span></summary>` +
  `${tasks.map(taskCard).join('')}<p class="empty"${tasks.length ? ' hidden' : ''}>Nothing here.</p></details>`;

export function renderDeskBody(tasks) {
  const counts = deskCounts(tasks);
  const open = tasks.filter((t) => !isDone(t)).sort(byPriority);
  const [blocking, ...rest] = Object.entries(GROUPS).map(([key, title]) =>
    group(
      key,
      title,
      open.filter((t) => t.group === key),
    ),
  );
  return `<h1>Owner desk</h1>
<p class="lede">Work only you can do: accounts, decisions, approvals and checks on real devices.</p>
<div class="strip"><p><b>${counts.done} of ${counts.total} done</b>, ${counts.open} open, ${counts.blocking} blocking now.</p>
<progress max="${counts.total || 1}" value="${counts.done}">${counts.done} of ${counts.total}</progress></div>
<div class="tiles">${tile(counts.blocking, 'Blocking now')}${tile(counts.open, 'Open')}${tile(counts.done, 'Done for you')}</div>
${filterBar(
  select('group', 'Group', [...Object.entries(GROUPS), ['done', 'Done for you']]) +
    select(
      'priority',
      'Priority',
      PRIORITIES.map((p) => [p, p]),
    ) +
    select(
      'status',
      'Status',
      STATUSES.map((s) => [s, STATUS_CHIP[s][1]]),
    ),
  'tasks',
)}
${blocking}${group('new', 'New since last visit', [], ' hidden')}${rest.join('')}${group(
    'done',
    'Done for you',
    tasks.filter(isDone).sort((a, b) => b.updated.localeCompare(a.updated)),
  )}`;
}

// ---- the QA scorecard -------------------------------------------------------------------------

const POINTS = { pass: 1, partial: 0.5, fail: 0 };
export const LADDER = ['Not audited', 'Partly audited', 'Failing', 'Needs work', 'Good', 'Ready'];

export const daysBetween = (from, to) =>
  Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
export const isStale = (item, today, staleDays) =>
  item.audited ? daysBetween(item.audited, today) > staleDays : false;

/**
 * Completion counts audited items only, weighted by section, and is null when nothing is audited.
 * Coverage says how much of the list that number rests on.
 */
export function qaScore(items, sections, today, staleDays) {
  const applicable = items.filter((i) => i.result !== 'na');
  const audited = applicable.filter((i) => i.result in POINTS);
  let weight = 0;
  let sum = 0;
  const bySection = sections.map((s) => {
    const mine = audited.filter((i) => i.section === s.id);
    const score = mine.length ? mine.reduce((n, i) => n + POINTS[i.result], 0) / mine.length : null;
    if (score !== null) {
      weight += s.weight;
      sum += score * s.weight;
    }
    return { ...s, score };
  });
  const completion = weight ? Math.round((sum / weight) * 100) : null;
  const coverage = applicable.length ? Math.round((audited.length / applicable.length) * 100) : 0;
  const status =
    completion === null
      ? 'Not audited'
      : coverage < 80
        ? 'Partly audited'
        : completion < 50
          ? 'Failing'
          : completion < 80
            ? 'Needs work'
            : completion < 95 || audited.some((i) => i.result === 'fail')
              ? 'Good'
              : 'Ready';
  const count = (r) => items.filter((i) => i.result === r).length;
  return {
    completion,
    coverage,
    status,
    bySection,
    pass: count('pass'),
    fail: count('fail'),
    partial: count('partial'),
    unaudited: count('not-audited'),
    stale: items.filter((i) => isStale(i, today, staleDays)).length,
  };
}

const percent = (value) => (value === null ? 'not measured' : `${value}%`);

export function renderQaBody({ qa, sections, today, staleDays, evidence }) {
  const s = qaScore(qa.items, sections, today, staleDays);
  const title = (id) => sections.find((x) => x.id === id)?.title ?? id;
  const ranked = [...qa.items].sort(
    (a, b) => RESULTS.indexOf(a.result) - RESULTS.indexOf(b.result) || a.id.localeCompare(b.id),
  );
  const ladder = LADDER.map(
    (step) =>
      `<li${step === s.status ? ' class="current" aria-current="step"' : ''}>${esc(step)}${step === s.status ? ' (now)' : ''}</li>`,
  ).join('');
  const heat = sections
    .map((section) => {
      const mine = qa.items.filter((i) => i.section === section.id);
      const cells = RESULTS.map((r) => {
        const n = mine.filter((i) => i.result === r).length;
        const tone = n ? RESULT_CHIP[r][0] : 'none';
        return `<td class="t-${tone}">${n}</td>`;
      }).join('');
      const score = s.bySection.find((x) => x.id === section.id).score;
      return `<tr><th scope="row">${esc(section.title)} <small>weight ${section.weight}</small></th>${cells}<td>${percent(score === null ? null : Math.round(score * 100))}</td></tr>`;
    })
    .join('');
  const rows = ranked
    .map(
      (i, n) =>
        `<article class="card" id="${esc(i.id)}"${itemAttrs({ section: i.section, result: i.result })}><h3><span class="id">${n + 1}.</span> ${esc(i.title)}</h3><p class="chips">${statusChip(RESULT_CHIP, i.result)}` +
        (isStale(i, today, staleDays) ? chip('warn', 'Stale') : '') +
        chip('muted', title(i.section)) +
        `</p>${i.note ? `<p>${inline(i.note)}</p>` : ''}${evidence(i.evidence)}` +
        `<p class="sub">${i.audited ? `Audited ${esc(i.audited)}` : 'No audit date'}</p></article>`,
    )
    .join('');
  const findings = qa.findings.length
    ? qa.findings
        .map(
          (f) =>
            `<article class="card" id="${esc(f.id)}"><h3><span class="id">${esc(f.id)}</span> ${esc(f.title)}</h3>` +
            `<p class="chips">${chip(f.status === 'Fixed' ? 'ok' : 'danger', f.status)}${chip('muted', `${f.severity} severity`)}</p>` +
            `<p>${inline(f.detail)}</p>${evidence(f.evidence)}</article>`,
        )
        .join('')
    : '<p class="empty">No findings recorded.</p>';
  return `<h1>QA scorecard</h1>
<p class="lede">What has been checked, with the evidence. Anything without evidence reads "Not audited".</p>
<div class="tiles">${tile(percent(s.completion), 'Completion of audited items')}${tile(`${s.coverage}%`, 'Coverage (share audited)')}${tile(s.pass, 'Pass')}${tile(s.partial, 'Partial')}${tile(s.fail, 'Fail')}${tile(s.unaudited, 'Not audited')}${tile(s.stale, `Stale (over ${staleDays} days)`)}</div>
<ol class="ladder" aria-label="Status ladder">${ladder}</ol>
<h2>Heatmap</h2>
<div class="scroll" tabindex="0" role="region" aria-label="Results by section"><table><thead><tr><th scope="col">Section</th>${RESULTS.map((r) => `<th scope="col">${RESULT_CHIP[r][1]}</th>`).join('')}<th scope="col">Score</th></tr></thead><tbody>${heat}</tbody></table></div>
<h2>Ranking, worst first</h2>
${filterBar(
  select(
    'section',
    'Section',
    sections.map((x) => [x.id, x.title]),
  ) +
    select(
      'result',
      'Result',
      RESULTS.map((r) => [r, RESULT_CHIP[r][1]]),
    ),
  'results',
)}
${rows}
<h2>Findings</h2>
${findings}`;
}

// ---- feature parity ---------------------------------------------------------------------------

export const REFERENCES = [
  ['projectmanager', 'ProjectManager'],
  ['openbot', 'OpenBot'],
];
const SCORE = { yes: 1, partial: 0.5, building: 0, no: 0 };
const IMPACT = { High: 0, Medium: 1, Low: 2 };

/** ProjectBot against the better of the two references. */
export function verdict(feature) {
  const own = feature.projectbot.state;
  const best = Math.max(0, ...REFERENCES.map(([k]) => SCORE[feature[k].state] ?? 0));
  if (own === 'unchecked') return 'Not compared';
  if (SCORE[own] > best) return 'Ahead';
  if (SCORE[own] >= best) return 'Level';
  if (own === 'building') return 'Building';
  return own === 'no' ? 'Missing' : 'Behind';
}

/** Share of what a reference has that ProjectBot also has, or null when nothing was compared. */
export function parityPercent(features, key) {
  let have = 0;
  let want = 0;
  for (const f of features) {
    const own = SCORE[f.projectbot.state];
    const ref = SCORE[f[key].state];
    if (own === undefined || ref === undefined) continue;
    have += Math.min(own, ref);
    want += ref;
  }
  return want ? Math.round((have / want) * 100) : null;
}

export function rankedGaps(features) {
  const short = (f) =>
    Math.max(...REFERENCES.map(([k]) => SCORE[f[k].state] ?? 0)) - (SCORE[f.projectbot.state] ?? 0);
  return features
    .filter((f) => ['Behind', 'Missing', 'Building'].includes(verdict(f)))
    .sort((a, b) => IMPACT[a.impact] - IMPACT[b.impact] || short(b) - short(a));
}

export function renderParityBody({ parity, evidence, hasMedia }) {
  const { features } = parity;
  const unseen = features.filter((f) => f.openbot.state !== 'no' && !hasMedia(f));
  const products = [['projectbot', 'ProjectBot'], ...REFERENCES];
  const matrix = features
    .map(
      (f) =>
        `<tr><th scope="row"><a href="#${esc(f.id)}">${esc(f.title)}</a></th>${products
          .map(([k]) => `<td>${statusChip(STATE_CHIP, f[k].state)}</td>`)
          .join('')}<td>${chip(VERDICT_CHIP[verdict(f)], verdict(f))}</td></tr>`,
    )
    .join('');
  const verdicts = Object.keys(VERDICT_CHIP);
  const areas = [...new Set(features.map((f) => f.area))];
  const byArea = areas
    .map(
      (area) =>
        `<tr><th scope="row">${esc(area)}</th>${verdicts
          .map((v) => {
            const n = features.filter((f) => f.area === area && verdict(f) === v).length;
            return `<td class="t-${n ? VERDICT_CHIP[v] : 'none'}">${n}</td>`;
          })
          .join('')}</tr>`,
    )
    .join('');
  const gaps = rankedGaps(features)
    .map(
      (f) =>
        `<li><a href="#${esc(f.id)}">${esc(f.title)}</a> ${chip(VERDICT_CHIP[verdict(f)], verdict(f))} ${chip('muted', `${f.impact} impact`)}<br>${inline(f.gap)}</li>`,
    )
    .join('');
  const cards = features
    .map(
      (f) =>
        `<article class="card" id="${esc(f.id)}"${itemAttrs({ area: f.area, verdict: verdict(f) })}><h3>${esc(f.title)}</h3><p class="chips">${chip(VERDICT_CHIP[verdict(f)], verdict(f))}${chip('muted', f.area)}${hasMedia(f) ? '' : chip('warn', 'No reference media checked')}</p><dl>${products
          .map(
            ([k, name]) =>
              `<dt>${name}</dt><dd>${statusChip(STATE_CHIP, f[k].state)} ${inline(f[k].note)}${evidence(f[k].evidence)}</dd>`,
          )
          .join(
            '',
          )}${hasMedia(f) ? `<dt>Reference media</dt><dd>${evidence(f.media)}</dd>` : ''}</dl></article>`,
    )
    .join('');
  const resolved = parity.resolved.length
    ? `<ul>${parity.resolved.map((r) => `<li>${esc(r.date)}: ${inline(r.title)}${evidence(r.evidence)}</li>`).join('')}</ul>`
    : '<p class="empty">Nothing resolved yet.</p>';
  return `<h1>Feature parity</h1>
<p class="lede">ProjectBot against ProjectManager and OpenBot. OpenBot states come from its documents at commit <code>${esc(parity.openbotCommit.slice(0, 7))}</code>; it has not been run here. The ProjectManager figure means the shared code is present in this repository, not that it was tested here.</p>
${
  unseen.length
    ? `<div class="warning" role="note"><b>Warning:</b> no reference media has been checked for ${unseen.length} of ${features.length} features (${esc(unseen.map((f) => f.title).join(', '))}). Treat their OpenBot states as claims from documents.</div>`
    : ''
}
<div class="tiles">${REFERENCES.map(([k, name]) => {
    const value = parityPercent(features, k);
    return tile(percent(value), `Parity with ${name}`);
  }).join(
    '',
  )}${tile(rankedGaps(features).length, 'Open gaps')}${tile(parity.resolved.length, 'Resolved')}</div>
<h2>Ranked gaps</h2>
<ol class="gaps">${gaps}</ol>
<h2>Feature matrix</h2>
<div class="scroll" tabindex="0" role="region" aria-label="Feature matrix"><table><thead><tr><th scope="col">Feature</th>${products.map(([, n]) => `<th scope="col">${n}</th>`).join('')}<th scope="col">Verdict</th></tr></thead><tbody>${matrix}</tbody></table></div>
<h2>Verdicts by area</h2>
<div class="scroll" tabindex="0" role="region" aria-label="Verdicts by area"><table><thead><tr><th scope="col">Area</th>${verdicts.map((v) => `<th scope="col">${v}</th>`).join('')}</tr></thead><tbody>${byArea}</tbody></table></div>
<h2>Features</h2>
${filterBar(
  select(
    'area',
    'Area',
    areas.map((a) => [a, a]),
  ) +
    select(
      'verdict',
      'Verdict',
      verdicts.map((v) => [v, v]),
    ),
  'features',
)}
${cards}
<h2>Resolved gaps</h2>
${resolved}
<h2>Will not close</h2>
<ul>${parity.wontClose.map((w) => `<li><b>${esc(w.title)}.</b> ${inline(w.why)}</li>`).join('')}</ul>`;
}

// ---- learned from others ----------------------------------------------------------------------

export const staleSources = (sources, today) =>
  sources.filter((s) => (Date.parse(today) - Date.parse(s.seen.date)) / 86_400_000 > SOURCE_DAYS);

export function renderPracticesBody({ data, today, evidence }) {
  const { sources, practices } = data;
  const old = new Set(staleSources(sources, today).map((s) => s.id));
  const named = (id) => sources.find((s) => s.id === id)?.name ?? id;
  const count = (v) => practices.filter((p) => p.verdict === v).length;
  const rows = sources
    .map(
      (s) =>
        `<article class="card" id="source-${esc(s.id)}"><h3>${esc(s.name)}</h3><p class="chips">${
          old.has(s.id) ? chip('warn', 'Look again') : chip('ok', 'Looked at lately')
        }${chip('muted', s.use === 'ideas' ? 'Ideas only' : 'Code with its notice')}</p><p>${inline(s.note)}</p><p class="sub">${
          s.kind === 'github'
            ? inline(`https://github.com/${s.where}${s.branch ? `/tree/${s.branch}` : ''}`)
            : 'Installed on this computer'
        }<br>Licence: ${esc(s.licence)}<br>Looked at ${esc(s.seen.date)}, version <code>${esc(s.seen.version.slice(0, 14))}</code></p></article>`,
    )
    .join('');
  const cards = practices
    .map(
      (p) =>
        `<article class="card" id="${esc(p.id)}"${itemAttrs({ area: p.area, verdict: p.verdict })}><h3>${esc(p.title)}</h3><p class="chips">${statusChip(VERDICTS, p.verdict)}${chip('muted', p.area)}</p><p>${inline(p.what)}</p><dl><dt>Why</dt><dd>${inline(p.why)}</dd><dt>Seen in</dt><dd>${p.from.map((id) => esc(named(id))).join(', ')}</dd>${p.card ? `<dt>Comes with</dt><dd>${esc(p.card)}</dd>` : ''}${p.here ? `<dt>Here</dt><dd>${evidence(p.here)}</dd>` : ''}</dl></article>`,
    )
    .join('');
  const areas = [...new Set(practices.map((p) => p.area))];
  return `<h1>Learned from others</h1>
<p class="lede">Ideas from other apps, and what became of each. We take over how something works, not its look or its words. Code only where the licence allows it.</p>
<div class="tiles">${tile(count('adopted'), 'Taken over')}${tile(count('planned'), 'Planned')}${tile(count('no'), 'Decided against')}${tile(old.size, 'Apps to look at again')}</div>
<h2>Ideas</h2>
${filterBar(
  select(
    'verdict',
    'What became of it',
    Object.entries(VERDICTS).map(([k, [, text]]) => [k, text]),
  ) +
    select(
      'area',
      'Area',
      areas.map((a) => [a, a]),
    ),
  'ideas',
)}
${cards}
<h2>Apps we look at</h2>
${rows}`;
}
