import path from 'node:path';
import type { Context, Hono } from 'hono';
import { z } from 'zod';
import type { Db } from '../db.js';
import { LAN_HEADER, REMOTE_HEADER } from '../fromOutside.js';
import { registerBringRoutes } from './bring.js';
import { DamagedError } from './copy.js';
import type { Backups } from './service.js';
import { wantBack } from './restore.js';

export interface BackupHost {
  backups: Backups;
  /** Ends what runs, then stops the app so that it starts anew. */
  restart: () => void;
  /** Whether something starts it again. */
  restarts: boolean;
}

/** Copies of everything, so only for whoever sits at this computer. */
export function registerBackupRoutes(
  app: Hono,
  db: Db,
  host: BackupHost,
  resolveFolder: (folder: string) => string,
  endAll: () => Promise<void>,
): void {
  const { backups } = host;
  const refused = (c: Context) => {
    if (c.req.header(LAN_HEADER) || c.req.header(REMOTE_HEADER))
      return c.json({ error: 'Backups are only on the computer ProjectBot runs on' }, 403);
    return null;
  };
  app.use('/backups/*', async (c, next) => refused(c) ?? next());
  app.use('/backups', async (c, next) => refused(c) ?? next());
  const state = (c: Context) => c.json(backups.state(host.restarts));

  registerBringRoutes(app, backups);
  app.get('/backups', state);
  app.post('/backups', async (c) => {
    try {
      await backups.make('hand');
    } catch {
      return c.json({ error: `No backup was made. ${backups.state(false).failed}` }, 409);
    }
    return state(c);
  });
  app.put('/backups', async (c) => {
    const parsed = z
      .object({ daily: z.boolean(), folder: z.string().trim().min(1).max(1000).nullable() })
      .partial()
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'Not understood' }, 400);
    const { daily, folder } = parsed.data;
    if (folder !== undefined) {
      const chosen = folder && resolveFolder(folder);
      if (chosen) {
        const inside = (
          db.prepare('SELECT name, path FROM projects').all() as unknown as Project[]
        ).find((p) => !path.relative(p.path, chosen).match(/^\.\.|^[a-z]:|^[\\/]/i));
        // ProjectBot writes nothing into projects, and a repository might publish them.
        if (inside)
          return c.json({ error: `That is in the folder of ${inside.name}. Choose another.` }, 400);
      }
      backups.setFolder(chosen);
    }
    if (daily !== undefined) backups.setDaily(daily);
    return state(c);
  });
  app.delete('/backups/:id', async (c) => {
    await backups.remove(c.req.param('id'));
    return state(c);
  });
  app.post('/backups/:id/put-back', async (c) => {
    const id = c.req.param('id');
    await backups.settle();
    const backup = backups.find(id);
    if (!backup) return c.json({ error: 'That backup is not there any more' }, 404);
    if (backup.tooNew)
      return c.json({ error: 'A newer ProjectBot made it. Update this one first.' }, 409);
    // First, so that their last words are in it. A damaged database may not even say what runs.
    await endAll().catch((e: Error) => console.error('[backup]', e.message));
    let saved = false;
    try {
      await backups.make('before');
      saved = true;
    } catch (e) {
      // A damaged one is what this is for. It is kept as it is.
      if (!(e instanceof DamagedError))
        return c.json(
          { error: `What is there now could not be saved first. ${backups.state(false).failed}` },
          409,
        );
    }
    wantBack(backups.dataDir, backup, saved);
    setTimeout(host.restart, 300);
    return c.json({ restarts: host.restarts });
  });
}
interface Project {
  name: string;
  path: string;
}
