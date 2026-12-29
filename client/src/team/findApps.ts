import {
  APP_GROUP_LABELS,
  KNOWN_SERVICES,
  LATER,
  type KnownService,
  type LaterService,
} from '../../../shared/toolCatalog';

/** Apps with all of these words, and those people ask for that cannot be connected yet. */
export function findApps(query: string): { now: KnownService[]; later: LaterService[] } {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const has = (text: string) => words.every((w) => text.toLowerCase().includes(w));
  return {
    now: KNOWN_SERVICES.filter((s) => has(`${s.label} ${s.about} ${APP_GROUP_LABELS[s.group]}`)),
    later: LATER.filter((s) => has(`${s.label} ${s.also ?? ''}`)),
  };
}
