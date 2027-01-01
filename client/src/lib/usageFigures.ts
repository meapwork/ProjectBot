import type { Tokens, UsageReport, UsedEntry } from '../../../shared/usage';

const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
export const short = (n: number): string => compact.format(n);

/** What counts for size: read for the first time and written. From the cache costs far less. */
export const fresh = (t: Tokens): number => t.input + t.output;

export type By = 'who' | 'project' | 'model';

export interface Group extends Tokens {
  key: string;
  name: string;
  /** What tells it from another one of the same name. */
  about: string;
  providers: string[];
  turns: number;
  unknown: number;
}

function keyOf(e: UsedEntry, by: By): [key: string, name: string, about: string] {
  if (by === 'project')
    return [`${e.projectId ?? e.project}`, e.project || 'A deleted project', ''];
  if (by === 'model') {
    const model = e.model === 'default' ? null : e.model;
    return [`${e.providerId} ${model}`, model ?? 'Model not recorded', ''];
  }
  return [
    `${e.kind} ${e.agentId ?? e.who} ${e.projectId ?? e.project}`,
    e.who,
    [e.kind === 'subagent' && 'Subagent', e.project].filter(Boolean).join(', '),
  ];
}

/** The biggest first. */
export function groups(entries: UsedEntry[], by: By): Group[] {
  const found = new Map<string, Group>();
  for (const e of entries) {
    const [key, name, about] = keyOf(e, by);
    let g = found.get(key);
    if (!g)
      found.set(
        key,
        (g = {
          key,
          name,
          about,
          providers: [],
          turns: 0,
          unknown: 0,
          input: 0,
          cached: 0,
          output: 0,
        }),
      );
    if (!g.providers.includes(e.providerId)) g.providers.push(e.providerId);
    for (const f of ['turns', 'unknown', 'input', 'cached', 'output'] as const) g[f] += e[f];
  }
  return [...found.values()].sort((a, b) => fresh(b) - fresh(a) || b.turns - a.turns);
}

/** Every day of the period, also those without work. */
export function daysOf({ from, to }: Pick<UsageReport, 'from' | 'to'>): string[] {
  const days: string[] = [];
  for (let d = new Date(`${from}T12:00:00Z`); ; d = new Date(d.getTime() + 86_400_000)) {
    const day = d.toISOString().slice(0, 10);
    days.push(day);
    if (day >= to) return days;
  }
}
