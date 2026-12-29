// Which presses the owner is asked about first: those that pay, send, publish or delete (docs/BROWSER.md).
// The page only gives the facts. What they mean is decided here.

export interface PressFacts {
  /** What it is called: the words on it, and what a screen reader is told. */
  names: string[];
  /** An ordinary link to another page. */
  link: boolean;
  /** It sends a form. */
  submits: boolean;
  form: { to: string; post: boolean; card: boolean; written: boolean } | null;
  /** The field whose text Enter may send, when it is one for writing in. */
  writes: string;
  host: string;
  url: string;
  /** Only for a press by position: nothing there says in words what it is, as on a map or a drawing. */
  drawn?: boolean;
}

const words = (list: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}])(?:${list})(?![\\p{L}\\p{N}])`, 'iu');
const starts = (list: string) =>
  new RegExp(`^(?:(?:yes|ok|ja|oui|sí)[,.!]? )?(?:${list})(?![\\p{L}\\p{N}])`, 'iu');

/** Anywhere in the words. */
const ANYWHERE = words(
  [
    'pay',
    'place (?:your |my |the |an? )?order',
    'order (?:now|and pay)',
    '(?:complete|submit|confirm) (?:your |my |the )?(?:order|purchase|payment|booking|reservation|checkout)',
    'buy (?:it )?now',
    'book now',
    'send money',
    '(?:cancel|close|delete) (?:your |my |the )?(?:account|subscription|membership|order|booking|plan)',
    'delete (?:permanently|forever|everything|all)',
    'empty (?:the )?(?:trash|bin)',
    // German, French, Spanish, Vietnamese
    'zahlungspflichtig bestellen|jetzt kaufen|jetzt bezahlen|kostenpflichtig bestellen',
    'payer|passer (?:la|ma) commande|acheter maintenant',
    'pagar|comprar ahora|realizar pedido',
    'thanh toán|đặt hàng|mua ngay|chuyển tiền',
  ].join('|'),
);
/** Only at the start: "Send", not "How to send a parcel". */
const FIRST = starts(
  [
    'send|submit|post|publish|tweet',
    '(?:buy|order|purchase)(?! (?:by|history|status|details|guide)(?![\\p{L}]))|donate|subscribe|unsubscribe|transfer|withdraw',
    'delete|erase|destroy|deactivate|confirm|sign and',
    'remove (?:account|member|user|project|repository|site|domain)',
    'start (?:my |your )?(?:free )?(?:trial|membership|subscription)',
    'senden|absenden|veröffentlichen|löschen|bestellen|kaufen|bezahlen|bestätigen',
    'envoyer|publier|supprimer|commander|acheter|confirmer',
    'enviar|publicar|eliminar|borrar|comprar|confirmar',
    'gửi|đăng|xóa|xoá|mua|xác nhận',
  ].join('|'),
);
/** On a link these mostly lead to a page about it. */
const LINK_FIRST = starts('delete|unsubscribe|deactivate|confirm|erase|xóa|xoá|löschen|supprimer');
const ANSWER = starts(
  'reply|comment|antworten|kommentieren|répondre|commenter|responder|comentar|trả lời|bình luận',
);
const WRITES = words(
  'message|comment|reply|post|tweet|nachricht|kommentar|commentaire|mensaje|comentario|respuesta|tin nhắn|bình luận|trả lời',
);
const SEARCH = words('search|find|filter|suche|suchen|recherche|rechercher|buscar|tìm|tìm kiếm');

/** Longer than this it is a whole card or a paragraph, not the words on a button. */
const NAME_CHARS = 80;

/** What the owner is asked, or null when it is an ordinary press. */
export function seriousPress(f: PressFacts): 'press' | 'send' | null {
  const names = f.names.filter((n) => n.length <= NAME_CHARS);
  if (f.submits && f.form?.card) return 'press';
  for (const name of names) {
    if (f.link ? LINK_FIRST.test(name) : ANYWHERE.test(name)) return 'press';
    if (f.link || !FIRST.test(name)) continue;
    // "Submit" on a form that only looks something up.
    if (/^submit$/i.test(name) && f.form && !f.form.post) continue;
    return 'press';
  }
  if (!f.link && f.form?.written && names.some((n) => ANSWER.test(n))) return 'press';
  return f.writes && WRITES.test(f.writes) && !SEARCH.test(f.writes) ? 'send' : null;
}

/** Runs on an element, in a world of its own inside the page. `how`: "click", "at" (exactly this
 *  element, found by position), "Enter" or "Space". */
export const PRESS_FACTS = `function (how) {
  const above = (el) => el.parentElement || (el.getRootNode() || {}).host || null;
  const up = (el, what) => { for (let n = el; n; n = above(n)) if (n.matches(what)) return n; return null; };
  const line = (t) => String(t || '').replace(/\\s+/g, ' ').trim();
  const names = (el) => {
    if (!el) return [];
    const by = (el.getAttribute('aria-labelledby') || '').split(/\\s+/).filter(Boolean)
      .map((id) => (el.getRootNode().getElementById?.(id) || {}).textContent).join(' ');
    const button = el.tagName === 'INPUT' && /^(submit|button|image|reset)$/.test(el.type);
    const picture = el.querySelector && el.querySelector('img[alt],svg title');
    return [...new Set([el.innerText, button ? el.value || (el.type === 'submit' ? 'Submit' : '') : '', el.getAttribute('aria-label'), by,
      el.getAttribute('title'), el.getAttribute('alt'), picture && (picture.alt || picture.textContent)]
      .map(line).filter(Boolean))].slice(0, 6).map((n) => n.slice(0, 200));
  };
  let el = this;
  if (how === 'click') {
    const box = el.getBoundingClientRect();
    const hit = el.getRootNode().elementFromPoint?.(box.x + box.width / 2, box.y + box.height / 2);
    if (hit && el.contains(hit)) el = hit;
  }
  const isButton = (e) => e.tagName === 'BUTTON' || (e.tagName === 'INPUT' && /^(submit|button|image|reset|file|color)$/.test(e.type));
  const field = el.isContentEditable || el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !isButton(el));
  let target = null, form = null, submits = false, writes = '', drawn;
  if (how === 'click' || how === 'at' || !field) {
    let control = up(el, 'button,a,summary,input,select,[role=button],[role=link],[role=menuitem],[role=tab],[role=checkbox],[role=switch]');
    if (!control && how === 'at') control = (up(el, 'label') || {}).control || null;
    target = control || el;
    // Only words of its own count: those of a box around other things say nothing about this place.
    if (how === 'at') drawn = control ? !names(control).length : !field && ![...el.childNodes].some((n) => n.nodeType === 3 && line(n.data));
    form = target.form || null;
    submits = !!form && isButton(target) && /^(submit|image)$/.test(target.type);
  } else if (how === 'Space') return null;
  else {
    form = el.form || (up(el, 'form'));
    if (form && el.tagName === 'INPUT') {
      submits = true;
      target = [...form.elements].find((e) => isButton(e) && /^(submit|image)$/.test(e.type)) || null;
      if (target && target.disabled) submits = false;
    }
    const labels = [...(el.labels || [])].map((l) => l.textContent);
    writes = line([el.getAttribute('aria-label'), el.getAttribute('placeholder'), el.getAttribute('aria-placeholder'),
      el.getAttribute('data-placeholder'), el.getAttribute('title'), ...labels, el.name].filter(Boolean).join(' ')).slice(0, 200);
  }
  const link = !!target && target.tagName === 'A' && /^https?:/.test(target.href || '')
    && target.getAttribute('role') !== 'button' && target.href.split('#')[0] !== location.href.split('#')[0];
  const of = (e, name) => Element.prototype.getAttribute.call(e, name);
  return {
    names: names(target), link, submits, writes,
    form: form && {
      to: (submits && target && of(target, 'formaction')) || of(form, 'action') || '',
      post: /post/i.test((submits && target && of(target, 'formmethod')) || of(form, 'method') || ''),
      card: !!form.querySelector('[autocomplete*="cc-number"],[autocomplete*="cc-csc"]'),
      written: [...form.querySelectorAll('textarea,[contenteditable]')].some((e) => line(e.value || e.textContent)),
    },
    host: location.host, url: location.href.split('#')[0], drawn,
  };
}`;

/** Where websites ask for proof of a person. That is the owner's to give, never a bot's. */
export function isPersonCheck(url: string): boolean {
  if (!URL.canParse(url)) return false;
  const { hostname, pathname } = new URL(url);
  return (
    /captcha/.test(hostname) ||
    /(^|\.)(challenges\.cloudflare\.com|arkoselabs\.com|geetest\.com|geevisit\.com)$/.test(
      hostname,
    ) ||
    (/(^|\.)google\.[a-z.]+$/.test(hostname) && pathname.startsWith('/recaptcha/'))
  );
}
/** The same for one that is part of the page itself. Runs on an element, like PRESS_FACTS. A form around it
 *  does not count, nor a button that only starts an unseen check. */
export const PERSON_CHECK = `function () {
  const get = (e, name) => String(Element.prototype.getAttribute.call(e, name) || '');
  const own = this.tagName === 'LABEL' && this.control ? this.control : this;
  if (/^(INPUT|IMG|CANVAS)$/.test(own.tagName) && !/^(submit|button|hidden)$/.test(own.type || '')
    && ['id', 'name', 'class', 'alt', 'src', 'placeholder', 'aria-label'].some((n) => /captcha/i.test(get(own, n)))) return true;
  for (let n = this; n; n = n.parentElement || (n.getRootNode() || {}).host)
    if (/^AWSWAF-CAPTCHA$/.test(n.tagName) || get(n, 'id') === 'px-captcha' || /(^|\\s)geetest_/.test(get(n, 'class'))) return true;
  return false;
}`;
