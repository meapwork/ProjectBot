const PICTURE = /[^\s`"'()<>[\]*|]+\.(?:png|jpe?g|gif|webp|svg|avif|bmp)\b/gi;

/**
 * [label](target). A path may have spaces and brackets of its own, as in `my notes.md` and
 * `app/[id]/(shop)/page.tsx`; an address of the web ends at a space.
 */
export const LINK =
  /!?\[(?:[^[\]\n]|\[[^[\]\n]*\])*\]\((?:https?:[^)\s]+|(?!https?:)(?:[^()\n]|\([^()\n]*\))+)\)/;
export function linkParts(link: string): { label: string; target: string } {
  const at = link.indexOf('](');
  const target = link.slice(at + 2, -1).trim();
  return {
    label: link.slice(link.indexOf('[') + 1, at),
    target: /^<.*>$/.test(target) ? target.slice(1, -1) : target,
  };
}
const LINKS = new RegExp(LINK, 'g');

/** What in an answer may be a file: `code`, the target of a link, and the name of a picture anywhere. */
export function namesIn(text: string): string[] {
  const names = new Set<string>();
  const add = (name: string) => {
    if (
      name.length <= 500 &&
      // An address, but not `app.ts:12`. Some tools link to a file as file:///C:/work/app.ts.
      (/^file:\/{3}/i.test(name) || !/^[a-z][a-z+.-]+:(?!\d)/i.test(name)) &&
      /[./\\]/.test(name) &&
      /\w/.test(name)
    )
      names.add(name);
  };
  for (const [, code] of text.matchAll(/`([^`\n]+)`/g)) add(code!);
  for (const [link] of text.matchAll(LINKS)) add(linkParts(link).target);
  for (const [name] of text.replace(/https?:\/\/\S+/gi, ' ').matchAll(PICTURE)) add(name);
  return [...names].slice(0, 40);
}

/** The web links in a message as the chat draws them: not those in code. */
export function linksIn(text: string): { url: string; label: string | null }[] {
  const links = new Map<string, string | null>();
  const add = (said: string, label: string | null) => {
    const url = said.replace(/[.,;:!?*]+$/, ''); // Sentence punctuation isn't part of it.
    if (/^https?:\/\//i.test(url) && URL.canParse(url)) links.set(url, links.get(url) ?? label);
  };
  const bare = text
    .replace(/```[\s\S]*?(?:```|$)/g, ' ')
    .replace(/`[^`\n]+`/g, ' ')
    .replace(LINKS, (link) => {
      const { label, target } = linkParts(link);
      if (!/\s/.test(target)) add(target, label.replace(/[*`]/g, '').trim() || null);
      return ' ';
    });
  for (const [url] of bare.matchAll(/https?:\/\/[^\s<>)]+/gi)) add(url, null);
  return [...links].map(([url, label]) => ({ url, label }));
}
