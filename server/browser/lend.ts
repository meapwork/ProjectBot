// Takes a sign-in from the bots' browser of one ProjectBot to that of another, by hand: the receiving one
// shows a code, the sending one seals the sign-in for exactly that code, and the owner carries both. The two
// never talk to each other. The owner's own Chrome is not read, and bots have no tool for any of this.

import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  type KeyObject,
  randomBytes,
} from 'node:crypto';
import os from 'node:os';
import { z } from 'zod';
import {
  LEND_DAYS,
  type LendableSite,
  type LendRequest,
  type LentSignIn,
  type LentText,
} from '../../shared/lending.js';
import type { Db } from '../db.js';
import { TeamError } from '../team/service.js';
import type { BotBrowsers } from './service.js';
import { sharedHome } from './profiles.js';
import { goesTo, hostOf } from './signIn.js';

const REQUEST = 'pbask1.';
const BUNDLE = 'pblend1.';
const REQUEST_MS = 10 * 60_000;
const DAY = 86_400_000;
const MAX_TRIES = 5;
export const MAX_TEXT = 700_000;

const b64 = z.string().regex(/^[\w-]+$/);
const requestShape = z
  .object({ k: b64.length(43), n: z.string().min(1).max(130), u: z.number().int() })
  .strict();
const sealedShape = z
  .object({ k: b64.length(43), i: b64.length(16), t: b64.length(22), c: b64 })
  .strict();
const line = (max: number) =>
  z
    .string()
    .max(max)
    // eslint-disable-next-line no-control-regex
    .regex(/^[^\u0000-\u001f\u007f]*$/);
const signInShape = z
  .object({
    origin: z.string().max(300),
    from: z.string().min(1).max(130),
    until: z.number().int(),
    cookies: z
      .array(
        z
          .object({
            name: line(4096),
            value: line(8192),
            domain: z.string().regex(/^\.?[a-z0-9._-]{1,253}$/i),
            path: line(1024).startsWith('/'),
            secure: z.boolean(),
            httpOnly: z.boolean(),
            expires: z.number(),
            sameSite: z.enum(['Strict', 'Lax', 'None']).optional(),
            priority: z.enum(['Low', 'Medium', 'High']).optional(),
            partitionKey: z
              .object({ topLevelSite: z.string().max(300), hasCrossSiteAncestor: z.boolean() })
              .strict()
              .optional(),
          })
          .strict(),
      )
      .max(500),
    storage: z.array(z.tuple([z.string(), z.string()])).max(5000),
  })
  .strict();
type SignIn = z.infer<typeof signInShape>;

interface Asked {
  code: string;
  key: KeyObject;
  until: number;
  tries: number;
}

export class SignInLending {
  /** Only in memory: a code outlives neither its ten minutes nor the app. */
  private readonly asked = new Map<number, Asked>();
  private readonly timer: ReturnType<typeof setInterval>;

  constructor(
    private readonly db: Db,
    private readonly browsers: BotBrowsers,
    private readonly clock: () => number = Date.now,
    /** For tests, whose websites have no https. */
    private readonly insecure = false,
  ) {
    this.timer = setInterval(() => void this.sweep().catch(() => undefined), 5 * 60_000);
    this.timer.unref();
  }

  list(projectId: number): LentSignIn[] {
    return this.db
      .prepare(
        `SELECT l.id, direction, site, other, at, until, p.name AS profile
           FROM lent_sign_ins l LEFT JOIN browser_profiles p ON p.id = l.profile_id
          WHERE l.project_id = ? ORDER BY l.id DESC LIMIT 100`,
      )
      .all(projectId) as unknown as LentSignIn[];
  }

  // ---- The computer that gets it ----

  ask(projectId: number): LendRequest {
    const { publicKey, privateKey } = generateKeyPairSync('x25519');
    const until = this.clock() + REQUEST_MS;
    const code = pack(REQUEST, { k: raw(publicKey), n: this.here(projectId), u: until });
    this.asked.set(projectId, { code, key: privateKey, until, tries: 0 });
    return { code, check: checkOf(code), until: new Date(until).toISOString() };
  }

