import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SHORTCUTS } from '../shared/screenUse.js';
import {
  BOARD_PRESETS,
  BOARD_PRESET_COLUMNS,
  CARD_STATUSES,
  CARD_STATUS_LABELS,
} from '../shared/types.js';

/**
 * The native app (`native/`) is a second face of this server and has to stay in step with the app
 * in the browser. These read both sides as text: no Rust is built here.
 */
const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

const lists: Record<string, Map<string, string>> = {};
let part = '';
for (const line of read('native/screens.txt').split(/\r?\n/))
  if (line.startsWith('## ')) lists[(part = line.slice(3))] = new Map();
  else if (line && !line.startsWith('#')) {
    const [name, state] = line.split(' ');
    lists[part]!.set(name!, state ?? '');
  }

/** The names in `const TABS = [...] as const` of a page. */
function tabs(file: string): string[] {
  const found = /const TABS = \[([^\]]+)\] as const/.exec(read(file));
  return [...(found?.[1] ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1]!);
}

describe('the native app keeps up with the app in the browser', () => {
  it('has a line for every page', () => {
    const pages = [...read('client/src/App.tsx').matchAll(/<Route path="([^"*]+)"/g)].map(
      (m) => m[1]!,
    );
    expect(pages.length).toBeGreaterThan(5);
    expect([...lists.pages!.keys()].sort()).toEqual([...pages].sort());
  });

  it('has a line for every tab of a project and of Settings', () => {
    expect([...lists['project tabs']!.keys()]).toEqual(tabs('client/src/pages/ProjectPage.tsx'));
    expect([...lists['settings tabs']!.keys()]).toEqual(tabs('client/src/pages/SettingsPage.tsx'));
  });

  it('says of each where it stands', () => {
    for (const list of Object.values(lists))
      for (const [name, state] of list)
        expect(['native', 'part', 'browser'], name).toContain(state);
  });

  it('knows the same columns, labels and boards', () => {
    const api = read('native/src/api.rs');
    const pairs = [...api.matchAll(/\("([a-z_]+)", "([^"]+)"\),/g)].map((m) => [m[1], m[2]]);
    expect(pairs).toEqual(CARD_STATUSES.map((s) => [s, CARD_STATUS_LABELS[s]]));
    for (const preset of BOARD_PRESETS) {
      const columns = BOARD_PRESET_COLUMNS[preset].map((s) => `"${s}"`).join(', ');
      // The full board is what an unknown name falls back to.
      const arm = preset === 'full' ? `_ => &[${columns}]` : `"${preset}" => &[${columns}]`;
      expect(api, preset).toContain(arm);
    }
  });

  it('offers the same Screen Use shortcuts', () => {
    const found = /pub const SHORTCUTS: \[&str; \d+\] = \[([^\]]+)\]/.exec(
      read('native/src/api.rs'),
    );
    const native = [...(found?.[1] ?? '').matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    expect(native).toEqual([...SHORTCUTS]);
  });

  it('takes its colours from the stylesheet and keeps none of its own', () => {
    expect(read('native/build.rs')).toContain('"../client/src/styles.css"');
    // A colour written into the app's own code would drift from the tokens.
    for (const file of ['main.rs', 'look.rs', 'screen_use.rs', 'chat.rs', 'host.rs'])
      expect(read(`native/src/${file}`), file).not.toMatch(/0x[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{6}\b/);
  });
});
