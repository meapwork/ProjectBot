import type { ContextFill, LiveProgress, TeamThread } from '../../../shared/team';
import { isRemoteClient } from '../remote';

/** The bot asks for a sign-in, and here the owner can save one: the vault opens on this computer only. */
export const maySaveSignIn = (page: { wantsSignIn: boolean; url: string }): boolean =>
  page.wantsSignIn && /^https?:/.test(page.url) && !isRemoteClient();

/** Elapsed turn time as the chat's live line writes it: "4s", "1m 12s", "1h 5m". */
export function elapsedWords(ms: number | undefined): string {
  if (!ms || !Number.isFinite(ms) || ms < 1000) return '';
  const total = Math.round(ms / 1000);
  if (total < 60) return `${total}s`;
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  if (mins < 60) return secs ? `${mins}m ${secs}s` : `${mins}m`;
  const hours = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem ? `${hours}h ${rem}m` : `${hours}h`;
}

/** A short public action, never the arguments, answer or thinking text. */
export function stepAction(t: TeamThread) {
  if (t.state !== 'working' || t.compacting || t.desktop?.app) return;
  const latest = t.progress?.recent.at(-1);
  return latest?.status === 'failed' ? 'A tool step failed' : latest?.action;
}

export function stepStats(progress: LiveProgress, now: number) {
  const steps = `${progress.count} ${progress.count === 1 ? 'step' : 'steps'}`;
  const elapsed = progress.startedAt && elapsedWords(now - Date.parse(progress.startedAt));
  return elapsed ? `${steps} · ${elapsed}` : steps;
}

/** What a thread is doing, in words. */
export function stateWords(t: TeamThread): string | null {
  if (t.compacting) return 'Tidying up its memory';
  if (t.state === 'working') {
    if (t.desktop?.app) return `Working in ${t.desktop.app}. Esc twice stops it`;
    const action = stepAction(t);
    if (t.progress && action) return `${action} · ${stepStats(t.progress, Date.now())}`;
    if (t.live) return 'Writing a reply';
    return t.terminal ? 'Working in the terminal' : 'Waiting for a response';
  }
  if (t.browser?.asked && !t.asks.length)
    return t.browser.signIn || t.browser.press
      ? t.browser.asked
      : `Needs you in its browser: ${t.browser.asked}`;
  if (t.desktop?.asked && !t.asks.length) return t.desktop.asked.text;
  if (t.state === 'needs-you')
    return t.asks.length || t.terminal
      ? 'Needs you: it has a question'
      : 'Needs you: may it send its message?';
  if (t.waitingFor.length > 0)
    return `Waiting for ${new Intl.ListFormat('en').format(t.waitingFor)}`;
  return null;
}

export function contextWords(fill: ContextFill | null): { percent: number; detail: string } | null {
  if (!fill) return null;
  const n = new Intl.NumberFormat('en');
  return {
    percent: Math.round((fill.used / fill.window) * 100),
    detail: `${n.format(fill.used)} of ${n.format(fill.window)} tokens, as last reported`,
  };
}

/** The time today, the day before that. */
export function clock(iso: string, now = new Date()): string {
  const at = new Date(iso);
  return at.toDateString() === now.toDateString()
    ? at.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    : at.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** "at 14:00", or "on Dec 27". */
export const whenWords = (iso: string, now = new Date()): string =>
  `${new Date(iso).toDateString() === now.toDateString() ? 'at' : 'on'} ${clock(iso, now)}`;

/** One plain line out of Markdown, for rows that cannot format it. */
export function plainLine(text: string): string {
  return text
    .slice(0, 400)
    .replace(/```[\w-]*|\*\*|`/g, '')
    .replace(/^\s*(?:#{1,6}|[-*+]|>)\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export const dayOf = (iso: string | undefined): string => (iso ? new Date(iso).toDateString() : '');

/** "Today", "Yesterday" or the date, above the first message of a day. */
export function dayWords(iso: string, now = new Date()): string {
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (dayOf(iso) === now.toDateString()) return 'Today';
  if (dayOf(iso) === yesterday.toDateString()) return 'Yesterday';
  return new Date(iso).toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
}
