/** A file that the owner put in a message. */
export interface MessageFile {
  file: string;
  name: string;
  /** Reported by the uploader. For search only, never for serving or opening files. */
  mime?: string;
  bytes: number;
  /** Of a picture that can be shown. */
  width?: number;
  height?: number;
}
/** As it is sent: the file itself as base64. */
export interface FileUpload {
  name: string;
  type: string;
  data: string;
  /** In place of `data`: one that an earlier message has, by the name it is stored under. */
  kept?: string;
}

export const MAX_FILES = 6;
/** Of one message, all together. */
export const MAX_FILES_BYTES = 30 * 1024 * 1024;
/** Claude refuses one over 3,000 pixels once a conversation has more than 20, and then every turn fails. */
export const MAX_PICTURE_EDGE = 3000;
/** 5 MB as base64, the lowest limit among Claude's platforms. */
export const MAX_PICTURE_BYTES = 3_750_000;

export const isPicture = (f: MessageFile): f is Required<MessageFile> => !!f.width && !!f.height;
export const fileUrl = (file: string) => `/api/team/files/${encodeURIComponent(file)}`;
/** What stands for a message without words. */
export function fileWords(files: MessageFile[]): string {
  const [first, ...more] = files;
  if (!first) return '';
  const pictures = files.every(isPicture);
  if (more.length) return `${files.length} ${pictures ? 'pictures' : 'files'}`;
  return pictures ? 'Picture' : first.name;
}
