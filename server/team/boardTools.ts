import { readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { CARD_STATUSES, type Card } from '../../shared/types.js';
import { cardAttachmentsDir, listAttachments } from '../attachments.js';
import type { Db } from '../db.js';
import { getCard, insertCard, listCards, updateCard } from '../store.js';

// The board for a bot. A terminal session is started for one card and its tools follow that card
// (server/boardMcp.ts). A bot works on many over its life, so it names the card each time, and can
// only name one of its own project.

const card = { type: 'string', description: 'The key of the card, such as PB-12' };
const status = { type: 'string', enum: CARD_STATUSES };
const schema = (properties: object, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});

export const BOT_BOARD_TOOLS = [
  {
    name: 'list_cards',
    description:
      'The cards on the board of this project, newest change first: key, title, status and when it last changed. Leaves out finished ones unless you ask for status done.',
    inputSchema: schema({ status }),
  },
  {
    name: 'get_card',
    description:
      'Read one card: its text, status and attached images. Name its key in commit messages ("Refs PB-12" while working, "Fixes PB-12" when complete) and the board follows.',
    inputSchema: schema({ card }, ['card']),
  },
  {
    name: 'read_image',
    description: 'Look at an image attached to a card. The index comes from get_card.',
    inputSchema: schema({ card, index: { type: 'integer', minimum: 0 } }, ['card', 'index']),
  },
  {
    name: 'update_status',
    description:
      'Move a card. in_progress when you start on it, review when it is ready for the owner to look at, done only when everything it asks for is done and checked.',
    inputSchema: schema({ card, status }, ['card', 'status']),
  },
  {
    name: 'add_note',
    description: 'Add progress, what you checked, or what is in the way to a card.',
    inputSchema: schema({ card, note: { type: 'string', minLength: 1, maxLength: 4000 } }, [
      'card',
      'note',
    ]),
  },
  {
    name: 'create_card',
    description:
      'Put work on the board: something the owner asked you to note, or that you found and will not do now. Look at list_cards first, it may be there. Not for every small request.',
    inputSchema: schema(
      {
        title: { type: 'string', minLength: 1, maxLength: 200 },
        notes: { type: 'string', maxLength: 4000 },
        status,
      },
      ['title'],
    ),
  },
];
const NAMES = new Set(BOT_BOARD_TOOLS.map((t) => t.name));
export const isBoardTool = (name: string): boolean => NAMES.has(name);

const MAX_LISTED = 100;
const MAX_NOTES = 20_000;
const key = z.string().trim().min(1).max(40);

export interface BoardCaller {
  sessionId: number;
  projectId: number;
  name: string;
  readsOnly: boolean;
  /** The work began with another program or a call from outside (outside.ts). */
  fromOutside: boolean;
}

/** What the tool answers, as MCP content. */
export function callBoardTool(
  db: Db,
  attachments: string,
  caller: BoardCaller,
  name: string,
  args: Record<string, unknown>,
): unknown[] {
  const text = (value: unknown) => [{ type: 'text', text: JSON.stringify(value, null, 1) }];
  const find = (wanted: string): Card => {
    const id = /^(?:PB-)?(\d{1,15})$/i.exec(wanted)?.[1];
    const found = id ? getCard(db, Number(id)) : null;
    // The same words for one of another project: whether it exists is not this bot's business.
    if (!found || found.projectId !== caller.projectId)
      throw new Error(`There is no card ${wanted} in this project. list_cards shows them.`);
    return found;
  };
  /** One transaction with its record. */
  const change = (action: string, make: () => Card): unknown[] => {
    if (caller.readsOnly)
      throw new Error('The owner lets you only read, so you cannot change the board. Say so.');
    // A card is read later as the owner's task. A stranger must not get to write one.
    if (caller.fromOutside)
      throw new Error(
        'This work came from outside, so it cannot change the board. Say in your answer what you would put there.',
      );
    db.exec('BEGIN');
    try {
      const made = make();
      db.prepare(
        `INSERT INTO board_agent_audit (card_id, owner_kind, owner_id, action, detail, created_at)
         VALUES (?, 'session', ?, ?, ?, ?)`,
      ).run(made.id, caller.sessionId, action, JSON.stringify(args), new Date().toISOString());
      db.exec('COMMIT');
      return text({ card: made.key, title: made.title, status: made.status });
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  };

  switch (name) {
    case 'list_cards': {
      const input = z
        .object({ status: z.enum(CARD_STATUSES).optional() })
        .strict()
        .parse(args);
      const cards = listCards(db, caller.projectId)
        .filter((c) => (input.status ? c.status === input.status : c.status !== 'done'))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      return text({
        cards: cards.slice(0, MAX_LISTED).map((c) => ({
          card: c.key,
          title: c.title,
          status: c.status,
          changed: c.updatedAt,
        })),
        ...(cards.length > MAX_LISTED ? { notShown: cards.length - MAX_LISTED } : {}),
      });
    }
    case 'get_card': {
      const c = find(z.object({ card: key }).strict().parse(args).card);
      return text({
        card: c.key,
        title: c.title,
        status: c.status,
        description: c.description,
        issue: c.issueUrl,
        created: c.createdAt,
        changed: c.updatedAt,
        images: listAttachments(attachments, c.id).map((a, index) => ({ index, name: a.name })),
      });
    }
    case 'read_image': {
      const input = z
        .object({ card: key, index: z.number().int().min(0) })
        .strict()
        .parse(args);
      const c = find(input.card);
      const image = listAttachments(attachments, c.id)[input.index];
      if (!image) throw new Error('This card has no image with that index');
      const file = path.join(cardAttachmentsDir(attachments, c.id), image.file);
      return [{ type: 'image', mimeType: image.type, data: readFileSync(file).toString('base64') }];
    }
    case 'update_status': {
      const input = z
        .object({ card: key, status: z.enum(CARD_STATUSES) })
        .strict()
        .parse(args);
      const c = find(input.card);
      return change(name, () => updateCard(db, c.id, { status: input.status })!);
    }
    case 'add_note': {
      const input = z
        .object({ card: key, note: z.string().trim().min(1).max(4000) })
        .strict()
        .parse(args);
      const c = find(input.card);
      const at = new Date().toISOString().slice(0, 16).replace('T', ' ');
      const description =
        `${c.description}\n\nNote from ${caller.name} (${at} UTC):\n${input.note}`.trim();
      if (description.length > MAX_NOTES)
        throw new Error('The notes of this card are full. Tell the owner instead.');
      return change(name, () => updateCard(db, c.id, { description })!);
    }
    case 'create_card': {
      const input = z
        .object({
          title: z.string().trim().min(1).max(200),
          notes: z.string().max(4000).default(''),
          status: z.enum(CARD_STATUSES).default('todo'),
        })
        .strict()
        .parse(args);
      return change(name, () =>
        insertCard(db, caller.projectId, {
          title: input.title,
          description: input.notes,
          status: input.status,
        }),
      );
    }
    default:
      throw new Error('Unknown tool');
  }
}
