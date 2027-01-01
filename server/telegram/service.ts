import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { TelegramConfigInput, TelegramStatus } from '../../shared/telegram.js';
import type { Db } from '../db.js';
import { getSetting, setSetting } from '../store.js';
import { TeamError, type TeamService } from '../team/service.js';
import type { VaultKey } from '../vault/key.js';

// Opt-in outbound HTTPS long-polling bridge to a single paired private Telegram chat (docs/TELEGRAM.md).
// Nothing opens a listening port. Approvals stay in ProjectBot; Telegram only relays messages and replies.

const WAITING_KEY = 'telegram_waiting';
const SETTINGS_KEY = 'telegram_bridge';
const TOKEN_ABOUT = 'telegram|token';
const TOKEN_FORMAT = /^\d+:[A-Za-z0-9_-]{20,}$/;
const PAIR_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PAIR_TTL_MS = 10 * 60_000;
const MAX_WRONG_PAIR = 5;
const REPLY_POLL_MS = 1500;
const RETRY_DELAY_MS = 5000;
const MAX_CHUNK = 4000;

interface StoredTelegram {
  enabled: boolean;
  tokenSealed: string | null;
  botUsername: string | null;
  chatId: number | null;
  userId: number | null;
  chatLabel: string | null;
  pairedAt: string | null;
  bots: number[];
  activeBotId: number | null;
  offset: number;
}

const EMPTY: StoredTelegram = {
  enabled: false,
  tokenSealed: null,
  botUsername: null,
  chatId: null,
  userId: null,
  chatLabel: null,
  pairedAt: null,
  bots: [],
  activeBotId: null,
  offset: 0,
};

export interface TelegramUpdate {
  update_id: number;
  message?: {
    message_id: number;
    chat: { id: number; type: string };
    from?: { id: number; first_name?: string; username?: string };
    text?: string;
  };
}

interface PendingReply {
  chatId: number;
  botName: string;
  threadId: number;
  notifiedAsk: boolean;
  /** Of the message: after an old backup was put back, its number may belong to another one. */
  sentAt: string;
  /** The chat was told of the stop when it asked for it. */
  toldStop?: boolean;
}

interface BotOption {
  id: number;
  name: string;
  title: string;
  projectName: string;
  mainThreadId: number;
}

const digest = (value: string) => createHash('sha256').update(value.toUpperCase()).digest();

function newCode(): string {
  const bytes = randomBytes(8);
  return [...bytes].map((b) => PAIR_CHARS[b % PAIR_CHARS.length]!).join('');
}

function splitChunks(text: string, max = MAX_CHUNK): string[] {
  if (text.length <= max) return [text];
  const out: string[] = [];
  let rest = text;
  while (rest.length > max) {
    let at = rest.lastIndexOf('\n', max);
    if (at < max / 2) at = rest.lastIndexOf(' ', max);
    if (at < max / 2) at = max;
    out.push(rest.slice(0, at).trimEnd());
    rest = rest.slice(at).trimStart();
  }
  if (rest) out.push(rest);
  return out;
}

function redact(message: string, token: string): string {
  return token ? message.replaceAll(token, '[redacted]') : message;
}

export class TelegramBridge {
  private readonly fetchFn: typeof fetch;
  private readonly clock: () => number;
  private readonly pollTimeoutSec: number;
  private pairing: { code: string; expiresAt: number; wrong: number } | null = null;
  private readonly pending: Map<number, PendingReply>;
  private error: string | null = null;
  private loopAbort: AbortController | null = null;
  private replyTimer: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(
    private readonly db: Db,
    private readonly team: TeamService,
    private readonly key: Pick<VaultKey, 'seal' | 'open'>,
    options: { fetchFn?: typeof fetch; clock?: () => number; pollTimeoutSec?: number } = {},
  ) {
    this.pending = new Map(getSetting<[number, PendingReply][]>(db, WAITING_KEY) ?? []);
    this.fetchFn = options.fetchFn ?? fetch;
    this.clock = options.clock ?? Date.now;
    this.pollTimeoutSec = options.pollTimeoutSec ?? 25;
  }

  private load(): StoredTelegram {
    const saved = getSetting<Partial<StoredTelegram>>(this.db, SETTINGS_KEY);
    return { ...EMPTY, ...(saved ?? {}) };
  }

  private save(next: StoredTelegram): void {
    setSetting(this.db, SETTINGS_KEY, next);
  }

  /** What the chat still waits for outlives a restart of the app. */
  private keepPending(): void {
    setSetting(this.db, WAITING_KEY, [...this.pending]);
  }

  private activePairing() {
    if (this.pairing && this.clock() > this.pairing.expiresAt) this.pairing = null;
    return this.pairing;
  }

