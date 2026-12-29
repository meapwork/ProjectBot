/**
 * Escape in a form with something written in it: the first press says so and keeps it, the second
 * closes. One rule for every dialog of the app, so that no form has to think of it.
 */
const ENOUGH = 12;
const FOR_MS = 5000;

type Field = HTMLInputElement | HTMLTextAreaElement;
const written = new WeakMap<HTMLDialogElement, Map<Field, string>>();

const isField = (x: EventTarget | null): x is Field =>
  x instanceof HTMLTextAreaElement ||
  (x instanceof HTMLInputElement && ['text', 'url', 'email', 'password'].includes(x.type));

/** What a field held before the owner wrote in it. */
function onFocus(event: Event) {
  const field = event.target;
  const dialog = isField(field) ? field.closest('dialog') : null;
  if (!dialog) return;
  const before = written.get(dialog) ?? new Map<Field, string>();
  if (!before.has(field as Field)) before.set(field as Field, (field as Field).value);
  written.set(dialog, before);
}

function hasWriting(dialog: HTMLDialogElement): boolean {
  let letters = 0;
  for (const [field, before] of written.get(dialog) ?? [])
    if (field.isConnected && field.value !== before) letters += field.value.trim().length;
  return letters >= ENOUGH;
}

function onCancel(event: Event) {
  const dialog = event.target;
  if (!(dialog instanceof HTMLDialogElement) || event.defaultPrevented) return;
  if (dialog.querySelector(':scope > .keep-writing') || !hasWriting(dialog)) return;
  event.preventDefault();
  const note = document.createElement('p');
  note.className = 'keep-writing';
  note.setAttribute('role', 'alert');
  note.textContent = 'This is not saved yet. Press again to close it';
  dialog.append(note);
  setTimeout(() => note.remove(), FOR_MS);
}

function onClose(event: Event) {
  if (!(event.target instanceof HTMLDialogElement)) return;
  written.delete(event.target);
  event.target.querySelector(':scope > .keep-writing')?.remove();
}

/** These events do not bubble, so they are caught on their way down. */
export function installKeepWriting(): () => void {
  document.addEventListener('focusin', onFocus);
  document.addEventListener('cancel', onCancel, true);
  document.addEventListener('close', onClose, true);
  return () => {
    document.removeEventListener('focusin', onFocus);
    document.removeEventListener('cancel', onCancel, true);
    document.removeEventListener('close', onClose, true);
  };
}
