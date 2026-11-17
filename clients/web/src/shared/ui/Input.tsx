import type { InputHTMLAttributes, ReactNode } from 'react';

/**
 * The one text field: the filled, rounded look the contacts search and the
 * conversation search both drew by hand, at the 44px touch floor (36px under a
 * fine pointer).
 *
 * No `outline-none`: the focus ring is the single `:focus-visible` rule in
 * `styles/index.css`, and a utility here would out-specify it and take the ring
 * off a keyboard user.
 *
 * The caller still supplies the accessible name (`aria-label`, or a wrapping
 * `<label>`); a field without one is a bug this component cannot see.
 */
export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  /** An icon drawn inside the left edge. Decorative; the field is padded to clear it. */
  readonly leading?: ReactNode;
  /** A control drawn inside the right edge (a clear button); the field is padded to clear it. */
  readonly trailing?: ReactNode;
}

export function Input({ leading, trailing, className = '', ...rest }: InputProps) {
  return (
    <span className="relative flex w-full items-center">
      {leading !== undefined && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-3 flex items-center text-text-muted"
        >
          {leading}
        </span>
      )}
      <input
        {...rest}
        className={[
          'h-tap w-full rounded-field border border-hairline bg-surface-hover text-[15px] text-text-primary pointer-fine:h-9',
          'placeholder:text-text-muted focus:bg-panel-bg disabled:opacity-50',
          leading !== undefined ? 'pl-10' : 'pl-4',
          trailing !== undefined ? 'pr-11' : 'pr-4',
          className,
        ].join(' ')}
      />
      {trailing !== undefined && <span className="absolute right-0 flex items-center">{trailing}</span>}
    </span>
  );
}
