import path from 'node:path';
import type { FileChange, FilePatch } from '../../shared/team.js';
import { countLines } from '../../shared/patch.js';
import type { FileEdit } from '../agents/structured/edits.js';
import type { Db } from '../db.js';

const MAX_FILES = 100;
/** Of one file in one turn. */
const MAX_PATCH = 60_000;
/** Listed, and never kept: what is in them may be a password or a key. */
export const SECRET =
  /(^|\/)(\.env(\.[^/]*)?|\.npmrc|\.netrc|\.git-credentials|id_(rsa|dsa|ecdsa|ed25519)|[^/]*(credential|secret)[^/]*|[^/]*\.(pem|key|pfx|p12|kdbx))$/i;

interface Row extends FileChange {
  patch: string | null;
}

/** What bots changed in files, by the message they worked on. */
export class Changes {
  constructor(private readonly db: Db) {}

  /** Adds to what is known of a message: it can take several turns, on several models. */
  keep(messageId: number, root: string, edits: FileEdit[], ranCommands: boolean): void {
    if (ranCommands)
      this.db.prepare('UPDATE team_messages SET commands = 1 WHERE id = ?').run(messageId);
    for (const edit of edits) {
      const file = nameIn(root, edit.path);
      const was = this.db
        .prepare('SELECT * FROM team_changes WHERE message_id = ? AND path = ?')
        .get(messageId, file) as Row | undefined;
      if (!was && this.of(messageId).length >= MAX_FILES) return;
      // Made and taken away again: nothing of it is left to show.
      if (was?.kind === 'add' && edit.kind === 'delete') {
        this.db
          .prepare('DELETE FROM team_changes WHERE message_id = ? AND path = ?')
          .run(messageId, file);
        continue;
      }
      const kind =
        was?.kind === 'add'
          ? 'add'
          : was?.kind === 'delete' && edit.kind !== 'delete'
            ? 'change'
            : edit.kind;
      const lines = edit.patch === null ? { added: 0, removed: 0 } : countLines(edit.patch);
      const patch = [was?.patch, edit.patch].filter(Boolean).join('\n');
      const hidden = SECRET.test(file)
        ? 'secret'
        : (was?.hidden ??
          (edit.patch === null ? 'unknown' : patch.length > MAX_PATCH ? 'large' : null));
      this.db
        .prepare(
          `INSERT INTO team_changes (message_id, path, kind, added, removed, patch, hidden)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (message_id, path) DO UPDATE SET kind = excluded.kind, added = excluded.added,
             removed = excluded.removed, patch = excluded.patch, hidden = excluded.hidden`,
        )
        .run(
          messageId,
          file,
          kind,
          (was?.added ?? 0) + lines.added,
          (was?.removed ?? 0) + lines.removed,
          hidden ? null : patch,
          hidden,
        );
    }
  }

  of(messageId: number): FileChange[] {
    return this.db
      .prepare(
        'SELECT path, kind, added, removed, hidden FROM team_changes WHERE message_id = ? ORDER BY path',
      )
      .all(messageId) as unknown as FileChange[];
  }

  patches(messageId: number): FilePatch[] {
    return this.db
      .prepare('SELECT path, patch FROM team_changes WHERE message_id = ? ORDER BY path')
      .all(messageId) as unknown as FilePatch[];
  }
}

function nameIn(root: string, file: string): string {
  const full = path.resolve(root, file);
  const within = path.relative(root, full);
  const outside = !within || within.startsWith('..') || path.isAbsolute(within);
  return (outside ? full : within).replaceAll('\\', '/');
}
