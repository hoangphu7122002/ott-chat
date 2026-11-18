import type { ReactNode } from 'react';

/**
 * One shape for "there is nothing here yet": a small drawing (or an icon), one
 * sentence, and at most one thing to do about it. The conversation list, contacts
 * and requests each drew this by hand; this is the one place that decides the
 * spacing and the weight.
 *
 * `message` is the claim about the data, already translated. `action` is a
 * control (a `Button`, a link) the caller builds — this component owns no
 * navigation and no wording.
 *
 * The drawings are inline SVG on purpose (no image request, nothing to 404) and
 * two-tone by construction: a soft brand wash (`accent-soft`) behind a brand
 * stroke (`accent-fg`). Both are theme tokens, so the same drawing is light
 * blue on white and deep blue on near-black without a second asset.
 *
 * Decorative (`aria-hidden`): the line under it is the content.
 */
export type EmptyIllustration = 'chats' | 'contacts' | 'requests';

const wash = 'fill-accent-soft';
const ink = 'stroke-accent-fg';

function Drawing({ kind }: { readonly kind: EmptyIllustration }) {
  const common = { fill: 'none', strokeWidth: 2.2, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
  return (
    <svg viewBox="0 0 120 96" aria-hidden="true" className="h-24 w-[7.5rem]">
      {kind === 'chats' && (
        <>
          <path
            className={wash}
            d="M16 22a10 10 0 0 1 10-10h46a10 10 0 0 1 10 10v26a10 10 0 0 1-10 10H44L28 72V58h-2a10 10 0 0 1-10-10V22Z"
          />
          <path
            className={`${wash} ${ink}`}
            {...common}
            d="M44 40a10 10 0 0 1 10-10h42a10 10 0 0 1 10 10v26a10 10 0 0 1-10 10h-4v14L78 76H54a10 10 0 0 1-10-10V40Z"
          />
          <path className={ink} {...common} d="M62 53h.01M75 53h.01M88 53h.01" strokeWidth={4.4} />
        </>
      )}
      {kind === 'contacts' && (
        <>
          <circle className={wash} cx="82" cy="34" r="15" />
          <path className={wash} d="M54 80c0-15 12-26 28-26s28 11 28 26v4H54v-4Z" />
          <circle className={`${wash} ${ink}`} {...common} cx="44" cy="38" r="14" />
          <path className={`${wash} ${ink}`} {...common} d="M16 84c0-15 12-26 28-26s28 11 28 26" />
        </>
      )}
      {kind === 'requests' && (
        <>
          <rect className={wash} x="14" y="20" width="92" height="60" rx="10" />
          <rect className={`${wash} ${ink}`} {...common} x="20" y="16" width="80" height="56" rx="9" />
          <path className={ink} {...common} d="m26 28 34 24 34-24" />
        </>
      )}
    </svg>
  );
}

export interface EmptyStateProps {
  readonly message: string;
  /** A second, quieter line under the message; turns the message into a title. */
  readonly hint?: string;
  /** One of the two-tone drawings. Wins over `icon` when both are given. */
  readonly illustration?: EmptyIllustration;
  /** A custom glyph, drawn in a soft brand disc, for a screen that has no drawing. */
  readonly icon?: ReactNode;
  readonly action?: ReactNode;
  /** Inside a card row rather than owning a screen: less vertical air. */
  readonly compact?: boolean;
  /**
   * `page` is a whole pane's worth of centred space; `row` is the single quiet
   * `<li>` that sits inside a `CardList` that has no rows.
   */
  readonly variant?: 'page' | 'row';
}

export function EmptyState({
  message,
  hint,
  illustration,
  icon,
  action,
  compact = false,
  variant = 'page',
}: EmptyStateProps) {
  if (variant === 'row') {
    return <li className="px-4 py-3 text-sm text-text-muted">{message}</li>;
  }
  return (
    <div className={`flex flex-col items-center gap-3 px-pane-x text-center ${compact ? 'py-6' : 'py-10'}`}>
      {illustration !== undefined ? (
        <Drawing kind={illustration} />
      ) : (
        icon !== undefined && (
          <span
            aria-hidden="true"
            className="flex h-14 w-14 items-center justify-center rounded-pill bg-accent-soft text-accent-fg"
          >
            {icon}
          </span>
        )
      )}
      <p
        className={`max-w-xs ${hint === undefined ? 'text-sm text-text-secondary' : 'text-base font-semibold text-text-primary'}`}
      >
        {message}
      </p>
      {hint !== undefined && <p className="-mt-1 max-w-xs text-sm text-text-secondary">{hint}</p>}
      {action}
    </div>
  );
}
