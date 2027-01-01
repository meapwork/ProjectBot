import type { Hono } from 'hono';
import { USAGE_DAYS, type UsageReport } from '../../shared/usage.js';
import type { AccountService } from '../accounts/service.js';
import { DRIVERS } from '../accounts/drivers.js';
import { usedUp } from '../accounts/usage.js';
import type { Db } from '../db.js';
import { usedIn } from './book.js';

export function registerUsageRoutes(app: Hono, db: Db, accounts: AccountService): void {
  app.get('/usage', (c) => {
    const days = Number(c.req.query('days') ?? 7);
    if (!USAGE_DAYS.some((d) => d === days))
      return c.json({ error: `days must be one of ${USAGE_DAYS.join(', ')}` }, 400);
    const next: UsageReport['next'] = {};
    for (const { id: providerId } of DRIVERS) {
      const login = accounts.pick(providerId, {
        avoid: (id) => usedUp(accounts.usage.get(providerId, id)),
      });
      if (login !== undefined) next[providerId] = login;
    }
    return c.json({ ...usedIn(db, days), next } satisfies UsageReport);
  });
}
