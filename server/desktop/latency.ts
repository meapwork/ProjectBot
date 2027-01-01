import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { ScreenStage, ScreenTimes, ScreenTimesReport } from '../../shared/screenUse.js';
import { SCREEN_STAGES } from '../../shared/screenUse.js';

/** Where the time goes between the owner's last word and what happens on the screen (docs/DESKTOP.md, Speed). Kept on
 *  this computer, in development only, and never with a word of what was said. */
const KEPT = 500;

function measurement(t: ScreenTimes, stage: ScreenStage): number | undefined {
  if (stage !== 'after' && stage !== 'withAction') return t[stage];
  // Local actions end at the helper reply. A bot can keep working after its first action.
  if (t.kind !== 'bot' && t.kind !== 'fast') return;
  if (t.act != null && t.done != null && t.done >= t.act)
    return stage === 'after' ? t.done - t.act : t.done;
}

export class ScreenLatency {
  private readonly file: string;
  private all: ScreenTimes[] | null = null;

  constructor(dataDir: string) {
    this.file = path.join(dataDir, 'screen-use-times.jsonl');
  }

  private read(): ScreenTimes[] {
    if (this.all) return this.all;
    const lines = existsSync(this.file) ? readFileSync(this.file, 'utf8').split('\n') : [];
    this.all = lines.flatMap((line) => {
      try {
        return line ? [JSON.parse(line) as ScreenTimes] : [];
      } catch {
        // Cut off when the app ended.
        return [];
      }
    });
    return this.all;
  }

  add(times: ScreenTimes): void {
    const all = this.read();
    all.push(times);
    try {
      if (all.length <= KEPT * 2) return appendFileSync(this.file, `${JSON.stringify(times)}\n`);
      all.splice(0, all.length - KEPT);
      writeFileSync(this.file, all.map((t) => `${JSON.stringify(t)}\n`).join(''));
    } catch (e) {
      console.error('[screen use] times:', (e as Error).message);
    }
  }

  report(last = 100): ScreenTimesReport {
    const recent = this.read().slice(-last);
    return {
      newest: recent.slice(-20).reverse(),
      kinds: (['microphone', 'plain', 'fast', 'bot'] as const).map((kind) => {
        const of = recent.filter((t) => t.kind === kind);
        const stages = SCREEN_STAGES.flatMap((stage) => {
          const known = of.flatMap((t) => measurement(t, stage) ?? []).sort((a, b) => a - b);
          return known.length
            ? [{ stage, count: known.length, median: at(known, 0.5), slow: at(known, 0.9) }]
            : [];
        });
        return { kind, count: of.length, stages };
      }),
    };
  }
}

/** The value that this part of them does not go over. */
const at = (sorted: number[], part: number): number =>
  sorted[Math.max(0, Math.ceil(sorted.length * part) - 1)]!;
