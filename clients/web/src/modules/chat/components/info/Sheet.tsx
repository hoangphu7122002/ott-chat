import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';

export interface SheetProps {
  readonly title: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
  /** The action row, pinned under the scrolling body. */
  readonly footer?: ReactNode;
}

/**
 * A modal for the group flows (new group, add members, rename, confirmations).
 * A native `<dialog>` opened with `showModal()`: the browser supplies the
 * focus trap, the inert page behind it and Escape to close, so none of it is
 * rebuilt here. Full screen below 768px, a centred card above.
 */
export function Sheet({ title, onClose, children, footer }: SheetProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (dialog !== null && !dialog.open) dialog.showModal();
    return () => {
      if (dialog?.open === true) dialog.close();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      className="m-0 h-full max-h-none w-full max-w-none bg-panel-bg p-0 text-text-primary backdrop:bg-black/40 panes:m-auto panes:h-auto panes:max-h-[min(40rem,90dvh)] panes:w-[26rem] panes:rounded-panel panes:shadow-popover"
    >
      <div className="flex h-full max-h-[inherit] flex-col">
        <header className="flex h-header shrink-0 items-center border-b border-hairline px-pane-x">
          <h2 id={titleId} className="ellipsis text-base font-semibold">
            {title}
          </h2>
        </header>
        <div className="scroll-pane flex-1 px-pane-x py-3">{children}</div>
        {footer !== undefined && (
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-hairline px-pane-x py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            {footer}
          </div>
        )}
      </div>
    </dialog>
  );
}

/** The two button weights every sheet uses. */
export const primaryButton =
  'flex min-h-tap items-center justify-center rounded-field bg-accent px-5 text-sm font-semibold text-accent-contrast hover:bg-accent-strong disabled:opacity-50';
export const secondaryButton =
  'flex min-h-tap items-center justify-center rounded-field px-4 text-sm font-semibold text-text-secondary hover:bg-surface-hover disabled:opacity-50';
export const dangerButton =
  'flex min-h-tap items-center justify-center rounded-field bg-danger-solid px-5 text-sm font-semibold text-accent-contrast hover:opacity-90 disabled:opacity-50';
