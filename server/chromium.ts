// Chromium discovery and startup options for the bot browser, Preview streams and captures.
// All three use the private pipe in browser/engine.ts. Each keeps a separate profile.

import { existsSync } from 'node:fs';
import path from 'node:path';
import { appVersion } from './version.js';

/** The browser to drive: Chrome, else Edge (every Windows has it), else Chromium on Linux. */
export function findBrowser(env: NodeJS.ProcessEnv = process.env): string | null {
  const custom = env.BOT_BROWSER?.trim();
  const winRoots = [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter(
    (root): root is string => Boolean(root),
  );
  const braveCandidates =
    process.platform === 'win32'
      ? winRoots.map((root) =>
          path.join(root, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
        )
      : process.platform === 'darwin'
        ? ['/Applications/Brave Browser.app/Contents/MacOS/Brave Browser']
        : ['/usr/bin/brave-browser', '/usr/bin/brave'];
  if (custom) {
    if (custom.toLowerCase() === 'brave') {
      const brave = braveCandidates.find((file) => existsSync(file));
      if (brave) return brave;
    } else if (existsSync(custom)) {
      return custom;
    }
  }
  const candidates =
    process.platform === 'win32'
      ? [
          ...winRoots.flatMap((root) => [
            path.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'),
            path.join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
          ]),
          ...braveCandidates,
        ]
      : process.platform === 'darwin'
        ? [
            '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
            '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
            ...braveCandidates,
          ]
        : [
            '/usr/bin/google-chrome',
            '/usr/bin/chromium',
            '/usr/bin/chromium-browser',
            ...braveCandidates,
          ];
  return candidates.find((file) => existsSync(file)) ?? null;
}

export type BrowserLaunch =
  | { kind: 'capture' | 'stream' }
  | {
      kind: 'bot';
      proxyPort: number;
      temporary?: boolean;
      width: number;
      height: number;
    };

/** The 2x switch affects every tab, including screenshots. Only streams need it. */
export function browserArgs(profile: string, mode: BrowserLaunch): string[] {
  return [
    '--headless=new',
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-extensions',
    '--disable-sync',
    '--deny-permission-prompts',
    '--mute-audio',
    '--disk-cache-size=52428800',
    '--disable-features=Translate,MediaRouter,OptimizationHints',
    ...(mode.kind === 'bot'
      ? [
          `--window-size=${mode.width},${mode.height}`,
          `--proxy-server=http://127.0.0.1:${mode.proxyPort}`,
          // Without this Chrome goes straight to localhost.
          '--proxy-bypass-list=<-loopback>',
          '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
          '--disable-quic',
          '--disable-blink-features=AutomationControlled',
        ]
      : ['--hide-scrollbars']),
    ...(mode.kind === 'stream'
      ? ['--force-device-scale-factor=2', '--disable-smooth-scrolling']
      : []),
    'about:blank',
  ];
}

export interface BrowserUserAgent {
  userAgent: string;
  userAgentMetadata: {
    brands: { brand: string; version: string }[];
    fullVersionList: { brand: string; version: string }[];
    fullVersion: string;
    platform: string;
    platformVersion: string;
    architecture: string;
    model: string;
    mobile: boolean;
    bitness: string;
    wow64: boolean;
    formFactors: string[];
  };
}

/** Identify the host application on Google Accounts requests, including the identifier
 * submission. Keep the browser's own version, platform and all other headers intact. */
export const accountRequests = {
  origin: 'https://accounts.google.com',
  product: `ProjectBot/${appVersion()}`,
};

/**
 * Browser version and client hints for the bots' pages. The host app identifies itself
 * separately on requests to Google Accounts. A site can still refuse a login.
 */
export function browserUserAgent(
  product: string,
  platform: NodeJS.Platform = process.platform,
): BrowserUserAgent | null {
  const match = /(Chrome|Edg|Brave)\/(\d+)/.exec(product);
  if (!match) return null;
  const [, token = '', major = ''] = match;
  const brand = token === 'Edg' ? 'Microsoft Edge' : token === 'Brave' ? 'Brave' : 'Google Chrome';
  const os =
    platform === 'darwin'
      ? 'Macintosh; Intel Mac OS X 10_15_7'
      : platform === 'linux'
        ? 'X11; Linux x86_64'
        : 'Windows NT 10.0; Win64; x64';
  const plat = platform === 'darwin' ? 'macOS' : platform === 'linux' ? 'Linux' : 'Windows';
  const version = `${major}.0.0.0`;
  // The grease brand real Chrome builds from its major version: which Not...Brand spelling and
  // version, and whether it comes first, all turn on the major number (OpenBot does the same in
  // its browser-identity.ts). A fixed "Not/A)Brand" 99 in a fixed place is a tell of its own.
  const majorNumber = Number(major);
  const greaseChars = [' ', '(', ':', '-', '.', '/', ')', ';', '=', '?', '_'];
  const greaseVersions = ['8', '99', '24'];
  const greaseBrand = `Not${greaseChars[majorNumber % greaseChars.length]}A${
    greaseChars[(majorNumber + 1) % greaseChars.length]
  }Brand`;
  const greaseVersion = greaseVersions[majorNumber % greaseVersions.length]!;
  const chromiumBrand = { brand: 'Chromium', version: major };
  const productBrand = { brand, version: major };
  const grease = { brand: greaseBrand, version: greaseVersion };
  const brands =
    majorNumber % 2 === 0
      ? [grease, chromiumBrand, productBrand]
      : [chromiumBrand, grease, productBrand];
  const fullGrease = { brand: greaseBrand, version: `${greaseVersion}.0.0.0` };
  const fullChromium = { brand: 'Chromium', version };
  const fullProduct = { brand, version };
  const fullVersionList =
    majorNumber % 2 === 0
      ? [fullGrease, fullChromium, fullProduct]
      : [fullChromium, fullGrease, fullProduct];
  return {
    userAgent: `Mozilla/5.0 (${os}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version} Safari/537.36${token === 'Chrome' ? '' : ` ${token}/${version}`}`,
    userAgentMetadata: {
      brands,
      fullVersionList,
      fullVersion: version,
      platform: plat,
      platformVersion: plat === 'Linux' ? '' : '15.0.0',
      architecture: 'x86',
      model: '',
      mobile: false,
      bitness: '64',
      wow64: false,
      formFactors: ['Desktop'],
    },
  };
}