  async receive(
    projectId: number,
    text: string,
    replace: boolean,
    /** The browser it goes to. Null: the one of the project. */
    profile: number | null = null,
  ): Promise<{ replaces: string } | { received: LentSignIn; leftOut: boolean }> {
    const asked = this.asked.get(projectId);
    if (!asked || asked.until < this.clock()) {
      this.asked.delete(projectId);
      throw new TeamError(409, 'The code has run out. Show a new one and send the sign-in again.');
    }
    let signIn: SignIn;
    try {
      signIn = signInShape.parse(JSON.parse(open(asked, text)));
    } catch {
      if (++asked.tries >= MAX_TRIES) this.asked.delete(projectId);
      throw new TeamError(400, 'This was not made for the code shown here, or a part is missing.');
    }
    const { origin, from } = signIn;
    const home = sharedHome(projectId, profile);
    const host = hostOf(origin);
    if (!this.mayBe(origin) || signIn.cookies.some((c) => !goesTo(c, host)))
      throw new TeamError(400, 'This holds more than one website and was not taken');
    const now = this.clock();
    const until = Math.min(signIn.until, now + Math.max(...LEND_DAYS) * DAY);
    if (until <= now) throw new TeamError(400, 'This sign-in was lent for a time that is over');
    if (!replace && (await this.browsers.knows(home, origin))) return { replaces: short(origin) };
    // Nobody else may use the same text meanwhile.
    this.asked.delete(projectId);
    const refused = await this.browsers
      .putSite(home, origin, {
        cookies: signIn.cookies.map((c) => ({
          ...c,
          expires: c.expires > 0 ? Math.min(c.expires, until / 1000) : until / 1000,
        })),
        storage: signIn.storage,
        leftOut: false,
      })
      .catch((e: Error) => {
        // A bot was busy there. The owner tries the same text again.
        if (!this.asked.has(projectId)) this.asked.set(projectId, asked);
        throw e;
      });
    this.db
      .prepare(
        "DELETE FROM lent_sign_ins WHERE project_id = ? AND site = ? AND direction = 'received' AND profile_id IS ?",
      )
      .run(projectId, short(origin), profile);
    const id = this.record(projectId, 'received', origin, from, until, profile);
    return { received: this.list(projectId).find((l) => l.id === id)!, leftOut: refused > 0 };
  }

  /** Takes a received one out of the browser, or forgets that one was sent. */
  async remove(id: number): Promise<void> {
    const row = this.db.prepare('SELECT * FROM lent_sign_ins WHERE id = ?').get(id) as
      (LentSignIn & { project_id: number; profile_id: number | null }) | undefined;
    if (!row) throw new TeamError(404, 'Not found');
    if (row.direction === 'received')
      await this.browsers.dropSite(sharedHome(row.project_id, row.profile_id), this.long(row.site));
    this.db.prepare('DELETE FROM lent_sign_ins WHERE id = ?').run(id);
  }

  /** Those whose time is over. A site may have renewed its cookies since. */
  async sweep(): Promise<void> {
    const over = this.db
      .prepare("SELECT id FROM lent_sign_ins WHERE direction = 'received' AND until <= ?")
      .all(new Date(this.clock()).toISOString()) as { id: number }[];
    // One that cannot go now is tried again next time, and does not keep the others.
    for (const { id } of over)
      await this.remove(id).catch((e: Error) =>
        console.error('[browser] a lent sign-in could not be removed yet:', e.message),
      );
  }
  close(): void {
    clearInterval(this.timer);
  }

  // ---- The computer that has it ----

  /** Those open in the project's browser and in its profiles. */
  async sites(projectId: number, profiles: number[] = []): Promise<LendableSite[]> {
    const each = [null, ...profiles].map((profile) => this.sitesIn(projectId, profile));
    return (await Promise.all(each)).flat();
  }
  private async sitesIn(projectId: number, profile: number | null): Promise<LendableSite[]> {
    const { origins, cookies } = await this.browsers.openSites(sharedHome(projectId, profile));
    return origins
      .filter((o) => this.mayBe(o))
      .map((origin) => {
        const host = hostOf(origin);
        const wide = cookies.filter((c) => goesTo(c, host) && c.domain.startsWith('.'));
        return {
          site: short(origin),
          profile,
          covers: [...new Set(wide.map((c) => c.domain.slice(1)))].sort(),
        };
      });
  }

