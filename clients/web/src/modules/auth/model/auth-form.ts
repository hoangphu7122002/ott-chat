import type { MessageKey } from '@web/shared/i18n';
import {
  checkPasswordStrength,
  normaliseDisplayName,
  normaliseEmail,
  normaliseOtpCode,
  passwordViolationKey,
} from './rules';
import type { AuthFormMode } from './rules';

/**
 * Per-field validation and *when* an error is shown, for the sign-in screen.
 *
 * Pure: no JSX, no hooks. `rules.ts` stays the authority on what is valid —
 * this file only asks the same questions one field at a time, so each error
 * can sit next to the field that caused it. `auth-form.test.ts` pins the two
 * together: `validateFields` is empty exactly when the matching
 * `validate*Form` says `ok`.
 *
 * ### When an error appears (reward early, punish late)
 * 1. while someone is still typing their first attempt: nothing — an error
 *    under a half-typed email is noise;
 * 2. when the field loses focus (`blur`) or the form is submitted: the error
 *    appears;
 * 3. from then on it is **live**: it updates on every keystroke and clears the
 *    moment the value is right.
 * A field that was valid when it was left stays quiet until the next blur or
 * submit, so correcting one field never flashes an error on another.
 */

export type AuthField = 'email' | 'password' | 'confirmPassword' | 'displayName' | 'otpCode';

export interface AuthFormValues {
  readonly email: string;
  readonly password: string;
  readonly confirmPassword: string;
  readonly displayName: string;
  readonly otpCode: string;
}

export type FieldErrors = Partial<Readonly<Record<AuthField, MessageKey>>>;

/** The fields a mode shows, in on-screen order. The same order is the summary's order. */
export function fieldsForMode(mode: AuthFormMode): readonly AuthField[] {
  switch (mode) {
    case 'landing':
      return [];
    case 'password':
      return ['email', 'password'];
    case 'register':
      return ['email', 'displayName', 'password', 'confirmPassword'];
    case 'email':
    case 'forgotPassword':
      return ['email'];
    // The address is carried over from the email screen and is not asked again
    // (WCAG 3.3.7 redundant entry), so only the code is a field here.
    case 'code':
      return ['otpCode'];
    case 'name':
      return ['displayName'];
    case 'resetPassword':
      return ['password', 'confirmPassword'];
  }
}

/**
 * What the browser and a password manager are told about each field (WCAG
 * 1.3.5, 3.3.8). `username` on the email field of the password screen is what
 * lets a manager pair it with the password; on the email-first screen it is
 * plain `email`. `new-password` is what makes a manager offer a generated
 * password instead of filling the old one into a reset form.
 */
export function autocompleteFor(mode: AuthFormMode, field: AuthField): string {
  switch (field) {
    case 'email':
      return mode === 'password' || mode === 'register' ? 'username' : 'email';
    case 'password':
      return mode === 'resetPassword' || mode === 'register' ? 'new-password' : 'current-password';
    case 'confirmPassword':
      return 'new-password';
    case 'displayName':
      return 'name';
    case 'otpCode':
      return 'one-time-code';
  }
}

/** Every error the current values have, whether or not it should be shown yet. */
export function validateFields(mode: AuthFormMode, values: AuthFormValues): FieldErrors {
  const errors: { -readonly [K in AuthField]?: MessageKey } = {};

  for (const field of fieldsForMode(mode)) {
    const key = fieldError(mode, field, values);
    if (key !== null) errors[field] = key;
  }
  return errors;
}

function fieldError(mode: AuthFormMode, field: AuthField, values: AuthFormValues): MessageKey | null {
  switch (field) {
    case 'email':
      return normaliseEmail(values.email) === null ? 'auth.error.invalidEmail' : null;
    case 'password': {
      // The password screen never judges strength: an existing password must reach the
      // provider and get the uniform answer (FR-1.2).
      if (mode === 'password') return values.password.length === 0 ? 'auth.error.passwordRequired' : null;
      const violation = checkPasswordStrength(values.password);
      return violation === null ? null : passwordViolationKey(violation);
    }
    case 'confirmPassword':
      return values.confirmPassword === values.password ? null : 'auth.error.passwordMismatch';
    case 'displayName':
      // Optional when creating an account (FR-1.1: the name is derived from the email when left
      // empty); required on the new-user step, where a chat needs a name to show.
      if (mode === 'register' && values.displayName.trim().length === 0) return null;
      return normaliseDisplayName(values.displayName) === null ? 'auth.error.invalidDisplayName' : null;
    case 'otpCode':
      return normaliseOtpCode(values.otpCode) === null ? 'auth.error.invalidOtpCode' : null;
  }
}

export type RevealEvent = { readonly type: 'blur'; readonly field: AuthField } | { readonly type: 'submit' };

/**
 * The set of fields whose errors may be shown. Only ever grows within a mode;
 * switching mode starts again from `NOTHING_REVEALED`.
 */
export type Revealed = ReadonlySet<AuthField>;

export const NOTHING_REVEALED: Revealed = new Set<AuthField>();

export function reveal(revealed: Revealed, errors: FieldErrors, event: RevealEvent): Revealed {
  const next = new Set(revealed);
  if (event.type === 'submit') {
    for (const field of Object.keys(errors) as AuthField[]) next.add(field);
  } else if (errors[event.field] !== undefined) {
    next.add(event.field);
  }
  // Return the same set when nothing changed, so React can skip the re-render.
  return next.size === revealed.size ? revealed : next;
}

/** Errors to draw: the revealed fields' *current* errors, so they are live. */
export function visibleErrors(revealed: Revealed, errors: FieldErrors): FieldErrors {
  const visible: { -readonly [K in AuthField]?: MessageKey } = {};
  for (const field of revealed) {
    const key = errors[field];
    if (key !== undefined) visible[field] = key;
  }
  return visible;
}

export interface SummaryItem {
  readonly field: AuthField;
  readonly key: MessageKey;
}

/** The error summary's list: visible errors in the form's own order. */
export function summaryItems(mode: AuthFormMode, visible: FieldErrors): readonly SummaryItem[] {
  const items: SummaryItem[] = [];
  for (const field of fieldsForMode(mode)) {
    const key = visible[field];
    if (key !== undefined) items.push({ field, key });
  }
  return items;
}

export type ChangePasswordField = 'currentPassword' | 'newPassword' | 'confirmPassword';

/**
 * Which field of the change-password form an error belongs to, so it can sit
 * under that field and focus can go there. `null` means the error is about the
 * whole attempt (network, provider failure) and is shown by the button.
 *
 * `validateChangePasswordForm` and the provider each return one `MessageKey`;
 * this is the only place that knows where each of them lives on screen.
 */
export function changePasswordFieldFor(key: MessageKey): ChangePasswordField | null {
  switch (key) {
    case 'profile.error.currentPasswordRequired':
    case 'profile.error.currentPasswordWrong':
      return 'currentPassword';
    case 'auth.error.passwordTooShort':
    case 'auth.error.passwordTooLong':
    case 'auth.error.passwordMissingLetter':
    case 'auth.error.passwordMissingDigit':
    case 'auth.error.passwordUnchanged':
    case 'profile.error.passwordWeak':
      return 'newPassword';
    case 'auth.error.passwordMismatch':
      return 'confirmPassword';
    default:
      return null;
  }
}
