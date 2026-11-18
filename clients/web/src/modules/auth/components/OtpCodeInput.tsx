import { useState } from 'react';
import type { ChangeEvent, Ref } from 'react';
import { OTP_CODE_LENGTH, sanitiseOtpInput } from '@web/modules/auth/model/rules';

export interface OtpCodeInputProps {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  /** Always digits only, at most six — whatever was typed, pasted or autofilled. */
  readonly onChange: (value: string) => void;
  /** The sixth digit just arrived (typing, paste or autofill). Not called for a shorter value. */
  readonly onComplete?: (value: string) => void;
  readonly error?: string | undefined;
  /** The last attempt was refused (wrong or expired): the slots turn red; the sentence is the page's alert. */
  readonly invalid?: boolean;
  readonly hint?: string | undefined;
  /** While the code is being checked: the value stays, the field stops taking input. */
  readonly busy?: boolean;
  readonly inputRef?: Ref<HTMLInputElement>;
}

/**
 * One real `<input>` drawn as six slots (research: `findings_otp_ux.md`).
 *
 * Six one-character inputs break what a code field has to do: the browser
 * cannot autofill or paste one code across them, and a screen reader hears
 * "text field 1 of 6". So there is **one** field — `type="text"` (a number
 * input drops a leading zero), `inputMode="numeric"` (digit keypad),
 * `autoComplete="one-time-code"` (iOS offers the code from Mail / Messages) —
 * laid transparently over six `aria-hidden` slots that only *show* it. The
 * label, hint and error belong to the one field, so it is announced once.
 *
 * - **Paste and autofill work** (WCAG 3.3.8): `"123 456"` becomes `"123456"`;
 *   there is deliberately no `maxlength`, which would cut `"123 456"` to
 *   `"123 45"` before it can be cleaned.
 * - **`onComplete` fires whenever the value becomes a *different* six
 *   digits** — typed, pasted, autofilled, or a new code over a wrong one — which
 *   is what lets the page submit by itself.
 * - The slots take the field's focus ring and error colour, so keyboard and
 *   error states read without relying on colour alone (the error text is below).
 */
export function OtpCodeInput({
  id,
  label,
  value,
  onChange,
  onComplete,
  error,
  invalid = false,
  hint,
  busy = false,
  inputRef,
}: OtpCodeInputProps) {
  const [focused, setFocused] = useState(false);
  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;
  const describedBy = [hint !== undefined ? hintId : null, error !== undefined ? errorId : null]
    .filter((part): part is string => part !== null)
    .join(' ');

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const next = sanitiseOtpInput(event.target.value);
    if (next === value) return;
    onChange(next);
    // A full code that *changed* is complete: this includes a new code pasted
    // over a wrong one, which is already six digits long.
    if (next.length === OTP_CODE_LENGTH) onComplete?.(next);
  };

  const activeIndex = Math.min(value.length, OTP_CODE_LENGTH - 1);

  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-text-secondary">
        {label}
      </label>
      <div className="relative mt-1.5">
        <div aria-hidden="true" className="flex gap-1.5 sm:gap-2">
          {Array.from({ length: OTP_CODE_LENGTH }, (_, index) => {
            const digit = value[index];
            const active = focused && index === activeIndex;
            return (
              <div
                key={index}
                className={`relative flex h-12 min-w-0 flex-1 items-center justify-center rounded-panel border bg-panel-bg text-xl font-semibold text-text-primary transition-colors ${
                  error !== undefined || invalid
                    ? 'border-danger'
                    : active
                      ? 'border-accent ring-2 ring-focus-ring'
                      : 'border-hairline'
                } ${busy ? 'opacity-60' : ''}`}
              >
                {digit}
                {active && digit === undefined && <span className="absolute h-5 w-px bg-text-primary" />}
              </div>
            );
          })}
        </div>
        <input
          ref={inputRef}
          id={id}
          name="code"
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="one-time-code"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="go"
          value={value}
          readOnly={busy}
          onChange={handleChange}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          aria-invalid={error !== undefined || invalid ? true : undefined}
          aria-describedby={describedBy === '' ? undefined : describedBy}
          // Transparent, not hidden: it must stay focusable, selectable and the
          // target of every tap. `text-base` keeps iOS from zooming on focus.
          className="absolute inset-0 h-full w-full cursor-text bg-transparent text-base text-transparent caret-transparent opacity-0"
        />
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
