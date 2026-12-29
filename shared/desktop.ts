/** What a bot does in the apps of this computer, as the chat shows it (docs/DESKTOP.md). */
export interface DesktopState {
  /** The app it works in now. */
  app: string | null;
  /** Such as "Pressing “Seven”". Never what it types. */
  doing: string | null;
  /** A question to the owner: may it use this app, or press this. */
  asked: { id: string; kind: 'app' | 'press'; text: string; about: string } | null;
  /** The apps the owner allowed for this task. */
  allowed: string[];
}
