import type { ReactNode } from 'react';

export type EmptyKind =
  /** Nothing exists yet. */
  | 'empty'
  /** Rows exist but the filters hide them all; offer to clear. */
  | 'filtered'
  /** The request failed; offer to retry. */
  | 'error';

export interface EmptyStateProps {
  readonly kind: EmptyKind;
  readonly message: string;
  /** The button for this state: "Clear filters" for `filtered`, "Try again" for `error`. */
  readonly action?: { readonly label: string; readonly onClick: () => void };
  readonly children?: ReactNode;
}

/**
 * The three reasons a list is blank, kept apart because each asks the reader to
 * do something different: wait or move on (`empty`), loosen the filters
 * (`filtered`), or try again (`error`, announced as an alert).
 */
export function EmptyState({ kind, message, action, children }: EmptyStateProps) {
  return (
    <section
      data-empty-kind={kind}
      role={kind === 'error' ? 'alert' : 'status'}
      className="rounded-panel border border-hairline bg-panel-bg px-4 py-8 text-center"
    >
      <p className={`text-sm ${kind === 'error' ? 'text-danger' : 'text-text-secondary'}`}>{message}</p>
      {children}
      {action !== undefined && (
        <button
          type="button"
          onClick={action.onClick}
          className="mt-3 rounded-field border border-hairline px-4 py-1.5 text-sm font-medium hover:bg-surface-hover pointer-coarse:min-h-tap"
        >
          {action.label}
        </button>
      )}
    </section>
  );
}
