import type { IncomingMessage } from 'node:http';

// What tells a request that came from another device from one of this computer. A gate sets these after its own
// checks and takes away what the client sent; routes only read them.

/** From another device. What belongs to this computer answers 403. */
export const LAN_HEADER = 'x-pm-lan';
/** Besides the first: signed in from afar through the owner's account, which lets it do a little more. */
export const REMOTE_HEADER = 'x-pm-remote';

/**
 * Cloudflare adds these to every request it forwards. A request carrying one that reaches the main
 * (local) listener has had its Host rewritten, so it must not be treated as this computer.
 */
export function viaCloudflare(headers: IncomingMessage['headers']): boolean {
  return ['cf-ray', 'cf-connecting-ip', 'cf-access-jwt-assertion', 'cf-visitor'].some(
    (name) => headers[name] !== undefined,
  );
}
