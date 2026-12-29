// Turns ProjectManager's names into ProjectBot's, in place. The names were changed by this script, so
// running it on a copy of upstream before a merge keeps the merge down to real differences
// (docs/UPSTREAM.md). Usage: node scripts/rename-upstream.mjs, from the root of the tree to change.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const SCOPE = ['server', 'client', 'shared', 'scripts', 'launch.bat', 'launch.ps1', 'launch.sh'];
const FILES = ['.env.example', 'package.json', 'package-lock.json', 'owner-pages.config.json'];
/** Files that speak about ProjectManager itself. */
const KEEP = new Set(['scripts/rename-upstream.mjs', 'server/db.ts', 'server/db.identity.test.ts']);
const TEXT = /\.(ts|tsx|mjs|js|css|html|json|yml|bat|ps1|sh|example)$/;

let changed = 0;
for (const file of execFileSync('git', ['ls-files', ...SCOPE, ...FILES], { encoding: 'utf8' })
  .split('\n')
  .filter((f) => TEXT.test(f) && !KEEP.has(f))) {
  const before = readFileSync(file, 'utf8');
  let text = before
    .replace(/(?<!meap158\/)ProjectManager/g, 'ProjectBot')
    .replaceAll('projectmanager', 'projectbot')
    .replaceAll('pm_lan', 'pb_lan')
    .replaceAll('__Host-pm_remote', '__Host-pb_remote')
    // Card keys the app writes. Keys in comments name ProjectManager's cards and stay.
    .replaceAll("CARD_KEY_PREFIX = 'PM'", "CARD_KEY_PREFIX = 'PB'")
    .replaceAll("'PM-' ||", "'PB-' ||")
    .replace(/PM-(\$?\{)/g, 'PB-$1');
  if (!file.endsWith('package-lock.json')) text = text.replace(/\b5180\b/g, '5480');
  if (text === before) continue;
  writeFileSync(file, text);
  changed++;
}
console.log(`Renamed in ${changed} files.`);
