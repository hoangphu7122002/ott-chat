import type { ReactNode } from 'react';

/**
 * An empty list, said properly: a small two-tone drawing, one line, and — when
 * there is something to do about it — the one button that does it.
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
          <path className={ink} {...common} d="M84 70h16M92 62v16" />
        </>
      )}
    </svg>
  );
}

export function EmptyState({
  illustration,
  children,
  action,
  compact = false,
}: {
  readonly illustration: EmptyIllustration;
  /** The one line. */
  readonly children: ReactNode;
  /** The one button or link, if there is something to do. */
  readonly action?: ReactNode;
  /** Inside a card row rather than owning a screen. */
  readonly compact?: boolean;
}) {
  return (
    <div className={`flex flex-col items-center gap-3 px-pane-x text-center ${compact ? 'py-6' : 'py-10'}`}>
      <Drawing kind={illustration} />
      <p className="max-w-xs text-sm text-text-secondary">{children}</p>
      {action}
    </div>
  );
}

/** The primary button a call to action wears: brand fill, 44px, one per screen. */
export const emptyActionClass =
  'flex min-h-tap items-center rounded-field bg-accent px-5 text-sm font-semibold text-accent-contrast hover:bg-accent-strong';
