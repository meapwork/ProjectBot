import type { BotRules } from '../../shared/team.js';

const SIGN_IN_PAGES = [
  { name: 'Google', url: 'https://accounts.google.com/' },
  { name: 'GitHub', url: 'https://github.com/login' },
  { name: 'Microsoft', url: 'https://login.live.com/' },
];

/** The shortcuts in a new tab follow the same site list as a typed address. */
export function signInPages(rules: Pick<BotRules, 'browser' | 'sites'>) {
  return SIGN_IN_PAGES.filter(({ url }) => !whyNot(url, rules));
}

/** "https://www.Shop.com/a" and "*.shop.com" both mean shop.com and everything under it. */
export function siteName(text: string): string | null {
  const host = text
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, '')
    .replace(/^\*\./, '')
    .replace(/[/?#:].*$/, '')
    .replace(/^www\./, '');
  return /^[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+)+$/u.test(host)
    ? new URL(`http://${host}`).hostname
    : null;
}

/** Why a page may not open, or null. Which addresses can be reached at all is the proxy's job. */
export function whyNot(url: string, rules: Pick<BotRules, 'browser' | 'sites'>): string | null {
  if (url === 'about:blank' || url.startsWith('blob:')) return null;
  let at: URL;
  try {
    at = new URL(url);
  } catch {
    return `${url} is not a web address`;
  }
  if (at.protocol !== 'http:' && at.protocol !== 'https:') return 'Only web pages can be opened';
  if (at.username || at.password) return 'An address cannot carry a password';
  if (rules.browser === 'off') return 'The owner has not given you a browser';
  if (rules.browser === 'any') return null;
  const ok = rules.sites.some((s) => at.hostname === s || at.hostname.endsWith(`.${s}`));
  return ok
    ? null
    : `The owner lets you visit only ${rules.sites.join(', ') || 'no sites yet'}, not ${at.hostname}`;
}
