import { useCallback, useEffect, useReducer, useState } from 'react';
import type { ReactNode } from 'react';
import { useI18n } from '@web/shared/i18n';
import { EMPTY_TOASTS, toastReducer } from './toast-model';
import type { Toast } from './toast-model';

export interface ShowUndoToast {
  /** "Đã hủy lời mời" — what happened, in the past tense. */
  readonly message: string;
  /** Reverses it. The toast closes itself after this runs. */
  readonly onUndo: () => void;
  /** Defaults to the catalogue's "Hoàn tác". */
  readonly undoLabel?: string;
  readonly durationMs?: number;
}

/**
 * The toast and the one function that raises it. The caller renders
 * `toastNode` once, near the end of its own tree:
 *
 * ```tsx
 * const undo = useUndoToast();
 * undo.show({ message: t('people.requestCancelled'), onUndo: resend });
 * return <>{…}{undo.toastNode}</>;
 * ```
 *
 * Page-local on purpose: a toast is raised by one screen about one action, and
 * a global provider would be another thing to mount in `App.tsx`. It clears
 * with its screen, which is right for "undo" — the action it reverses belongs
 * to that screen too.
 */
export function useUndoToast(): {
  readonly show: (toast: ShowUndoToast) => void;
  readonly clear: () => void;
  readonly toastNode: ReactNode;
} {
  const { t } = useI18n();
  const [state, dispatch] = useReducer(toastReducer, EMPTY_TOASTS);

  const show = useCallback(
    (toast: ShowUndoToast) => {
      dispatch({
        type: 'show',
        message: toast.message,
        onUndo: toast.onUndo,
        undoLabel: toast.undoLabel ?? t('feedback.undo'),
        ...(toast.durationMs === undefined ? {} : { durationMs: toast.durationMs }),
      });
    },
    [t],
  );
  const clear = useCallback(() => dispatch({ type: 'clear' }), []);
  const dismiss = useCallback((id: number) => dispatch({ type: 'dismiss', id }), []);

  return { show, clear, toastNode: <UndoToastHost toast={state.current} onDismiss={dismiss} /> };
}

/**
 * The live region is always mounted and only its content comes and goes, so a
 * screen reader announces the message when it arrives instead of missing the
 * insertion of the region itself.
 */
function UndoToastHost({
  toast,
  onDismiss,
}: {
  readonly toast: Toast | null;
  readonly onDismiss: (id: number) => void;
}) {
  const { t } = useI18n();
  // Hover or focus inside pauses the countdown (WCAG 2.2.1): reading the
  // message and finding the button must not race a timer.
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (toast === null || paused) return;
    const timer = setTimeout(() => onDismiss(toast.id), toast.durationMs);
    return () => clearTimeout(timer);
  }, [toast, paused, onDismiss]);

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+5rem)] z-50 flex justify-center px-4 panes:bottom-6"
    >
      {toast !== null && (
        <div
          key={toast.id}
          onPointerEnter={() => setPaused(true)}
          onPointerLeave={() => setPaused(false)}
          onFocus={() => setPaused(true)}
          onBlur={() => setPaused(false)}
          className="pointer-events-auto flex max-w-md items-center gap-1 rounded-panel border border-hairline bg-panel-bg py-1 pl-4 pr-1 text-sm text-text-primary shadow-popover"
        >
          <span className="min-w-0 flex-1 break-words py-2">{toast.message}</span>
          <button
            type="button"
            onClick={() => {
              toast.onUndo();
              onDismiss(toast.id);
            }}
            className="tap-target rounded-field px-3 text-sm font-semibold text-accent hover:bg-accent-soft"
          >
            {toast.undoLabel}
          </button>
          <button
            type="button"
            aria-label={t('feedback.dismiss')}
            onClick={() => onDismiss(toast.id)}
            className="tap-target flex items-center justify-center rounded-field text-text-secondary hover:bg-surface-hover"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              className="h-5 w-5"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
            </svg>
          </button>
        </div>
      )}
    </div>
  );
}
