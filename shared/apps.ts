/** Another program on this computer that may write to chosen bots (docs/OTHER-APPS.md). */
export interface ConnectedApp {
  id: number;
  name: string;
  /** Ids of the bots it may write to. */
  bots: number[];
  createdAt: string;
  usedAt: string | null;
}

/** What to paste into the other app. Told once, because only a hash of the key is kept. */
export interface AppConnection {
  key: string;
  /** For the settings of an app that starts its MCP servers itself. Also right after the port changed. */
  config: string;
  /** For an app that takes an address and a key. */
  address: string;
}
