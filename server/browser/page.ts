import type { BrowserPage } from './engine.js';
import type { Params, PipeSession } from './pipe.js';

interface PagePolicy {
  /** Return false to refuse a document. The picker can return its static snapshot for the first load. */
  document: (url: string, main: boolean) => boolean | { html: string };
  /** Only the bot browser identifies the app to a sign-in provider. */
  identify?: { origin: string; product: string };
  frame?: (data: string) => void;
  dialog?: (type: string, message: string, accepted: boolean) => void;
  event?: (method: string, params: Params) => Promise<void>;
}

/** Fetch overrides apply to one request. Recheck the origin for each redirect, and
 * leave Chrome in charge of cookies and the request body. */
function identifyRequest(
  request: { url: string; headers: Record<string, string> },
  identify: PagePolicy['identify'],
) {
  if (!identify || !request.url.startsWith(identify.origin + '/')) return;
  const entries = Object.entries(request.headers);
  const agent = entries.find(([name]) => name.toLowerCase() === 'user-agent');
  if (!agent || agent[1].includes(identify.product)) return;
  const browser = /\bChrome\/\S+/;
  agent[1] = browser.test(agent[1])
    ? agent[1].replace(browser, (version) => `${version} ${identify.product}`)
    : `${agent[1]} ${identify.product}`;
  return entries.map(([name, value]) => ({ name, value }));
}

/** Both viewers install the document policy and disable file pickers before letting a page run. */
export async function preparePage({ id, session }: BrowserPage, policy: PagePolicy): Promise<void> {
  const handle = async (method: string, params: Params) => {
    if (method === 'Fetch.requestPaused') {
      const request = params.request as { url: string; headers: Record<string, string> };
      let decision: ReturnType<PagePolicy['document']> = false;
      try {
        // The only extra non-document requests we pause are for the provider.
        decision =
          params.resourceType && params.resourceType !== 'Document' && policy.identify
            ? true
            : policy.document(request.url, params.frameId === id);
      } catch {
        // Its thread can disappear mid-navigation. Fail the request instead of leaving it paused.
      }
      const requestId = params.requestId;
      if (typeof decision === 'object') {
        await session.send('Fetch.fulfillRequest', {
          requestId,
          responseCode: 200,
          responseHeaders: [{ name: 'Content-Type', value: 'text/html; charset=utf-8' }],
          body: Buffer.from(decision.html).toString('base64'),
        });
      } else if (decision) {
        const headers = identifyRequest(request, policy.identify);
        await session.send('Fetch.continueRequest', { requestId, ...(headers && { headers }) });
      } else await session.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
    } else if (method === 'Page.screencastFrame') {
      // Acknowledge Chrome immediately. Each viewer bounds its own queue separately.
      void session
        .send('Page.screencastFrameAck', { sessionId: params.sessionId })
        .catch(() => undefined);
      policy.frame?.(String(params.data));
    } else if (method === 'Page.javascriptDialogOpening') {
      const type = String(params.type);
      const accept = type === 'alert' || type === 'beforeunload';
      policy.dialog?.(type, String(params.message), accept);
      await session.send('Page.handleJavaScriptDialog', { accept });
    } else await policy.event?.(method, params);
  };
  session.on((method, params) => void handle(method, params).catch(() => undefined));
  await Promise.all([
    session.send('Page.enable'),
    session.send('Fetch.enable', {
      patterns: [
        { resourceType: 'Document' },
        ...(policy.identify ? [{ urlPattern: policy.identify.origin + '/*' }] : []),
      ],
    }),
    session.send('Page.setInterceptFileChooserDialog', { enabled: true }),
    session.send('Emulation.setFocusEmulationEnabled', { enabled: true }),
  ]);
}

export function setViewport(
  session: PipeSession,
  { width, height }: { width: number; height: number },
  deviceScaleFactor: number,
  mobile: boolean,
) {
  return session.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor,
    mobile,
  });
}

export function setTheme(session: PipeSession, dark: boolean) {
  return session.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }],
  });
}

export async function stepHistory(
  session: PipeSession,
  delta: -1 | 1,
  current?: () => boolean,
): Promise<boolean> {
  const { currentIndex, entries } = (await session.send('Page.getNavigationHistory')) as {
    currentIndex: number;
    entries: { id: number; url: string }[];
  };
  const entry = entries[currentIndex + delta];
  if (!entry || entry.url === 'about:blank' || (current && !current())) return false;
  await session.send('Page.navigateToHistoryEntry', { entryId: entry.id });
  return true;
}
