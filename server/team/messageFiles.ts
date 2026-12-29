import { existsSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import {
  isPicture,
  MAX_FILES_BYTES,
  MAX_PICTURE_BYTES,
  MAX_PICTURE_EDGE,
} from '../../shared/messageFiles.js';
import type { FileUpload, MessageFile } from '../../shared/messageFiles.js';
import { IMAGE_NAME, imageType, storeFile } from '../attachments.js';
import type { Db } from '../db.js';
import { HEADER_BYTES, readImageSize } from '../imageSize.js';
import { TeamError } from './service.js';

export interface GivenFile {
  path: string;
  /** Of a picture, which goes to the model itself. Another file is opened by the bot. */
  picture: string | null;
}

export const filesIn = (json: string | null): MessageFile[] =>
  json ? (JSON.parse(json) as MessageFile[]) : [];

/** The only names this module makes or serves. */
const FILE = /^[0-9a-f-]{36}__[\w .()-]{0,90}\w$/;

/** The files behind messages. They live as long as a message shows them. */
export class MessageFiles {
  constructor(
    private db: Db,
    readonly dir: string,
  ) {}

  /** All of them or none. */
  save(uploads: FileUpload[]): MessageFile[] {
    const checked = uploads.map(({ name, type, data, kept }) => {
      if (kept) return { kept: this.known(kept) };
      const bytes = Buffer.from(data, 'base64');
      if (!bytes.length) throw new TeamError(400, `${name} is empty`);
      const image = imageType(type);
      const size = image ? checkPicture(name, image, bytes) : null;
      const own = /\.([a-z0-9]{1,10})$/i.exec(name)?.[1]?.toLowerCase();
      const label = type.split(';', 1)[0]!.trim().toLowerCase();
      const mime = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/.test(
        label,
      )
        ? label
        : undefined;
      return { name, ext: image ?? own ?? 'txt', bytes, size, mime };
    });
    const sizeOf = (f: (typeof checked)[number]) => (f.kept ? f.kept.bytes : f.bytes.length);
    if (checked.reduce((sum, f) => sum + sizeOf(f), 0) > MAX_FILES_BYTES)
      throw new TeamError(400, 'These files are too large for one message');
    return checked.map((f) => {
      if (f.kept) return f.kept;
      const { name, ext, bytes, size, mime } = f;
      return {
        file: storeFile(this.dir, name, ext, bytes),
        name: name.slice(0, 120),
        mime,
        bytes: bytes.length,
        ...size,
      };
    });
  }

  /** One that a message has. It was checked when it came. */
  private known(file: string): MessageFile {
    const row = this.has(file)
      ? this.db
          .prepare('SELECT pictures_json FROM team_messages WHERE pictures_json LIKE ? LIMIT 1')
          .get(`%${file.slice(0, 36)}%`)
      : null;
    const found = row && filesIn(row.pictures_json as string).find((f) => f.file === file);
    if (!found) throw new TeamError(404, 'That file is gone. Add it again.');
    return found;
  }

  /** For a bot. One that is gone from the disk is left out. Only what was checked goes to a model as a picture: a file
   *  can have the name of one and be anything. */
  given(files: MessageFile[]): GivenFile[] {
    return files.flatMap((f) =>
      this.has(f.file)
        ? [
            {
              path: path.join(this.dir, f.file),
              picture: isPicture(f) ? pictureType(f.file) : null,
            },
          ]
        : [],
    );
  }

  find(file: string): GivenFile {
    if (!this.has(file)) throw new TeamError(404, 'That file is gone');
    return { path: path.join(this.dir, file), picture: pictureType(file) };
  }

  /** Deletes what no message shows any more. */
  sweep(): void {
    if (!existsSync(this.dir)) return;
    const used = this.db.prepare(
      `SELECT 1 FROM team_messages WHERE pictures_json LIKE ?1
       UNION ALL SELECT 1 FROM team_room_kept WHERE post LIKE ?1 LIMIT 1`,
    );
    for (const file of readdirSync(this.dir))
      if (FILE.test(file) && !used.get(`%${file.slice(0, 36)}%`))
        rmSync(path.join(this.dir, file), { force: true });
  }

  private has = (file: string) => FILE.test(file) && existsSync(path.join(this.dir, file));
}

/** One that a model refuses would stay in its conversation and fail every turn after it. */
function checkPicture(name: string, ext: string, bytes: Buffer) {
  if (bytes.length > MAX_PICTURE_BYTES) throw new TeamError(400, `${name} is too large`);
  const size = readImageSize(bytes.subarray(0, HEADER_BYTES), ext);
  if (!size) throw new TeamError(400, `${name} is not a picture that can be read`);
  if (Math.max(size.width, size.height) > MAX_PICTURE_EDGE)
    throw new TeamError(400, `${name} is over ${MAX_PICTURE_EDGE} pixels wide or high`);
  return size;
}

const pictureType = (file: string): string | null =>
  IMAGE_NAME.test(file)
    ? `image/${file.slice(file.lastIndexOf('.') + 1).replace('jpg', 'jpeg')}`
    : null;

/** Where they are, for a bot that opens or copies one, or whose tool takes text only. */
export const fileNote = (files: GivenFile[]): string =>
  files.length
    ? `Files with it (${files.length}), for you to open:\n${files.map((f) => `- ${f.path}`).join('\n')}`
    : '';
