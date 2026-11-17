import type { ButtonHTMLAttributes } from 'react';
import { Spinner } from '@web/shared/ui/Spinner';

/**
 * The one button. Every screen used to carry its own class string
 * (`primaryClass`, `quietClass`, `messageButtonClass`), and they had already
 * drifted: three different hover colours for the same action.
 *
 * Token classes only. `tap-target` is the 44px touch floor, so a button that
 * uses this cannot forget it.
 */
export type ButtonVariant = 'primary' | 'secondary' | 'quiet' | 'accent-text' | 'danger-text';

const VARIANT_CLASS: Record<ButtonVariant, string> = {
  /* The one filled call to action on a row. */
  primary: 'bg-accent text-accent-contrast hover:bg-accent-strong',
  /* The second action beside a primary one: a hairline outline. */
  secondary: 'border border-hairline text-text-primary hover:bg-surface-hover',
  /* A quiet action: text only, grey. */
  quiet: 'text-text-secondary hover:bg-surface-hover',
  /* A text action in the accent colour (Message, Add). */
  'accent-text': 'text-accent hover:bg-accent-soft',
  /* A destructive text action (Remove) — red, never filled. */
  'danger-text': 'text-danger hover:bg-surface-hover',
};

export type ButtonSize = 'md' | 'lg';

const SIZE_CLASS: Record<ButtonSize, string> = {
  /* A control on a row, beside other controls. */
  md: 'px-3',
  /* The one call to action on an otherwise empty screen. */
  lg: 'px-5',
};

/**
 * The class string alone, for a router `<Link>` that has to look like a button
 * and cannot be a `<button>`.
 */
export function buttonClass(variant: ButtonVariant = 'primary', size: ButtonSize = 'md'): string {
  return `tap-target inline-flex shrink-0 items-center justify-center gap-1.5 rounded-field text-sm font-semibold transition-colors disabled:opacity-50 ${SIZE_CLASS[size]} ${VARIANT_CLASS[variant]}`;
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
  /**
   * A request is in flight. Draws a spinner, sets `aria-busy`, and swallows the
   * click — but does **not** set `disabled`, so focus is not thrown out of the
   * button the person just pressed and a screen reader keeps its place.
   */
  readonly loading?: boolean;
}

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  type = 'button',
  className = '',
  onClick,
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      aria-busy={loading || undefined}
      onClick={loading ? undefined : onClick}
      className={`${buttonClass(variant, size)} ${className}`.trim()}
    >
      {loading && <Spinner />}
      {children}
    </button>
  );
}
