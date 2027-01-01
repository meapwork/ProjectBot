// Antigravity ends a turn on a used-up limit as if it were done, with the news as its last words:
// "⚠ Individual quota reached. Please upgrade … Resets in 25h44m54s."
// "⚠ 5-hour third-party usage limit reached. Switch to Gemini models … Resets in 2h15m47s."

const LAST_WORDS =
  /(?:^|\n)[^\S\n]*⚠\s*([^\n]{0,60}\b(?:quota|usage limit) reached\b[^\n]{0,400})\s*$/i;

/** The limit an answer ends on, and what was said before it. Null: the answer only speaks of one, or not at all. */
export function limitSaid(answer: string): { before: string; text: string } | null {
  const hit = LAST_WORDS.exec(answer);
  return hit && { before: answer.slice(0, hit.index).trimEnd(), text: hit[1]!.trim() };
}

const UNIT = { d: 86_400_000, h: 3_600_000, m: 60_000, s: 1000 };

/** "Resets in 25h44m54s" as a time. */
export function resetsIn(text: string, from = Date.now()): string | null {
  const wait = /\bresets in ((?:\d{1,6}[dhms] ?)+)/i.exec(text)?.[1];
  if (!wait) return null;
  let ms = 0;
  for (const [, n, unit] of wait.matchAll(/(\d+)([dhms])/gi))
    ms += Number(n) * UNIT[unit!.toLowerCase() as keyof typeof UNIT];
  return new Date(from + ms).toISOString();
}
