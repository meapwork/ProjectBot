// The account at projectbot.me shows this same app on other devices (docs/WEB-APP.md). The page can tell where it
// was opened from by its own address: this computer always uses a loopback name.

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

/** True when this page was opened from another device, not on this computer. */
export function isRemoteClient(hostname = location.hostname): boolean {
  return !LOOPBACK.has(hostname);
}

/**
 * True when this page is shown by the account at projectbot.me (docs/WEB-APP.md): the site's own page at
 * this address holds the app in a frame and carries its requests to this computer.
 */
export function isSiteClient(): boolean {
  try {
    return window.parent !== window && window.parent.location.pathname === '/__pb/open';
  } catch {
    return false;
  }
}

/**
 * Asks the site's page around this app for what only that page can do: go back to the list of computers, or
 * sign this browser out of this computer. It hears this only from the app it shows.
 */
export function askSitePage(what: 'account' | 'leave'): void {
  window.parent.postMessage({ t: `pb-${what}` }, location.origin);
}
