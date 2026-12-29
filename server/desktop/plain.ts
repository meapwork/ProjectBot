// Screen Use, requests that leave no doubt: "open Calculator", "scroll down", "copy that". They are done at once, without
// a bot, which would take seconds to say the same (docs/DESKTOP.md). Everything else is for the bot.

export type Plain =
  | { do: 'open'; app: string }
  | { do: 'scroll'; direction: 'up' | 'down' }
  /** `browser`: means this only in a web browser, or in a folder window. */
  | { do: 'key'; key: string; browser?: true }
  | { do: 'press'; name: string };

/** What people say around a request. */
const BEFORE =
  /^(?:(?:okay|ok|hey|so|now|please|just|and|then|um+|uh+|well|alright|can you|could you|would you|will you|i want you to|let['’]?s|go ahead and)\s+)+/;
const AFTER =
  /\s+(?:please|now|for me|thanks|thank you|right now|again|a bit|a little|a bit more|more)$/;
const it = '(?: (?:that|this|it|these|those|the text|the selection))?';

const KEYS: [RegExp, string, true?][] = [
  [RegExp(`^copy${it}$`), 'Ctrl+C'],
  [RegExp(`^cut${it}$`), 'Ctrl+X'],
  [RegExp(`^paste${it}(?: here| there)?$`), 'Ctrl+V'],
  [RegExp(`^undo${it}$`), 'Ctrl+Z'],
  [RegExp(`^redo${it}$`), 'Ctrl+Y'],
  [/^select (?:all|everything)$/, 'Ctrl+A'],
  [/^save(?: (?:it|this|that|the file|the document))?$/, 'Ctrl+S'],
  [/^(?:scroll|go) (?:all the way )?(?:up )?to the top$/, 'Ctrl+Home'],
  [/^(?:scroll|go) (?:all the way )?(?:down )?to the (?:bottom|end)$/, 'Ctrl+End'],
  [/^page down$/, 'PageDown'],
  [/^page up$/, 'PageUp'],
  [/^(?:show|show me|go to) (?:the |my )?desktop$/, 'Win+D'],
  [/^maximi[sz]e(?: (?:it|this|that|the window|this window))?$/, 'Win+Up'],
  [/^zoom in$/, 'Ctrl+Plus', true],
  [/^zoom out$/, 'Ctrl+Minus', true],
  [/^(?:open )?(?:a )?new tab$/, 'Ctrl+T', true],
  [/^close (?:the|this) tab$/, 'Ctrl+W', true],
  [/^(?:go to )?(?:the )?next tab$/, 'Ctrl+Tab', true],
  [/^(?:go to )?(?:the )?(?:previous|last) tab$/, 'Ctrl+Shift+Tab', true],
  [/^(?:refresh|reload)(?: (?:the|this) page| it)?$/, 'F5', true],
  [/^(?:go )?back$/, 'Alt+Left', true],
  [/^(?:go )?forward$/, 'Alt+Right', true],
];
const NAMED =
  /^(?:press|hit)(?: the)? (enter|return|escape|esc|tab|space|backspace|up|down|left|right|home|end|page up|page down|f\d{1,2})(?: key)?$/;
const APP = /^(?:open|launch|start|switch to|go to|bring up)(?: up)? (?:the |my )?(.+)$/;
/** More than one thing, or a place in something: that takes a bot. */
const MORE =
  /[,;:]|\b(?:and|then|to|in|on|with|for|from|at|of|page|file|folder|website|called|named|new)\b/;

const plain = (words: string) =>
  words
    .trim()
    .toLowerCase()
    .replace(/[.!?…]+$/, '')
    .replace(/["“”]/g, '')
    .replace(/^(okay|ok|please|so|well|now|hey),/, '$1')
    .replace(/\s+/g, ' ')
    .replace(BEFORE, '');

/** What it is, when the whole sentence is one plain request. */
export function plainRequest(words: string): Plain | null {
  let said = plain(words);
  for (let shorter = said.replace(AFTER, ''); shorter !== said; shorter = said.replace(AFTER, ''))
    said = shorter;
  said = said.replace(/,$/, '');
  if (!said || said.length > 60) return null;
  const scroll =
    /^scroll (up|down)$/.exec(said) ?? /^scroll (?:the|this) (?:page|window) (up|down)$/.exec(said);
  if (scroll) return { do: 'scroll', direction: scroll[1] as 'up' | 'down' };
  for (const [test, key, browser] of KEYS)
    if (test.test(said)) return { do: 'key', key, ...(browser && { browser }) };
  const key = NAMED.exec(said);
  if (key)
    return { do: 'key', key: key[1]!.replace(' ', '').replace(/^./, (c) => c.toUpperCase()) };
  const press = /^(?:click|press|tap)(?: on)?(?: the)? (.+?)(?: button| link| tab)?$/.exec(said);
  if (press && !MORE.test(press[1]!)) return { do: 'press', name: press[1]! };
  const app = APP.exec(said)?.[1]?.replace(/ (?:app|application|program|window)$/, '');
  return app && !MORE.test(app) ? { do: 'open', app } : null;
}

/** The app that a sentence begins with, while it is still being said: "open Calculator and work out". */
export function opensFirst(words: string): string | null {
  const said = plain(words);
  const app =
    /^(?:open|launch|start|switch to)(?: up)? (?:the |my )?(.+?)(?: app)?(?:,| and| then)(?: |$)/.exec(
      `${said} `,
    )?.[1];
  return app && !MORE.test(app) && app.length < 40 ? app : null;
}

/** The one app that is meant, or null. An open one comes first. */
export function appCalled(wanted: string, open: string[], startable: string[]): string | null {
  const low = wanted.toLowerCase();
  const words = (name: string) => ` ${name.toLowerCase()} `;
  for (const names of [open, startable])
    for (const fits of [
      (name: string) => name.toLowerCase() === low,
      (name: string) => words(name).includes(` ${low} `),
    ]) {
      const found = [...new Set(names.filter(fits))];
      if (found.length === 1) return found[0]!;
      if (found.length) return null;
    }
  // "Grock" for Grok, "Pi Charm" for PyCharm: another spelling of the same sounds. Short names are too much alike.
  const sound = sounds(low);
  if (sound.length < 3) return null;
  for (const names of [open, startable]) {
    const found = [...new Set(names.filter((name) => sounds(name) === sound))];
    if (found.length) return found.length === 1 ? found[0]! : null;
  }
  return null;
}

/** The consonants of a name as they sound, and whether it begins with a vowel. */
function sounds(name: string): string {
  const all = name
    .toLowerCase()
    .replace(/[^a-z]/g, '')
    .replace(/ph/g, 'f')
    .replace(/c(?=[eiy])/g, 's')
    .replace(/ck|c|q/g, 'k')
    .replace(/z/g, 's');
  const first = /^[aeiou]/.test(all) ? 'a' : '';
  return first + all.replace(/[aeiouy]/g, '').replace(/(.)\1+/g, '$1');
}
