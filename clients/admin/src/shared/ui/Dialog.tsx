import { useEffect, useId, useRef } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { FOCUSABLE_SELECTOR, nextFocusIndex } from './focusTrap';

export interface DialogProps {
  readonly title: ReactNode;
  readonly onClose: () => void;
  /** While something is in flight Escape does nothing, so the outcome is never abandoned half-way. */
  readonly busy?: boolean;
  readonly children: ReactNode;
}

/**
 * The one modal (accounts lock/unlock, moderation reject).
 *
 * - `role="dialog"`, `aria-modal`, `aria-labelledby` the visible heading.
 * - Focus moves in on open (first focusable control), Tab and Shift+Tab wrap
 *   inside, Escape closes, and on close focus returns to whatever had it before
 *   (the button that opened the dialog).
 * - Keystrokes inside never reach the page's own shortcuts: the key handler is
 *   on the dialog and stops propagation of the keys it owns.
 */
export function Dialog({ title, onClose, busy = false, children }: DialogProps) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const first = panel.current?.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
    (first ?? panel.current)?.focus();
    return () => {
      // The opener may have been re-rendered away while the dialog was open.
      if (opener !== null && opener.isConnected) opener.focus();
    };
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      if (!busy) onClose();
      return;
    }
    if (event.key !== 'Tab' || panel.current === null) return;
    const items = Array.from(panel.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
    const target = nextFocusIndex(
      items.length,
      items.indexOf(document.activeElement as HTMLElement),
      event.shiftKey,
    );
    event.preventDefault();
    (items[target] ?? panel.current).focus();
  };

  return (
    <div className="fixed inset-0 z-20 flex items-end justify-center bg-black/40 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:items-center">
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className="max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-panel bg-panel-bg p-5 shadow-panel outline-none"
      >
        <h2 id={titleId} className="text-base font-semibold">
          {title}
        </h2>
        {children}
      </div>
    </div>
  );
}
