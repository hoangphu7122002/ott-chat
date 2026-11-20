import type { FailureText, MessageKey } from '@web/shared/i18n';
import { normaliseOtpCode, sanitisePasswordFlowError } from './rules';
import type { ValidationResult } from './rules';

/**
 * Two password flows whose provider answers need a decision, not a string
 * (FR-1.4, FR-1.7): *send me a reset link* and *set a password on an account
 * that has none*. Pure: the hook hands over what Supabase said, this says what
 * the screen does next.
 */

/** The parts of a Supabase `AuthError` the classifiers read. */
export interface ProviderError {
  readonly message: string;
  readonly code?: string | undefined;
  readonly status?: number | undefined;
}

// ── Send a reset link ───────────────────────────────────────────────────────

export type PasswordResetOutcome =
  | { readonly kind: 'sent' }
  /** Supabase said "not yet" (HTTP 429): the wait starts again and the screen says so. */
  | { readonly kind: 'rateLimited' }
  | { readonly kind: 'failed'; readonly errorKey: MessageKey };

const RATE_LIMIT_CODES: ReadonlySet<string> = new Set([
  'over_email_send_rate_limit',
  'over_request_rate_limit',
]);

const UNIFORM: MessageKey = 'auth.resetLinkSentNotice';

/**
 * FR-1.2 / FR-1.7: only a rate limit and a lost connection are ever shown. Every
 * other answer — including one that would say the address has no account — is
 * `sent`, so the screen reads the same for any address.
 */
export function classifyPasswordResetError(error: ProviderError | null): PasswordResetOutcome {
  if (error === null) return { kind: 'sent' };
  if (error.status === 429 || (error.code !== undefined && RATE_LIMIT_CODES.has(error.code))) {
    return { kind: 'rateLimited' };
  }
  const key = sanitisePasswordFlowError(error.message, UNIFORM);
  if (key === UNIFORM) return { kind: 'sent' };
  if (key === 'auth.error.rateLimited') return { kind: 'rateLimited' };
  return { kind: 'failed', errorKey: key };
}

// ── Set a password while signed in ──────────────────────────────────────────

export type SetPasswordOutcome =
  | { readonly kind: 'done' }
  /** "Secure password change" is on and the session is not recent: a code goes to the email, then retry with it. */
  | { readonly kind: 'needsCode' }
  | { readonly kind: 'failed'; readonly failure: FailureText };

const REAUTH_NEEDED = 'reauthentication_needed';
const REAUTH_NOT_VALID = 'reauthentication_not_valid';

/**
 * What `updateUser({ password })` answered. `sentCode` is whether this attempt
 * already carried the emailed code as its nonce: asking for a code a second time
 * would loop, so "still needed" after sending one means the code was wrong.
 */
export function classifySetPasswordError(error: ProviderError | null, sentCode: boolean): SetPasswordOutcome {
  if (error === null) return { kind: 'done' };
  if (error.code === REAUTH_NOT_VALID || (sentCode && error.code === REAUTH_NEEDED)) {
    return { kind: 'failed', failure: { key: 'profile.error.codeInvalid' } };
  }
  if (error.code === REAUTH_NEEDED || /^reauthentication needed\.?$/i.test(error.message.trim())) {
    return sentCode
      ? { kind: 'failed', failure: { key: 'profile.error.codeInvalid' } }
      : { kind: 'needsCode' };
  }
  if (error.code === 'weak_password') {
    return { kind: 'failed', failure: { key: 'profile.error.passwordWeak' } };
  }
  return {
    kind: 'failed',
    failure: { key: sanitisePasswordFlowError(error.message, 'profile.error.passwordSetFailed') },
  };
}

/** The emailed code, as typed: six digits or a sentence that says so. */
export function validateReauthCodeForm(code: string): ValidationResult<{ readonly code: string }> {
  const normalised = normaliseOtpCode(code);
  if (normalised === null) return { ok: false, errorKey: 'auth.error.invalidOtpCode' };
  return { ok: true, code: normalised };
}
