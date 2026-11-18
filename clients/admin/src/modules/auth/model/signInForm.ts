import type { MessageKey } from '@admin/shared/i18n';
import { isValidAdminEmail } from './access';

/**
 * Which errors the admin sign-in form shows, and when. Pure.
 *
 * Mirrors `clients/web/src/modules/auth/model/auth-form.ts` for the two fields
 * this form has (the admin app never imports from clients/web):
 * validate on blur or submit, then live. The *provider's* answer is a separate,
 * single generic sentence — it never says whether the email exists.
 */

export type AdminSignInField = 'email' | 'password';

export type AdminSignInErrors = Partial<Readonly<Record<AdminSignInField, MessageKey>>>;

export const ADMIN_SIGN_IN_FIELDS: readonly AdminSignInField[] = ['email', 'password'];

export function validateAdminSignIn(email: string, password: string): AdminSignInErrors {
  return {
    ...(isValidAdminEmail(email) ? {} : { email: 'signIn.error.email' as const }),
    ...(password.length > 0 ? {} : { password: 'signIn.error.password' as const }),
  };
}

export type AdminRevealed = ReadonlySet<AdminSignInField>;

export const NOTHING_REVEALED: AdminRevealed = new Set<AdminSignInField>();

/** Leaving a field reveals its error (if it has one); a submit reveals every error. */
export function revealAdminErrors(
  revealed: AdminRevealed,
  errors: AdminSignInErrors,
  event: AdminSignInField | 'submit',
): AdminRevealed {
  const fields = event === 'submit' ? ADMIN_SIGN_IN_FIELDS : [event];
  const next = new Set(revealed);
  for (const field of fields) if (errors[field] !== undefined) next.add(field);
  return next.size === revealed.size ? revealed : next;
}

/** Revealed fields' current errors — live, and gone the moment the value is right. */
export function visibleAdminErrors(revealed: AdminRevealed, errors: AdminSignInErrors): AdminSignInErrors {
  return {
    ...(revealed.has('email') && errors.email !== undefined ? { email: errors.email } : {}),
    ...(revealed.has('password') && errors.password !== undefined ? { password: errors.password } : {}),
  };
}
