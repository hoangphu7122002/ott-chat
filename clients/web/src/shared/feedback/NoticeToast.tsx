import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { useI18n } from '@web/shared/i18n';

/**
 * How long a plain notice stays. Shorter than an undo (8 s): there is nothing to
 * reach for, only a sentence to read.
 */
export const NOTICE_TOAST_MS = 5000;

/**
 * A toast with a message and a dismiss button — no action. For something that
 * happened *to* the user rather than *by* them, where there is nothing to undo:
 * "Too many requests, slow down" (E06, FR-11.1).
 *
 * Same shape and same placement as `useUndoToast`, deliberately: the caller
 * renders `toastNode` once, and the live region is always mounted so a screen
 * reader announces the message when it arrives. A second `notify` restarts the
 * timer and replaces the text, so a burst of identical notices is one toast, not
 * a stack.
 */
export function useNoticeToast(): {
  readonly notify: (message: string) => void;
  readonly toastNode: ReactNode;
} {
  const [notice, setNotice] = useState<{ readonly id: number; readonly message: string } | null>(null);

  const notify = useCallback((message: string) => {
    setNotice((current) => ({ id: (current?.id ?? 0) + 1, message }));
  }, []);
  const dismiss = useCallback((id: number) => {
    setNotice((current) => (current?.id === id ? null : current));
  }, []);

  return { notify, toastNode: <NoticeToastHost notice={notice} onDismiss={dismiss} /> };
}

function NoticeToastHost({
  notice,
  onDismiss,
}: {
  readonly notice: { readonly id: number; readonly message: string } | null;
  readonly onDismiss: (id: number) => void;
}) {
  const { t } = useI18n();

  useEffect(() => {
    if (notice === null) return;
    const timer = setTimeout(() => onDismiss(notice.id), NOTICE_TOAST_MS);
    return () => clearTimeout(timer);
  }, [notice, onDismiss]);

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+5rem)] z-50 flex justify-center px-4 panes:bottom-6"
    >
      {notice !== null && (
        <div
          key={notice.id}
          data-testid="notice-toast"
          className="pointer-events-auto flex max-w-md items-center gap-1 rounded-panel border border-hairline bg-panel-bg py-1 pl-4 pr-1 text-sm text-text-primary shadow-popover"
        >
          <span className="min-w-0 flex-1 break-words py-2">{notice.message}</span>
          <button
            type="button"
            aria-label={t('feedback.dismiss')}
            onClick={() => onDismiss(notice.id)}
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
