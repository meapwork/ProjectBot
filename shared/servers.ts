/** A ProjectBot on another computer, reached over the owner's own SSH. */
export interface RemoteServer {
  id: number;
  name: string;
  /** As in `ssh <host>`: a name from the SSH settings, or you@address. */
  host: string;
  /** The port ProjectBot has there. */
  port: number;
  state: 'off' | 'connecting' | 'on';
  /** Where it opens on this computer, while it is on. */
  url: string | null;
  /** Why it is not on, when it should be. */
  problem: string | null;
  /** How much of a copy of the bots is there, 0 to 1, while one is on its way. */
  sent: number | null;
}
export interface RemoteServers {
  servers: RemoteServer[];
  /** Names in this computer's SSH settings that are not in the list yet. */
  known: string[];
}
export const SERVER_NAME_MAX = 30;
