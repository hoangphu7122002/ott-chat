import { useState } from 'react';
import { useI18n } from '@web/shared/i18n';
import { TextField } from './TextField';
import type { TextFieldProps } from './TextField';

export interface PasswordFieldProps extends Omit<TextFieldProps, 'type' | 'trailing'> {
  /** Controlled, so two fields (new + confirm) can reveal together. Uncontrolled when omitted. */
  readonly revealed?: boolean;
  readonly onRevealedChange?: (revealed: boolean) => void;
}

/**
 * A password field with a show/hide button (WCAG 3.3.8 accessible
 * authentication: nothing here asks for a memory test or a transcription —
 * paste works, a password manager can fill it, and the person can check what
 * they typed).
 *
 * The button is a real `<button type="button">` at the 44px touch target. Its
 * name is its **text** — `Show` plus a visually hidden `password` — rather than
 * an `aria-label`, for two reasons: the visible word is inside the accessible
 * name (WCAG 2.5.3), and Playwright's `getByLabel('Password')`, which every
 * browser spec uses to find this field, also matches `aria-label`s and would
 * find the button too.
 */
export function PasswordField({ revealed, onRevealedChange, ...field }: PasswordFieldProps) {
  const { t } = useI18n();
  const [own, setOwn] = useState(false);
  const shown = revealed ?? own;
  const toggle = () => {
    if (onRevealedChange !== undefined) onRevealedChange(!shown);
    else setOwn(!shown);
  };

  return (
    <TextField
      {...field}
      type={shown ? 'text' : 'password'}
      // Never autocapitalise or "correct" a password, and never block paste.
      autoCapitalize="none"
      autoCorrect="off"
      spellCheck={false}
      trailing={
        <button
          type="button"
          onClick={toggle}
          aria-controls={field.id}
          className="tap-target absolute inset-y-0 right-0 rounded-field px-3 text-sm font-medium text-text-secondary hover:text-text-primary"
        >
          {shown ? t('auth.hidePassword') : t('auth.showPassword')}
          <span className="sr-only"> {t('auth.passwordToggleSuffix')}</span>
        </button>
      }
    />
  );
}
