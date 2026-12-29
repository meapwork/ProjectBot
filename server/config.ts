import path from 'node:path';

// Runtime configuration, read from the environment. The launcher (scripts/launch.mjs) loads .env,
// picks a free port and passes it in as PORT, so the server never guesses ports itself.

function intFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isInteger(value) || value <= 0 || value > 65535) {
    throw new Error(`${name} must be a port number (1-65535), got "${raw}"`);
  }
  return value;
}

/**
 * This computer only, whatever HOST says: the app has no sign-in of its own and can run commands, so an address of the
 * network would hand the computer to everybody on it (docs/DECISIONS.md, 19).
 */
export function ownHost(asked: string | undefined, warn = console.warn): string {
  if (asked && !['127.0.0.1', 'localhost', '::1'].includes(asked))
    warn(
      `[server] HOST=${asked} is ignored: ProjectBot listens on this computer only. docs/WEB-APP.md and docs/SERVER.md say how to reach it from elsewhere.`,
    );
  return '127.0.0.1';
}

export const config = {
  port: intFromEnv('PORT', 5480),
  host: ownHost(process.env.HOST),
  dataDir: path.resolve(process.env.DATA_DIR || 'data'),
  isProduction: process.env.NODE_ENV === 'production',
};
