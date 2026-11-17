import type { ReactNode } from 'react';

/**
 * One shape for "there is nothing here yet": an optional icon, one sentence, and
 * at most one thing to do about it. The conversation list drew this by hand and
 * contacts and requests each drew a bare `<li>`; this is the one place that
 * decides the spacing and the weight.
 *
 * `message` is the claim about the data, already translated. `action` is a
 * control (a `Button`, a link) the caller builds — this component owns no
 * navigation and no wording.
 */
export interface EmptyStateProps {
  readonly message: string;
  readonly icon?: ReactNode;
  readonly action?: ReactNode;
  /**
   * `page` is a whole pane's worth of centred space; `row` is the single quiet
   * `<li>` that sits inside a `CardList` that has no rows.
   */
  readonly variant?: 'page' | 'row';
}

export function EmptyState({ message, icon, action, variant = 'page' }: EmptyStateProps) {
  if (variant === 'row') {
    return <li className="px-4 py-3 text-sm text-text-muted">{message}</li>;
  }
  return (
    <div className="flex flex-col items-center gap-3 px-pane-x py-10 text-center">
      {icon !== undefined && (
        <span
          aria-hidden="true"
          className="flex h-14 w-14 items-center justify-center rounded-pill bg-accent-soft text-accent"
        >
          {icon}
        </span>
      )}
      <p className="text-sm text-text-muted">{message}</p>
      {action}
    </div>
  );
}
