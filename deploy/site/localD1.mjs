// A stand-in for Cloudflare's D1 on node:sqlite, with only what account.mjs uses. For tests and for local.mjs.
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

class Statement {
  constructor(db, sql, values) {
    this.db = db;
    this.sql = sql;
    this.values = values;
  }
  bind(...values) {
    return new Statement(this.db, this.sql, values);
  }
  runNow() {
    return { meta: { changes: Number(this.db.prepare(this.sql).run(...this.values).changes) } };
  }
  async first() {
    return this.db.prepare(this.sql).get(...this.values) ?? null;
  }
  async all() {
    return { results: this.db.prepare(this.sql).all(...this.values) };
  }
  async run() {
    return this.runNow();
  }
}

export class LocalD1 {
  /** A database with every migration of the site applied, in memory or in a file. */
  constructor(file = ':memory:') {
    this.db = new DatabaseSync(file);
    const folder = new URL('./migrations/', import.meta.url);
    const done = this.db.prepare("SELECT name FROM sqlite_master WHERE name = 'accounts'").get();
    if (!done)
      for (const name of readdirSync(folder).sort())
        this.db.exec(readFileSync(new URL(name, folder), 'utf8'));
  }
  prepare(sql) {
    return new Statement(this.db, sql, []);
  }
  /** All of them or none, as D1 does. */
  async batch(statements) {
    this.db.exec('BEGIN');
    try {
      const out = statements.map((s) => s.runNow());
      this.db.exec('COMMIT');
      return out;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
}