  private allowedBots(saved: StoredTelegram): BotOption[] {
    const allowed = new Set(saved.bots);
    const out: BotOption[] = [];
    for (const p of this.team.teams()) {
      for (const a of p.agents) {
        if (!allowed.has(a.id)) continue;
        const main = a.threads.find((t) => t.main) ?? a.threads[0];
        if (!main) continue;
        out.push({
          id: a.id,
          name: a.name,
          title: a.title,
          projectName: p.projectName,
          mainThreadId: main.id,
        });
      }
    }
    return out;
  }

  private async openToken(saved = this.load()): Promise<string | null> {
    if (!saved.tokenSealed) return null;
    const raw = Buffer.from(saved.tokenSealed, 'base64');
    return this.key.open(raw, TOKEN_ABOUT);
  }

  status(): TelegramStatus {
    const s = this.load();
    const pair = this.activePairing();
    return {
      configured: Boolean(s.tokenSealed),
      enabled: s.enabled,
      botUsername: s.botUsername,
      pairedChat:
        s.chatId !== null && s.chatLabel && s.pairedAt
          ? { label: s.chatLabel, pairedAt: s.pairedAt }
          : null,
      pairing: pair ? { code: pair.code, expiresAt: new Date(pair.expiresAt).toISOString() } : null,
      bots: s.bots,
      activeBotId: s.activeBotId,
      error: this.error,
    };
  }

  async configure(input: TelegramConfigInput): Promise<TelegramStatus> {
    const prev = this.load();
    let next: StoredTelegram = { ...prev };
    let tokenChanged = false;

    if (input.token !== undefined) {
      const token = input.token.trim();
      if (!TOKEN_FORMAT.test(token)) throw new TeamError(400, 'Check the token from @BotFather');
      const username = await this.verifyToken(token);
      const sealed = await this.key.seal(token, TOKEN_ABOUT);
      const prevToken = await this.openToken(prev).catch(() => null);
      tokenChanged = prevToken !== token;
      next = {
        ...next,
        tokenSealed: Buffer.from(sealed).toString('base64'),
        botUsername: username,
        ...(tokenChanged
          ? { chatId: null, userId: null, chatLabel: null, pairedAt: null, offset: 0 }
          : {}),
      };
      this.error = null;
    }

    if (input.bots !== undefined) {
      const ids = [...new Set(input.bots.filter((id) => Number.isInteger(id) && id > 0))];
      for (const id of ids) {
        if (!this.team.store.agent(id)) throw new TeamError(404, 'Bot not found');
      }
      next.bots = ids;
      if (next.activeBotId === null || !ids.includes(next.activeBotId))
        next.activeBotId = ids[0] ?? null;
    }

    if (input.enabled !== undefined) {
      if (input.enabled && !next.tokenSealed)
        throw new TeamError(400, 'Save a Telegram bot token first');
      next.enabled = input.enabled;
    }

    this.save(next);
    if (tokenChanged) {
      this.pending.clear();
      this.keepPending();
      this.pairing = { code: newCode(), expiresAt: this.clock() + PAIR_TTL_MS, wrong: 0 };
    }
    this.stop();
    if (next.enabled && next.tokenSealed) this.start();
    return this.status();
  }

  startPairing(): TelegramStatus {
    const s = this.load();
    if (!s.tokenSealed) throw new TeamError(409, 'Save a Telegram bot token first');
    this.pairing = { code: newCode(), expiresAt: this.clock() + PAIR_TTL_MS, wrong: 0 };
    if (s.enabled && !this.running) this.start();
    return this.status();
  }

  unpair(): TelegramStatus {
    const s = this.load();
    this.save({ ...s, chatId: null, userId: null, chatLabel: null, pairedAt: null });
    this.pairing = null;
    this.pending.clear();
    this.keepPending();
    return this.status();
  }

  disconnect(): TelegramStatus {
    this.stop();
    this.pairing = null;
    this.pending.clear();
    this.keepPending();
    this.error = null;
    this.save({ ...EMPTY });
    return this.status();
  }

  start(): void {
    const s = this.load();
    if (!s.enabled || !s.tokenSealed || this.running) return;
    this.running = true;
    this.loopAbort = new AbortController();
    void this.pollLoop(this.loopAbort.signal);
    if (this.pending.size) this.watchReplies();
  }

  stop(): void {
    this.running = false;
    this.loopAbort?.abort();
    this.loopAbort = null;
    if (this.replyTimer) {
      clearInterval(this.replyTimer);
      this.replyTimer = null;
    }
  }

  private watchReplies(): void {
    if (this.replyTimer || !this.running) return;
    this.replyTimer = setInterval(() => {
      void this.flushReplies().catch((e: Error) => {
        console.error('[telegram]', e.message);
      });
    }, REPLY_POLL_MS);
    this.replyTimer.unref?.();
  }

