/** Puts text on the clipboard. False: the browser did not let it. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Not a secure page: fall back to a hidden field.
    const from = document.activeElement as HTMLElement | null;
    const field = document.createElement('textarea');
    field.value = text;
    field.setAttribute('readonly', '');
    field.style.position = 'fixed';
    field.style.opacity = '0';
    // Behind an open dialog it could not be selected.
    (from?.closest('dialog') ?? document.body).appendChild(field);
    field.focus({ preventScroll: true });
    field.select();
    const ok = document.execCommand('copy');
    field.remove();
    from?.focus({ preventScroll: true });
    return ok;
  }
}
