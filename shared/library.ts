/** A file or a web link from the chats of one bot. */
export interface LibraryItem {
  /** A file the owner sent, one of the project that an answer named, or a link. */
  kind: 'sent' | 'project' | 'link';
  /** What it was called where it was last said. */
  name: string;
  /** The stored name of a sent file, a path in the project, or an address. */
  target: string;
  bytes: number | null;
  picture: { width: number; height: number } | null;
  /** When a file of the project last changed. */
  changed: number | null;
  /** Null: the owner. */
  who: string | null;
  /** Where it was last said. */
  message: number;
  thread: number;
  room: number | null;
  at: string;
}
export interface Library {
  /** Newest first. */
  items: LibraryItem[];
  /** There were more messages, or more names, than are looked through. */
  more: boolean;
}
