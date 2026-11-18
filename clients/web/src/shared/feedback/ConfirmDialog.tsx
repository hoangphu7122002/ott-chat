import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';
import { useI18n } from '@web/shared/i18n';

export interface ConfirmDialogProps {
  /** Names the object: "Chặn Huy?", never "Bạn có chắc không?". */
  readonly title: string;
  /** What will happen, and what will not. */
  readonly body?: string | undefined;
  /** A verb plus the object where it fits ("Chặn Huy", "Xóa ảnh") — never "OK". */
  readonly confirmLabel: string;
  readonly cancelLabel: string;
  /** `danger` paints the confirm button red; it does not change which button has focus. */
  readonly tone?: 'danger' | 'primary';
  /** True while the confirmed action runs. The dialog stays open and the button says so. */
  readonly pending?: boolean;
  /** Shown inside the dialog, so a failure is read where the person is looking. */
  readonly error?: string | null | undefined;
  /**
   * Where focus goes if the control that opened the dialog is gone by the time
   * it closes (a block turns "Chặn" into "Bỏ chặn"; removing a photo removes
   * its own button). Without it focus falls back to the page body.
   */
  readonly fallbackFocus?: () => HTMLElement | null;
  /** Extra content between the body and the buttons (a field the confirm depends on). */
  readonly children?: ReactNode;
  /** True keeps the confirm button inert (`aria-disabled`) until a condition holds. */
  readonly confirmBlocked?: boolean;
  /** `data-testid`s for the dialog, its confirm button and its error line. */
  readonly testIds?: { readonly dialog?: string; readonly confirm?: string; readonly error?: string };
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

/**
 * A confirmation for an action that cannot be taken back (block, leave a group,
 * remove a photo). Reversible actions use `useUndoToast` instead — a dialog is
 * the more expensive interruption and should be kept for what has no undo.
 *
 * ### Accessibility
 * A native `<dialog>` opened with `showModal()` and `role="alertdialog"`:
 * - **focus trap and inert page**: supplied by the browser for a modal dialog;
 * - **initial focus is Cancel**, the least destructive control, so an Enter
 *   pressed by habit does not confirm;
 * - **focus returns** to whatever had it when the dialog opened (restored
 *   explicitly: engines differ, and the opener is a plain button), or to
 *   `fallbackFocus` when that control no longer exists;
 * - Escape and a click on the backdrop cancel, unless the action is running;
 * - the title and body name the dialog (`aria-labelledby` / `aria-describedby`);
 * - the confirm button is not `disabled` while pending — it keeps focus, says
 *   `Đang xử lý…`, and ignores further clicks (`aria-disabled`), so a screen
 *   reader does not lose its place.
 *
 * Mounting it opens it; unmount it to close it (same contract as `Sheet`).
 */
export function ConfirmDialog({
  title,
  body,
  confirmLabel,
  cancelLabel,
  tone = 'danger',
  pending = false,
  error = null,
  fallbackFocus,
  children,
  confirmBlocked = false,
  testIds,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const bodyId = useId();
  // The latest handlers, so the open/close effect below can run exactly once.
  const handlers = useRef({ pending, onCancel, fallbackFocus });
  handlers.current = { pending, onCancel, fallbackFocus };

  useEffect(() => {
    const element = dialog.current;
    if (element === null) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!element.open) {
      if (typeof element.showModal === 'function') element.showModal();
      else element.setAttribute('open', '');
    }
    cancelButton.current?.focus();
    return () => {
      if (element.open) {
        if (typeof element.close === 'function') element.close();
        else element.removeAttribute('open');
      }
      // The opener can be gone (a block turns "Chặn" into "Bỏ chặn"); then the
      // caller's fallback, and failing that the browser's own.
      if (opener?.isConnected === true) opener.focus();
      else handlers.current.fallbackFocus?.()?.focus();
    };
  }, []);

  const confirmClass =
    tone === 'danger'
      ? 'bg-danger text-accent-contrast hover:opacity-90'
      : 'bg-accent text-accent-contrast hover:bg-accent-strong';

  return (
    <dialog
      ref={dialog}
      role="alertdialog"
      data-testid={testIds?.dialog}
      aria-labelledby={titleId}
      aria-describedby={body === undefined ? undefined : bodyId}
      onCancel={(event) => {
        // Escape. Always handled here, so the page behind never sees a half-closed dialog.
        event.preventDefault();
        if (!handlers.current.pending) handlers.current.onCancel();
      }}
      onClick={(event) => {
        // The dialog element itself is the backdrop area; its content is the inner div.
        if (event.target === event.currentTarget && !handlers.current.pending) handlers.current.onCancel();
      }}
      className="m-auto w-[min(26rem,calc(100%-2rem))] max-w-none rounded-panel bg-panel-bg p-0 text-text-primary shadow-popover backdrop:bg-black/40"
    >
      <div className="space-y-4 p-5 text-left">
        <h2 id={titleId} className="break-words text-base font-semibold text-text-primary">
          {title}
        </h2>
        {body !== undefined && (
          <p id={bodyId} className="text-sm leading-vn text-text-secondary">
            {body}
          </p>
        )}
        {children}
        {error !== null && error !== undefined && (
          <p role="alert" data-testid={testIds?.error} className="text-sm font-medium text-danger">
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <button
            ref={cancelButton}
            type="button"
            onClick={onCancel}
            disabled={pending}
            className="tap-target rounded-field border border-hairline px-4 text-sm font-semibold text-text-primary transition-colors hover:bg-surface-hover disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            data-testid={testIds?.confirm}
            aria-disabled={pending || confirmBlocked}
            onClick={() => {
              if (!pending && !confirmBlocked) onConfirm();
            }}
            className={`tap-target rounded-field px-4 text-sm font-semibold transition-colors aria-disabled:cursor-wait aria-disabled:opacity-60 ${confirmClass}`}
          >
            {pending ? t('feedback.working') : confirmLabel}
          </button>
        </div>
      </div>
    </dialog>
  );
}