  async send(
    projectId: number,
    code: string,
    site: string,
    days: number,
    profile: number | null = null,
  ): Promise<LentText> {
    const request = unpack(REQUEST, requestShape, code);
    if (!request)
      throw new TeamError(400, 'That is not a code from ProjectBot. Copy all of it, please.');
    if (request.u < this.clock())
      throw new TeamError(409, 'That code has run out. Show a new one on the other computer.');
    const origin = this.long(site);
    if (!(await this.sitesIn(projectId, profile)).some((s) => s.site === site))
      throw new TeamError(409, 'Open the website in a bot’s browser and sign in there first');
    const { cookies, storage, leftOut } = await this.browsers.takeSite(
      sharedHome(projectId, profile),
      origin,
    );
    if (!cookies.length && !storage.length)
      throw new TeamError(409, `${site} has kept nothing in this browser. Sign in there first.`);
    const until = this.clock() + days * DAY;
    const signIn: SignIn = { origin, from: this.here(projectId), until, cookies, storage };
    const text = seal(code.trim(), request.k, JSON.stringify(signIn));
    if (text.length > MAX_TEXT) throw new TeamError(409, 'This website keeps too much to send');
    this.record(projectId, 'sent', origin, request.n, until, profile);
    return { text, check: checkOf(code.trim()), other: request.n, leftOut };
  }

  private record(
    projectId: number,
    direction: LentSignIn['direction'],
    origin: string,
    other: string,
    until: number,
    profile: number | null,
  ): number {
    return Number(
      this.db
        .prepare(
          'INSERT INTO lent_sign_ins (project_id, direction, site, other, at, until, profile_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
        )
        .run(
          projectId,
          direction,
          short(origin),
          other,
          new Date(this.clock()).toISOString(),
          new Date(until).toISOString(),
          profile,
        ).lastInsertRowid,
    );
  }
  private here(projectId: number): string {
    const { name } = this.db.prepare('SELECT name FROM projects WHERE id = ?').get(projectId) as {
      name: string;
    };
    return `${name.slice(0, 60)} on ${os.hostname().slice(0, 60)}`;
  }
  private mayBe(origin: string): boolean {
    try {
      const url = new URL(origin);
      return (
        url.origin === origin &&
        url.hostname.includes('.') &&
        (url.protocol === 'https:' || (this.insecure && url.protocol === 'http:'))
      );
    } catch {
      return false;
    }
  }
  private long(site: string): string {
    return site.startsWith('http://') ? site : `https://${site}`;
  }
}

const short = (origin: string) => origin.replace('https://', '');
const raw = (key: KeyObject) => (key.export({ format: 'jwk' }) as { x: string }).x;
const publicOf = (x: string) =>
  createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x }, format: 'jwk' });
const pack = (kind: string, value: object) =>
  kind + Buffer.from(JSON.stringify(value)).toString('base64url');
function unpack<T>(kind: string, shape: z.ZodType<T>, text: string): T | null {
  const clean = text.trim();
  if (!clean.startsWith(kind) || clean.length > MAX_TEXT) return null;
  try {
    return shape.parse(
      JSON.parse(Buffer.from(clean.slice(kind.length), 'base64url').toString('utf8')),
    );
  } catch {
    return null;
  }
}
/** Six digits: enough to see that two computers show the same request. */
const checkOf = (code: string) =>
  String(createHash('sha256').update(code).digest().readUInt32BE(0) % 1_000_000)
    .padStart(6, '0')
    .replace(/(...)/, '$1 ');

function keyFor(shared: Buffer, sender: string, receiver: string): Buffer {
  return Buffer.from(
    hkdfSync('sha256', shared, `${sender}.${receiver}`, 'ProjectBot sign-in v1', 32),
  );
}
/** The whole request is bound in: who asked, for which project and until when. */
function seal(code: string, receiver: string, text: string): string {
  const { publicKey, privateKey } = generateKeyPairSync('x25519');
  const shared = diffieHellman({ privateKey, publicKey: publicOf(receiver) });
  const iv = randomBytes(12);
  const sender = raw(publicKey);
  const cipher = createCipheriv('aes-256-gcm', keyFor(shared, sender, receiver), iv).setAAD(
    Buffer.from(code),
  );
  const c = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return pack(BUNDLE, {
    k: sender,
    i: iv.toString('base64url'),
    t: cipher.getAuthTag().toString('base64url'),
    c: c.toString('base64url'),
  });
}
function open(asked: Asked, text: string): string {
  const sealed = unpack(BUNDLE, sealedShape, text);
  if (!sealed) throw new Error('not one of ours');
  const mine = raw(createPublicKey(asked.key));
  const shared = diffieHellman({ privateKey: asked.key, publicKey: publicOf(sealed.k) });
  const from = (s: string) => Buffer.from(s, 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', keyFor(shared, sealed.k, mine), from(sealed.i))
    .setAAD(Buffer.from(asked.code))
    .setAuthTag(from(sealed.t));
  return Buffer.concat([decipher.update(from(sealed.c)), decipher.final()]).toString('utf8');
}