  async flushReplies(): Promise<void> {
    if (!this.pending.size) {
      if (this.replyTimer) {
        clearInterval(this.replyTimer);
        this.replyTimer = null;
      }
      return;
    }
    const token = await this.openToken();
    if (!token) return;
    const teams = this.team.teams();
    for (const [messageId, entry] of [...this.pending]) {
      const m = this.team.store.message(messageId);
      if (!m || m.created_at !== entry.sentAt) {
        this.pending.delete(messageId);
        this.keepPending();
        continue;
      }
      // It goes on as a new message.
      const again = m.again_id === null ? undefined : this.team.store.message(m.again_id);
      if (again) {
        this.pending.delete(messageId);
        this.pending.set(again.id, { ...entry, sentAt: again.created_at, toldStop: false });
        this.keepPending();
        continue;
      }
      if (['completed', 'failed', 'cancelled', 'interrupted'].includes(m.status)) {
        this.pending.delete(messageId);
        this.keepPending();
        if (m.status === 'interrupted' && entry.toldStop) continue;
        const body =
          m.status === 'completed'
            ? m.answer?.trim() || '(No text reply)'
            : m.status === 'failed'
              ? `Could not finish: ${m.reason || 'error'}`
              : m.status === 'interrupted' && m.reason
                ? `Stopped: ${m.reason}`
                : 'Stopped.';
        await this.sendText(token, entry.chatId, `${entry.botName}:\n${body}`).catch(
          () => undefined,
        );
        continue;
      }
      if (!entry.notifiedAsk) {
        const thread = teams
          .flatMap((p) => p.agents)
          .flatMap((a) => a.threads)
          .find((t) => t.id === entry.threadId);
        if (thread && (thread.asks.length > 0 || thread.browser?.asked || thread.desktop?.asked)) {
          entry.notifiedAsk = true;
          this.keepPending();
          await this.sendText(
            token,
            entry.chatId,
            `${entry.botName} needs your approval in ProjectBot before continuing.`,
          ).catch(() => undefined);
        }
      }
    }
    if (!this.pending.size && this.replyTimer) {
      clearInterval(this.replyTimer);
      this.replyTimer = null;
    }
  }

  async handleUpdate(update: TelegramUpdate, token: string): Promise<void> {
    const saved = this.load();
    const nextOffset = Math.max(saved.offset, update.update_id + 1);
    if (nextOffset !== saved.offset) this.save({ ...saved, offset: nextOffset });

    const msg = update.message;
    if (!msg || msg.chat.type !== 'private' || typeof msg.text !== 'string') return;
    const text = msg.text.trim();
    if (!text) return;
    const chatId = msg.chat.id;

    if (text === '/pair' || text.startsWith('/pair ')) {
      const pair = this.activePairing();
      if (!pair) {
        if (saved.chatId === chatId)
          await this.sendText(token, chatId, 'This chat is already paired.');
        return;
      }
      const given = text.slice('/pair'.length).trim();
      const ok = given.length > 0 && timingSafeEqual(digest(given), digest(pair.code));
      if (!ok) {
        pair.wrong++;
        if (pair.wrong >= MAX_WRONG_PAIR) this.pairing = null;
        await this.sendText(token, chatId, 'Code did not match.');
        return;
      }
      const first = msg.from?.first_name?.trim() || 'Owner';
      const label = msg.from?.username ? `${first} (@${msg.from.username})` : first;
      this.pairing = null;
      const latest = this.load();
      this.save({
        ...latest,
        chatId,
        userId: msg.from?.id ?? null,
        chatLabel: label,
        pairedAt: new Date(this.clock()).toISOString(),
      });
      await this.sendText(
        token,
        chatId,
        'Paired with ProjectBot. Send /bots to see which bots you can write to.',
      );
      return;
    }

    // Only the exact paired private chat and user may reach bots.
    if (saved.chatId === null || chatId !== saved.chatId) return;
    if (saved.userId !== null && msg.from?.id !== saved.userId) return;

    const allowed = this.allowedBots(saved);
    const active =
      allowed.find((b) => b.id === saved.activeBotId) ??
      (allowed.length === 1 ? allowed[0] : undefined);

    if (text === '/start' || text === '/help') {
      await this.sendText(
        token,
        chatId,
        'Commands:\n/bots — list allowed bots\n/use <name> — choose which bot gets plain messages\n@<name> <message> — send one message to a bot\n/stop — stop the active bot\n\nApprovals stay in ProjectBot.',
      );
      return;
    }
    if (text === '/bots') {
      if (!allowed.length) {
        await this.sendText(
          token,
          chatId,
          'No bots are allowed for Telegram yet. Choose bots in Settings, Access, Telegram.',
        );
        return;
      }
      const lines = allowed.map(
        (b) =>
          `${b.id === active?.id ? '* ' : '- '}${b.name} (${b.projectName})${b.title ? ` — ${b.title}` : ''}`,
      );
      await this.sendText(token, chatId, lines.join('\n'));
      return;
    }
    if (text === '/use' || text.startsWith('/use ')) {
      const name = text.slice('/use'.length).trim().toLowerCase();
      const found = allowed.find((b) => b.name.toLowerCase() === name);
      if (!found) {
        await this.sendText(token, chatId, 'Unknown bot. Send /bots to see the list.');
        return;
      }
      this.save({ ...this.load(), activeBotId: found.id });
      await this.sendText(token, chatId, `Now writing to ${found.name} (${found.projectName}).`);
      return;
    }
    if (text === '/stop') {
      if (!active) {
        await this.sendText(token, chatId, 'No active bot. Send /bots to see the list.');
        return;
      }
      await this.team.stopTurn(active.mainThreadId).catch(() => undefined);
      for (const entry of this.pending.values())
        if (entry.threadId === active.mainThreadId) entry.toldStop = true;
      this.keepPending();
      await this.sendText(token, chatId, `Stopped ${active.name}.`);
      return;
    }

    let target = active;
    let body = text;
    if (text.startsWith('@')) {
      const space = text.indexOf(' ');
      if (space > 1) {
        const wanted = text.slice(1, space).toLowerCase();
        const found = allowed.find((b) => b.name.toLowerCase() === wanted);
        if (found) {
          target = found;
          body = text.slice(space + 1).trim();
          if (!body) return;
        }
      }
    }

    if (!target) {
      await this.sendText(
        token,
        chatId,
        allowed.length
          ? 'Choose a bot first with /use <name>. Send /bots to see the list.'
          : 'No bots are allowed for Telegram yet. Choose bots in Settings, Access, Telegram.',
      );
      return;
    }

    try {
      const sent = this.team.sendAsOwner(target.mainThreadId, body);
      this.pending.set(sent.id, {
        chatId,
        botName: target.name,
        threadId: target.mainThreadId,
        notifiedAsk: false,
        sentAt: sent.createdAt,
      });
      this.keepPending();
      this.watchReplies();
    } catch (e) {
      await this.sendText(
        token,
        chatId,
        `Could not send to ${target.name}: ${(e as Error).message}`,
      );
    }
  }

