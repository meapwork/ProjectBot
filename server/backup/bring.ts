import { randomUUID } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, rmSync, statfsSync, writeSync } from 'node:fs';
import path from 'node:path';
import type { Hono } from 'hono';
import { z } from 'zod';
import { DB, isFile } from './files.js';
import { type Backups, SPARE, VERSIONS } from './service.js';

// A backup that comes from the owner's ProjectBot on another computer, over the owner's SSH (server/servers.ts). It
// only joins the list here. Putting it back stays a click of its own.

/** One piece, before it is written as text. */
export const PIECE = 3 * 1024 * 1024;
const begin = z.object({
  versions: z.tuple([z.number().int(), z.number().int()]),
  bytes: z.number().int().nonnegative(),
  files: z.array(z.string().refine(isFile)).max(100_000),
});
const piece = z.object({
  file: z.string().refine((f) => f === DB || isFile(f)),
  at: z.number().int().nonnegative(),
  data: z.base64().max(Math.ceil(PIECE / 3) * 4),
});

export function registerBringRoutes(app: Hono, backups: Backups): void {
  /** One at a time: another that begins ends the one before. */
  let coming: { id: string; files: Set<string>; left: number } | null = null;
  const work = path.join(backups.dataDir, 'coming');
  const clear = () => {
    coming = null;
    rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  };

  app.post('/backups/bring', async (c) => {
    const parsed = begin.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'Not understood' }, 400);
    const { versions, bytes, files } = parsed.data;
    if (versions.some((v, i) => v > VERSIONS[i]!))
      return c.json({ error: 'The ProjectBot there is older than yours. Update it first.' }, 409);
    clear();
    mkdirSync(work, { recursive: true });
    const disk = statfsSync(work);
    // It is there twice while it is put in its place, and once more when it is put back.
    if (disk.bavail * disk.bsize < bytes * 2 + SPARE)
      return c.json({ error: 'There is not enough room on the disk there' }, 409);
    coming = { id: randomUUID(), files: new Set([DB, ...files]), left: bytes };
    return c.json({ id: coming.id });
  });

  app.put('/backups/bring/:id', async (c) => {
    if (coming?.id !== c.req.param('id')) return c.json({ error: 'It was ended' }, 409);
    const parsed = piece.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success || coming?.id !== c.req.param('id') || !coming.files.has(parsed.data.file))
      return c.json({ error: 'Not understood' }, 400);
    const { file, at } = parsed.data;
    const data = Buffer.from(parsed.data.data, 'base64');
    coming.left -= data.length;
    if (coming.left < 0) {
      clear();
      return c.json({ error: 'More came than was said' }, 400);
    }
    const to = path.join(work, file);
    mkdirSync(path.dirname(to), { recursive: true });
    const handle = openSync(to, existsSync(to) ? 'r+' : 'w', 0o600);
    try {
      writeSync(handle, data, 0, data.length, at);
    } finally {
      closeSync(handle);
    }
    return c.json({});
  });

  app.post('/backups/bring/:id/done', async (c) => {
    if (coming?.id !== c.req.param('id')) return c.json({ error: 'It was ended' }, 409);
    const files = [...coming.files].filter((f) => f !== DB);
    const whole = coming.left === 0 && [DB, ...files].every((f) => existsSync(path.join(work, f)));
    try {
      if (!whole) return c.json({ error: 'Not all of it came' }, 409);
      return c.json({ id: (await backups.receive(work, files)).id });
    } catch (e) {
      return c.json({ error: (e as Error).message }, 409);
    } finally {
      clear();
    }
  });
}
