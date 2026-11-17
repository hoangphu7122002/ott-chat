import type { InputHTMLAttributes, ReactNode, Ref } from 'react';

export interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'className'> {
  readonly id: string;
  readonly label: string;
  /** Shown under the field and tied to it with `aria-describedby`; also sets `aria-invalid`. */
  readonly error?: string | undefined;
  /** A requirement stated before the person gets it wrong (WCAG 3.3.2). */
  readonly hint?: string | undefined;
  /** Inside the field's box, at the end (the show/hide password button). */
  readonly trailing?: ReactNode;
  readonly inputRef?: Ref<HTMLInputElement>;
}

/** 16px text on the inputs, not 14: below 16 iOS Safari zooms the page on focus. */
const BASE =
  'block h-tap w-full rounded-field border bg-panel-bg px-4 text-base text-text-primary placeholder:text-text-muted';

/**
 * A labelled text field whose error sits **next to it** (WCAG 3.3.1) and is
 * wired to it: `aria-invalid` plus `aria-describedby` pointing at the message
 * and the hint.
 *
 * The `<label>` is a sibling of the input (`htmlFor`), not a wrapper: anything
 * else inside a label — an error, a button — joins the input's accessible name,
 * and `tests/e2e/support/fixtures.ts` finds these inputs by exactly that name
 * (`getByLabel('Email')`).
 *
 * The error message is deliberately not a live region: the form's error
 * summary is what announces, once, and takes focus. Several live regions
 * changing at once is how an error is read three times or not at all.
 */
export function TextField({ id, label, error, hint, trailing, inputRef, ...input }: TextFieldProps) {
  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;
  const describedBy = [hint !== undefined ? hintId : null, error !== undefined ? errorId : null]
    .filter((value): value is string => value !== null)
    .join(' ');

  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-text-secondary">
        {label}
      </label>
      <div className="relative mt-1.5">
        <input
          {...input}
          ref={inputRef}
          id={id}
          aria-invalid={error !== undefined ? true : undefined}
          aria-describedby={describedBy === '' ? undefined : describedBy}
          className={`${BASE} ${error !== undefined ? 'border-danger' : 'border-hairline'} ${trailing !== undefined ? 'pr-20' : ''}`}
        />
        {trailing}
      </div>
      {hint !== undefined && (
        <p id={hintId} className="mt-1.5 text-xs text-text-muted">
          {hint}
        </p>
      )}
      {error !== undefined && (
        <p id={errorId} className="mt-1.5 text-sm font-medium text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
