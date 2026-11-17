import { useEffect } from 'react';
import { useI18n } from '@admin/shared/i18n';

export interface UndoToastProps {
  readonly message: string;
  readonly onUndo: () => void;
  readonly onDismiss: () => void;
  readonly durationMs?: number;
}

export const UNDO_TOAST_MS = 8000;

/**
 * "Done. Undo" for an action that can be taken back. A polite live region, so
 * the outcome is announced without stealing focus; it dismisses itself after
 * `durationMs`. Mounted only while there is something to undo.
 */
export function UndoToast({ message, onUndo, onDismiss, durationMs = UNDO_TOAST_MS }: UndoToastProps) {
  const { t } = useI18n();

  useEffect(() => {
    const timer = setTimeout(onDismiss, durationMs);
    return () => clearTimeout(timer);
  }, [message, durationMs, onDismiss]);

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-1/2 z-10 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3 rounded-panel bg-text-primary px-4 py-2 text-sm text-text-on-accent shadow-popover"
    >
      <span className="min-w-0">{message}</span>
      <button
        type="button"
        onClick={onUndo}
        className="rounded-field px-2 py-1 font-semibold underline hover:bg-white/10 pointer-coarse:min-h-tap"
      >
        {t('moderation.undo')}
      </button>
    </div>
  );
}
