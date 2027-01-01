import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

/** The installed ProjectBot package in both the source tree and the compiled server. */
export function appVersion(): string {
  let dir = import.meta.dirname;
  for (let i = 0; i < 4; i++) {
    const file = path.join(dir, 'package.json');
    if (existsSync(file)) {
      try {
        const pkg = JSON.parse(readFileSync(file, 'utf8')) as { name?: string; version?: string };
        if (pkg.name === 'projectbot' && pkg.version) return pkg.version;
      } catch {
        // The next folder up.
      }
    }
    dir = path.dirname(dir);
  }
  return '0';
}