  private async verifyToken(token: string): Promise<string> {
    try {
      const res = await this.fetchFn(`https://api.telegram.org/bot${token}/getMe`);
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        result?: { username?: string };
      } | null;
      if (!res.ok || !data?.ok || !data.result?.username) {
        throw new TeamError(400, 'Telegram did not accept that token');
      }
      return data.result.username;
    } catch (e) {
      if (e instanceof TeamError) throw e;
      const msg = redact((e as Error).message, token);
      throw new TeamError(400, `Could not check token with Telegram: ${msg}`);
    }
  }

  private async sendText(token: string, chatId: number, text: string): Promise<void> {
    for (const chunk of splitChunks(text)) {
      const res = await this.fetchFn(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text: chunk }),
      });
      if (!res.ok) {
        this.error = `Telegram send failed (${res.status})`;
        console.error('[telegram]', this.error);
        break;
      }
    }
  }

  private async pollLoop(signal: AbortSignal): Promise<void> {
    while (this.running && !signal.aborted) {
      let token: string | null = null;
      try {
        token = await this.openToken();
        if (!token) {
          this.error = 'Saved Telegram token could not be opened';
          break;
        }
        const { offset } = this.load();
        const url = `https://api.telegram.org/bot${token}/getUpdates?timeout=${this.pollTimeoutSec}&offset=${offset}&allowed_updates=%5B%22message%22%5D`;
        const res = await this.fetchFn(url, { signal });
        const data = (await res.json().catch(() => null)) as {
          ok?: boolean;
          result?: TelegramUpdate[];
          description?: string;
        } | null;
        if (!res.ok || !data?.ok) {
          const desc = data?.description ?? `HTTP ${res.status}`;
          this.error = redact(`Telegram polling failed: ${desc}`, token);
          console.error('[telegram]', this.error);
          await sleepAbortable(RETRY_DELAY_MS, signal);
          continue;
        }
        this.error = null;
        for (const update of data.result ?? []) {
          if (signal.aborted) break;
          await this.handleUpdate(update, token);
        }
      } catch (e) {
        if (signal.aborted) break;
        const msg = redact((e as Error).message, token ?? '');
        this.error = `Telegram polling error: ${msg}`;
        console.error('[telegram]', this.error);
        await sleepAbortable(RETRY_DELAY_MS, signal);
      }
    }
  }
}

function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    const done = () => {
      clearTimeout(t);
      resolve();
    };
    if (signal.aborted) return done();
    signal.addEventListener('abort', done, { once: true });
  });
}
