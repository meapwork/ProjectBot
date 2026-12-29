// What a website keeps in the browser to know who is signed in: its cookies and its local storage.
// Passkeys, device-bound sessions and IndexedDB stay where they are.

import type { PipeSession } from './pipe.js';

export interface Cookie {
  name: string;
  value: string;
  /** With a dot in front it is for every address below it. */
  domain: string;
  path: string;
  secure: boolean;
  httpOnly: boolean;
  /** Seconds; -1 without an end of its own. */
  expires: number;
  sameSite?: 'Strict' | 'Lax' | 'None';
  priority?: 'Low' | 'Medium' | 'High';
  partitionKey?: { topLevelSite: string; hasCrossSiteAncestor: boolean };
}
export interface SiteData {
  cookies: Cookie[];
  storage: [string, string][];
  leftOut: boolean;
}
const STORAGE_CHARS = 200_000;

export async function readCookies(browser: PipeSession): Promise<Cookie[]> {
  const { cookies } = (await browser.send('Storage.getCookies')) as {
    cookies: (Cookie & { session: boolean })[];
  };
  return cookies.map((c) => ({
    name: c.name,
    value: c.value,
    domain: c.domain,
    path: c.path,
    secure: c.secure,
    httpOnly: c.httpOnly,
    expires: c.session ? -1 : c.expires,
    ...(c.sameSite ? { sameSite: c.sameSite } : {}),
    ...(c.priority ? { priority: c.priority } : {}),
    ...(c.partitionKey ? { partitionKey: c.partitionKey } : {}),
  }));
}

/** Whether the browser would send it to this address (and not only from within another website). */
export function goesTo(c: Cookie, host: string): boolean {
  if (c.partitionKey) {
    const top = hostOf(c.partitionKey.topLevelSite);
    if (!top || c.partitionKey.hasCrossSiteAncestor || !(host === top || host.endsWith(`.${top}`)))
      return false;
  }
  return c.domain.startsWith('.')
    ? host === c.domain.slice(1) || host.endsWith(c.domain)
    : host === c.domain;
}
export const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
};

/** Returns how many the browser did not take. */
export async function writeCookies(browser: PipeSession, cookies: Cookie[]): Promise<number> {
  let refused = 0;
  for (const { domain, expires, ...c } of cookies)
    await browser
      .send('Storage.setCookies', {
        cookies: [
          {
            ...c,
            ...(expires > 0 ? { expires } : {}),
            // Only without a domain does it stay with this one address.
            ...(domain.startsWith('.')
              ? { domain }
              : { url: `${c.secure ? 'https' : 'http'}://${domain}${c.path}` }),
          },
        ],
      })
      .catch(() => refused++);
  return refused;
}

/**
 * Runs `use` in a page of that address without asking the website for anything: every request is answered
 * here, and a service worker of the site does not get to see it.
 */
export async function inEmptyPage<T>(
  page: PipeSession,
  origin: string,
  use: (call: (code: string, arg?: unknown) => Promise<unknown>) => Promise<T>,
): Promise<T> {
  const off = page.on((method, params) => {
    if (method === 'Fetch.requestPaused')
      void page
        .send('Fetch.fulfillRequest', {
          requestId: params.requestId,
          responseCode: 200,
          responseHeaders: [{ name: 'Content-Type', value: 'text/html' }],
          body: '',
        })
        .catch(() => undefined);
  });
  try {
    await page.send('Network.enable');
    await page.send('Network.setBypassServiceWorker', { bypass: true });
    await page.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
    await page.send('Runtime.runIfWaitingForDebugger');
    await page.send('Page.enable');
    const loaded = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('The page did not open')), 10_000);
      page.on((method) => {
        if (method !== 'Page.loadEventFired') return;
        clearTimeout(timer);
        resolve();
      });
    });
    await page.send('Page.navigate', { url: `${origin}/` });
    await loaded;
    const { frameTree } = (await page.send('Page.getFrameTree')) as {
      frameTree: { frame: { id: string; url: string } };
    };
    if (new URL(frameTree.frame.url).origin !== origin) throw new Error('The page did not open');
    const { executionContextId } = (await page.send('Page.createIsolatedWorld', {
      frameId: frameTree.frame.id,
    })) as { executionContextId: number };
    return await use(async (code, arg) => {
      const { result, exceptionDetails } = (await page.send('Runtime.callFunctionOn', {
        functionDeclaration: code,
        executionContextId,
        arguments: [{ value: arg }],
        returnByValue: true,
      })) as { result: { value: unknown }; exceptionDetails?: unknown };
      if (exceptionDetails) throw new Error('The website’s storage could not be used');
      return result.value;
    });
  } finally {
    off();
  }
}

export async function readSite(
  browser: PipeSession,
  page: PipeSession,
  origin: string,
): Promise<SiteData> {
  const cookies = (await readCookies(browser)).filter((c) => goesTo(c, hostOf(origin)));
  const all = (await inEmptyPage(page, origin, (call) =>
    call('function () { return Object.entries(localStorage); }'),
  )) as [string, string][];
  // What says who is signed in is short. What does not fit is the site's own cache.
  let room = STORAGE_CHARS;
  const storage = [...all]
    .sort((a, b) => a[1].length - b[1].length)
    .filter(([k, v]) => (room -= k.length + v.length) >= 0);
  return { cookies, storage, leftOut: storage.length < all.length };
}

/** Takes one website out of the browser. Others stay as they are. */
export async function clearSite(
  browser: PipeSession,
  page: PipeSession,
  origin: string,
): Promise<void> {
  for (const c of await readCookies(browser))
    if (goesTo(c, hostOf(origin)))
      await page.send('Network.deleteCookies', {
        name: c.name,
        domain: c.domain,
        path: c.path,
        ...(c.partitionKey ? { partitionKey: c.partitionKey } : {}),
      });
  await page.send('Storage.clearDataForOrigin', {
    origin,
    storageTypes:
      'local_storage,indexeddb,cache_storage,service_workers,file_systems,shared_storage',
  });
}

export async function writeSite(
  browser: PipeSession,
  page: PipeSession,
  origin: string,
  data: SiteData,
): Promise<number> {
  const refused = await writeCookies(browser, data.cookies);
  if (data.storage.length)
    await inEmptyPage(page, origin, (call) =>
      call(
        'function (items) { for (const [k, v] of items) localStorage.setItem(k, v); }',
        data.storage,
      ),
    );
  return refused;
}
