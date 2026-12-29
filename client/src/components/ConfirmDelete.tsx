import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { TrashIcon } from './icons';
import { useShortcutProps, useShortcutTitle, type ShortcutId } from '../shortcuts';

/**
 * Standard destructive action: a danger button that opens a confirmation dialog naming what will
 * happen ("Delete card PM-1?"), with Cancel (focused) and a red confirm button. Pass `text` for a
 * labelled button; without it the button is icon-only and `label` is its tooltip/accessible name.
 * Other consequential actions (merging a pull request) reuse it with `tone="primary"` and their
 * own `icon` (null for none), so every confirmation in the app looks and behaves the same.
 */
export function ConfirmDelete({
  label,
  text,
  heading,
  message,
  confirmLabel = 'Delete',
  onConfirm,
  tone = 'danger',
  icon,
  small,
  disabled,
  shortcut,
  hideTrigger = false,
  onDismiss,
  open = false,
}: {
  /** The keyboard shortcut that opens this confirmation (PM-244): shown in the tooltip only. */
  shortcut?: ShortcutId;
  label: string;
  text?: string;
  heading: string;
  message: string;
  confirmLabel?: string;
  onConfirm: () => void | Promise<void>;
  /** primary: an accent button and confirm, for actions that aren't deletions (merge). */
  tone?: 'danger' | 'primary';
  /** Replaces the trash icon; null shows none. */
  icon?: ReactNode;
  small?: boolean;
  disabled?: boolean;
  /** For a confirmation opened from an action menu rather than its own visible button. */
  hideTrigger?: boolean;
  onDismiss?: () => void;
  open?: boolean;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const headingId = useId();
  const keys = useShortcutProps(shortcut);
  const title = useShortcutTitle(shortcut, label);
  useEffect(() => {
    if (open && !dialogRef.current?.open) {
      dialogRef.current?.showModal();
      cancelRef.current?.focus();
    }
  }, [open]);

  async function confirm() {
    setBusy(true);
    setError('');
    try {
      await onConfirm();
      dialogRef.current?.close();
    } catch (e) {
      // It stays open and says why, or it would look as if it had worked.
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        style={hideTrigger ? { display: 'none' } : undefined}
        className={`btn ${tone === 'primary' ? 'btn-primary' : 'btn-danger'}${text ? '' : ' btn-icon'}${small ? ' btn-sm' : ''}`}
        disabled={disabled}
        title={title}
        aria-label={text ? undefined : label}
        {...keys}
        onClick={() => {
          dialogRef.current?.showModal();
          cancelRef.current?.focus();
        }}
      >
        {icon === undefined ? <TrashIcon size={15} /> : icon}
        {text}
      </button>
      <dialog
        ref={dialogRef}
        className="confirm-dialog"
        aria-labelledby={headingId}
        // React passes a nested dialog's close up the component tree: cancelling here must not
        // also close a dialog this one was opened from (e.g. the card dialog).
        onClose={(e) => {
          e.stopPropagation();
          setError('');
          onDismiss?.();
        }}
      >
        <div className="dialog-body">
          <h2 id={headingId}>{heading}</h2>
          <p>{message}</p>
          {error && (
            <div className="error-banner" role="alert">
              {error}
            </div>
          )}
        </div>
        <div className="dialog-footer">
          <span />
          <div className="actions">
            <button
              ref={cancelRef}
              type="button"
              className="btn"
              onClick={() => dialogRef.current?.close()}
            >
              Cancel
            </button>
            <button
              type="button"
              className={`btn ${tone === 'primary' ? 'btn-primary' : 'btn-danger-solid'}`}
              disabled={busy}
              onClick={confirm}
            >
              {busy ? 'Working…' : confirmLabel}
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
