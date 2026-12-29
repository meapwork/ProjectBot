#!/usr/bin/env node
// Has an app we learn from changed since we last looked at it? The list is `owner-pages.data/practices.json`,
// and what to do with the answer is in `docs/LEARNING.md`. This only reads: it downloads and runs nothing of theirs.
//
//   npm run learn                    ask every source what is new
//   npm run learn -- <id>            only that one, with every new change that matters to us
//   npm run learn -- --seen <id>     after looking: remember the version it has now, and today's date
import { execFile } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { localDay } from './owner-pages.mjs';

const exec = promisify(execFile);
const FILE = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'owner-pages.data',
  'practices.json',
);
const run = async (file, args) =>
  (await exec(file, args, { timeout: 30_000, maxBuffer: 32 * 1024 * 1024, windowsHide: true }))
    .stdout;

/** What is new at a source: its version now, and the changes that touch what we watch there. */
export async function lookAt(source, ask = run) {
  // A website is read in a browser by whoever does the round: the script cannot tell what is new there.
  if (source.kind === 'website')
    return { now: source.seen.version, changed: false, byHand: true, commits: [], files: [] };
  if (source.kind === 'windows-app') {
    // The name is checked by the validation of the data and passed as an argument of its own.
    const now = (
      await ask('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `(Get-AppxPackage -Name '${source.where}').Version`,
      ])
    ).trim();
    if (!now) throw new Error('it is not installed on this computer');
    return { now, changed: now !== source.seen.version, commits: [], files: [] };
  }
  const now = (
    await ask('gh', ['api', `repos/${source.where}/commits/HEAD`, '--jq', '.sha'])
  ).trim();
  if (now === source.seen.version) return { now, changed: false, commits: [], files: [] };
  const diff = JSON.parse(
    await ask('gh', ['api', `repos/${source.where}/compare/${source.seen.version}...${now}`]),
  );
  const watched = (name) =>
    !source.watch?.length || source.watch.some((part) => name.toLowerCase().includes(part));
  return {
    now,
    changed: true,
    total: diff.total_commits,
    commits: diff.commits.map((c) => c.commit.message.split('\n')[0]),
    files: diff.files.map((f) => f.filename).filter(watched),
    // GitHub names at most 300 files.
    partial: diff.files.length >= 300,
  };
}

/** Their words are shown in a terminal, so nothing in them may steer it. */
const plain = (text) => text.replace(/\p{C}/gu, ' ').slice(0, 160);

export async function main(argv = process.argv.slice(2), log = console.log, file = FILE, ask) {
  const data = JSON.parse(readFileSync(file, 'utf8'));
  const seen = argv.includes('--seen');
  const id = argv.find((a) => !a.startsWith('--'));
  const chosen = data.sources.filter((s) => !id || s.id === id);
  if (!chosen.length || (seen && !id)) {
    log(`Say which one: ${data.sources.map((s) => s.id).join(', ')}`);
    return 1;
  }
  const looks = await Promise.all(
    chosen.map((s) =>
      lookAt(s, ask).then(
        (look) => ({ s, look }),
        (e) => ({ s, error: String(e.stderr || e.message).split('\n')[0] }),
      ),
    ),
  );
  let failed = 0;
  for (const { s, look, error } of looks) {
    if (error) {
      failed++;
      log(`? ${s.name}: could not be asked. ${plain(error)}`);
      continue;
    }
    if (seen) {
      s.seen = { version: look.now, date: localDay() };
      writeFileSync(file, JSON.stringify(data, null, 2) + '\n', 'utf8');
      log(`${s.name}: looked at ${look.now.slice(0, 20)} on ${s.seen.date}.`);
      continue;
    }
    if (look.byHand) {
      log(`~ ${s.name}: a website, to be read by hand. Last looked at on ${s.seen.date}.`);
      continue;
    }
    if (!look.changed) {
      log(`= ${s.name}: nothing new since ${s.seen.date}.`);
      continue;
    }
    const what =
      s.kind === 'windows-app'
        ? `version ${s.seen.version} is now ${look.now}`
        : `${look.total} new changes, ${look.files.length}${look.partial ? ' or more' : ''} files that matter to us`;
    log(`! ${s.name}: ${what}, last looked at on ${s.seen.date}.`);
    const most = id ? 60 : 5;
    for (const c of look.commits.slice(-most).reverse()) log(`    ${plain(c)}`);
    for (const f of look.files.slice(0, most)) log(`    ${plain(f)}`);
  }
  return failed ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.exitCode = await main();
