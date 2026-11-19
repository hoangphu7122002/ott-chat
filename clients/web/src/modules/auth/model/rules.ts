import type { MessageKey } from '@web/shared/i18n';
import {
  DISPLAY_NAME_MAX,
  DISPLAY_NAME_MIN,
  isValidDisplayName,
  normaliseDisplayName,
} from '@web/modules/chat/model/display-name';

export { DISPLAY_NAME_MAX, DISPLAY_NAME_MIN, isValidDisplayName, normaliseDisplayName };

/**
 * Client-side mirror of `services/identity/internal/domain/` (`email.ts`,
 * `display-name.ts`, `password.ts`) for sign-in, sign-up, email one-time code,
 * and profile forms (FR-1.1, FR-1.2, FR-1.3).
 * Email validation is also mirrored in `clients/admin/src/modules/auth/model/access.ts`.
 *
 * Pure: no JSX, no hooks, no network. Returns `MessageKey` identifiers so all
 * user-facing sentences come from `shared/i18n`.
 */

export const EMAIL_MAX_LENGTH = 254;
export const EMAIL_LOCAL_MAX_LENGTH = 64;
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 72;
export const OTP_CODE_LENGTH = 6;

export type PasswordViolation = 'too_short' | 'too_long' | 'missing_letter' | 'missing_digit';

const LOCAL_PART_PATTERN = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/;
const DOMAIN_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TLD_PATTERN = /^(?:[a-z]{2,}|xn--[a-z0-9]+)$/;
const HAS_LETTER = /\p{L}/u;
const HAS_DIGIT = /\d/;
const OTP_PATTERN = /^\d{6}$/;

/**
 * Provider messages that mean "too many requests, wait" (FR-1.2, FR-1.7).
 * Together with `NETWORK_MESSAGES` and the password-specific ones below, this
 * is an allow-list: anything not recognised becomes the caller's fallback key,
 * so account-existence hints (`User not found`, `Signups not allowed for otp`,
 * etc.) or provider internals never leak.
 */
const RATE_LIMIT_MESSAGES: ReadonlySet<string> = new Set([
  'over_email_send_rate_limit',
  'email rate limit exceeded',
  'too_many_requests',
  'request rate limit reached',
]);

export function isValidEmail(input: string): boolean {
  const normalised = input.trim().toLowerCase();
  if (normalised.length === 0 || normalised.length > EMAIL_MAX_LENGTH) return false;
  const parts = normalised.split('@');
  if (parts.length !== 2) return false;
  const [local, domain] = parts;
  if (local === undefined || domain === undefined) return false;
  if (local.length === 0 || local.length > EMAIL_LOCAL_MAX_LENGTH) return false;
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false;
  if (!LOCAL_PART_PATTERN.test(local)) return false;

  const labels = domain.split('.');
  if (labels.length < 2) return false;
  for (const label of labels) {
    if (!DOMAIN_LABEL_PATTERN.test(label)) return false;
  }
  const tld = labels[labels.length - 1];
  return tld !== undefined && TLD_PATTERN.test(tld);
}

export function normaliseEmail(input: string): string | null {
  const normalised = input.trim().toLowerCase();
  return isValidEmail(normalised) ? normalised : null;
}

export function checkPasswordStrength(input: string): PasswordViolation | null {
  if (input.length < PASSWORD_MIN_LENGTH) return 'too_short';
  if (input.length > PASSWORD_MAX_LENGTH) return 'too_long';
  if (!HAS_LETTER.test(input)) return 'missing_letter';
  if (!HAS_DIGIT.test(input)) return 'missing_digit';
  return null;
}

export function isValidPassword(input: string): boolean {
  return checkPasswordStrength(input) === null;
}

export function passwordViolationKey(violation: PasswordViolation): MessageKey {
  switch (violation) {
    case 'too_short':
      return 'auth.error.passwordTooShort';
    case 'too_long':
      return 'auth.error.passwordTooLong';
    case 'missing_letter':
      return 'auth.error.passwordMissingLetter';
    case 'missing_digit':
      return 'auth.error.passwordMissingDigit';
  }
}

export function isValidOtpCode(input: string): boolean {
  return OTP_PATTERN.test(input.trim());
}

export function normaliseOtpCode(input: string): string | null {
  const trimmed = input.trim();
  return OTP_PATTERN.test(trimmed) ? trimmed : null;
}

/**
 * What the one-time-code field keeps of whatever was typed, pasted or
 * autofilled: digits only, at most {@link OTP_CODE_LENGTH} of them. `"123 456"`,
 * `"123-456"` and `"code: 123456"` all become `"123456"` (WCAG 3.3.8: a pasted
 * code must work). The input has no `maxlength`: the browser would cut
 * `"123 456"` to `"123 45"` *before* this runs, and the last digit would be lost.
 */
export function sanitiseOtpInput(input: string): string {
  return input.replace(/\D/g, '').slice(0, OTP_CODE_LENGTH);
}

/** Seconds before a new code may be requested (Supabase's same-user window is 60s). */
export const OTP_RESEND_COOLDOWN_SECONDS = 60;

/** Whole seconds still to wait before "send a new code" works again; `0` when it may be used. */
export function resendSecondsLeft(
  sentAtMs: number,
  nowMs: number,
  cooldownSeconds: number = OTP_RESEND_COOLDOWN_SECONDS,
): number {
  const left = Math.ceil((sentAtMs + cooldownSeconds * 1000 - nowMs) / 1000);
  return Math.min(cooldownSeconds, Math.max(0, left));
}

/** `42` → `"0:42"`, `75` → `"1:15"`. */
export function formatCountdown(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/**
 * `an@example.com` → `a***@example.com`. The code screen says where the code
 * went without printing the whole address on a screen someone may be looking over.
 */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1) return email;
  return `${email.slice(0, 1)}***${email.slice(at)}`;
}

/**
 * First sign-in through the email-code flow, decided from the **verified
 * session** and not from anything said before the code: a user with no name in
 * their metadata (`display_name`, or `full_name` / `name` from Google) has not
 * set one up yet, so the flow asks. Existing users go straight in, and the
 * answer to "is this a new account?" is never shown before the code is right.
 */
export function needsDisplayName(metadata: Record<string, unknown> | undefined): boolean {
  for (const key of ['display_name', 'full_name', 'name'] as const) {
    const candidate = metadata?.[key];
    if (typeof candidate === 'string' && candidate.trim().length > 0) return false;
  }
  return true;
}

export type ValidationResult<T> =
  ({ readonly ok: true } & T) | { readonly ok: false; readonly errorKey: MessageKey };

/**
 * Sign-in validates the email address and non-empty password only — never
 * password strength rules, so an existing password or a wrong-password attempt
 * reaches the auth provider and receives the uniform FR-1.2 response.
 */
export function validateSignInForm(
  email: string,
  password: string,
): ValidationResult<{ readonly email: string; readonly password: string }> {
  const normalisedEmail = normaliseEmail(email);
  if (normalisedEmail === null) {
    return { ok: false, errorKey: 'auth.error.invalidEmail' };
  }
  if (password.length === 0) {
    return { ok: false, errorKey: 'auth.error.passwordRequired' };
  }
  return { ok: true, email: normalisedEmail, password };
}

/**
 * Sign-up validates email, password strength, and optional display name
 * (when provided). If display name is omitted or empty, the DB trigger
 * derives it from the email address (FR-1.1).
 */
export function validateSignUpForm(
  email: string,
  password: string,
  displayName?: string,
): ValidationResult<{
  readonly email: string;
  readonly password: string;
  readonly displayName?: string;
}> {
  const normalisedEmail = normaliseEmail(email);
  if (normalisedEmail === null) {
    return { ok: false, errorKey: 'auth.error.invalidEmail' };
  }
  const violation = checkPasswordStrength(password);
  if (violation !== null) {
    return { ok: false, errorKey: passwordViolationKey(violation) };
  }
  if (displayName !== undefined && displayName.length > 0) {
    const normalisedName = normaliseDisplayName(displayName);
    if (normalisedName === null) {
      return { ok: false, errorKey: 'auth.error.invalidDisplayName' };
    }
    return { ok: true, email: normalisedEmail, password, displayName: normalisedName };
  }
  return { ok: true, email: normalisedEmail, password };
}

export function validateOtpRequestForm(email: string): ValidationResult<{ readonly email: string }> {
  const normalisedEmail = normaliseEmail(email);
  if (normalisedEmail === null) {
    return { ok: false, errorKey: 'auth.error.invalidEmail' };
  }
  return { ok: true, email: normalisedEmail };
}

export function validateOtpVerifyForm(
  email: string,
  code: string,
): ValidationResult<{ readonly email: string; readonly code: string }> {
  const normalisedEmail = normaliseEmail(email);
  if (normalisedEmail === null) {
    return { ok: false, errorKey: 'auth.error.invalidEmail' };
  }
  const normalisedCode = normaliseOtpCode(code);
  if (normalisedCode === null) {
    return { ok: false, errorKey: 'auth.error.invalidOtpCode' };
  }
  return { ok: true, email: normalisedEmail, code: normalisedCode };
}

export function validateProfileForm(displayName: string): ValidationResult<{ readonly displayName: string }> {
  const normalised = normaliseDisplayName(displayName);
  if (normalised === null) {
    return { ok: false, errorKey: 'profile.displayNameInvalid' };
  }
  return { ok: true, displayName: normalised };
}

/**
 * FR-1.7: Password reset request validates the email address only.
 */
export function validatePasswordResetRequestForm(
  email: string,
): ValidationResult<{ readonly email: string }> {
  const normalisedEmail = normaliseEmail(email);
  if (normalisedEmail === null) {
    return { ok: false, errorKey: 'auth.error.invalidEmail' };
  }
  return { ok: true, email: normalisedEmail };
}

/**
 * FR-1.7: Password recovery form enforces the domain password strength rule
 * and requires the confirmation field to match.
 */
export function validateNewPasswordForm(
  newPassword: string,
  confirmPassword: string,
): ValidationResult<{ readonly newPassword: string }> {
  const violation = checkPasswordStrength(newPassword);
  if (violation !== null) {
    return { ok: false, errorKey: passwordViolationKey(violation) };
  }
  if (newPassword !== confirmPassword) {
    return { ok: false, errorKey: 'auth.error.passwordMismatch' };
  }
  return { ok: true, newPassword };
}

/**
 * FR-1.4: Change password requires the current password, enforces strength on
 * the new password, requires confirmation to match, and rejects setting the
 * same password.
 */
export function validateChangePasswordForm(
  currentPassword: string,
  newPassword: string,
  confirmPassword: string,
): ValidationResult<{ readonly currentPassword: string; readonly newPassword: string }> {
  if (currentPassword.length === 0) {
    return { ok: false, errorKey: 'profile.error.currentPasswordRequired' };
  }
  const violation = checkPasswordStrength(newPassword);
  if (violation !== null) {
    return { ok: false, errorKey: passwordViolationKey(violation) };
  }
  if (newPassword !== confirmPassword) {
    return { ok: false, errorKey: 'auth.error.passwordMismatch' };
  }
  if (newPassword === currentPassword) {
    return { ok: false, errorKey: 'auth.error.passwordUnchanged' };
  }
  return { ok: true, currentPassword, newPassword };
}

/**
 * Provider messages for password reset / change flows (FR-1.4, FR-1.7) that
 * mean "the new password equals the old one".
 */
const SAME_PASSWORD_MESSAGES: ReadonlySet<string> = new Set([
  'new password should be different from the old password',
  'same_password',
]);

/**
 * Supabase's "slow down" message carries the wait, so it cannot be a set
 * member: "…request this once every 60 seconds", "…request this after 42 seconds".
 */
const RATE_LIMIT_WAIT_PATTERN =
  /^for security purposes, you can only request this (?:once every|after) \d+ seconds?$/;

/** `"  Email rate limit exceeded. "` → `"email rate limit exceeded"`. */
function providerMessageKey(rawMessage: string): string {
  return rawMessage.trim().toLowerCase().replace(/\.+$/, '');
}

function isRateLimitMessage(key: string): boolean {
  return RATE_LIMIT_MESSAGES.has(key) || RATE_LIMIT_WAIT_PATTERN.test(key);
}

/** Messages that mean the request never reached Supabase, or timed out on the way. */
const NETWORK_MESSAGES: ReadonlySet<string> = new Set([
  'failed to fetch',
  'network request failed',
  'request timed out',
]);

/**
 * Translates the provider's (English) message into a catalogue key, so the
 * sign-in page shows it in the user's language (BUG-8). Only the classes below
 * are recognised; anything else becomes `fallbackKey`, so provider internals
 * never reach the screen.
 */
function knownProviderErrorKey(key: string): MessageKey | null {
  if (NETWORK_MESSAGES.has(key)) return 'auth.error.network';
  if (isRateLimitMessage(key)) return 'auth.error.rateLimited';
  return null;
}

/**
 * Allow-list error sanitiser for FR-1.4 and FR-1.7 password flows: returns a
 * catalogue key for a known-safe provider message, otherwise `fallbackKey`.
 */
export function sanitisePasswordFlowError(rawMessage: string, fallbackKey: MessageKey): MessageKey {
  const key = providerMessageKey(rawMessage);
  if (SAME_PASSWORD_MESSAGES.has(key)) return 'auth.error.passwordUnchanged';
  return knownProviderErrorKey(key) ?? fallbackKey;
}

/**
 * FR-1.2: sign-in and OTP errors must never reveal whether an email exists.
 * Allow-list rather than deny-list: a known-safe provider message becomes its
 * catalogue key, anything else becomes `fallbackKey`.
 *
 * `Email not confirmed` is on the list: Supabase checks the password before
 * the confirmation, so the message reaches only someone who already typed the
 * right password, and without it a user who has not clicked the confirmation
 * link was told their password was wrong.
 *
 * `User is banned` is on the list too: an admin locked the account (D-126), and
 * without it the person was told their password was wrong and kept retrying.
 * Hiding it would protect nothing: Supabase answers `user_banned` before it
 * checks the password, so the raw API already tells anyone the address is
 * locked (measured on dev, 2026-11-19, with a right and a wrong password).
 */
export function sanitiseSignInError(rawMessage: string, fallbackKey: MessageKey): MessageKey {
  const key = providerMessageKey(rawMessage);
  if (key === 'email not confirmed') return 'auth.error.emailNotConfirmed';
  if (key === 'user is banned') return 'auth.error.accountLocked';
  return knownProviderErrorKey(key) ?? fallbackKey;
}

/**
 * FR-1.1: sign-up errors. A duplicate email is named (the acceptance criterion
 * asks for "a clear error"); a weak password is reported by the client-side
 * rule before it gets here, so the provider's wording is mapped to the same key.
 */
export function sanitiseSignUpError(rawMessage: string): MessageKey {
  const key = providerMessageKey(rawMessage);
  if (key === 'user already registered') return 'auth.error.emailTaken';
  if (/^password should be at least \d+ characters?$/.test(key)) return 'auth.error.passwordTooShort';
  return knownProviderErrorKey(key) ?? 'auth.error.signUpFailed';
}

/**
 * Resolves a session user's display name across email sign-up (`display_name`)
 * and OAuth providers (`full_name` / `name`), capped to `DISPLAY_NAME_MAX`.
 */
export function resolveSessionDisplayName(
  metadata: Record<string, unknown> | undefined,
  email: string | undefined,
): string {
  for (const key of ['display_name', 'full_name', 'name'] as const) {
    const candidate = metadata?.[key];
    if (typeof candidate === 'string') {
      const trimmed = candidate.trim().slice(0, DISPLAY_NAME_MAX);
      if (trimmed.length > 0) return trimmed;
    }
  }
  const fallback = email?.trim() ?? '';
  return fallback.length > 0 ? fallback : '?';
}

export interface SessionProviderInfo {
  readonly app_metadata?: Record<string, unknown> | undefined;
  readonly identities?: ReadonlyArray<{ readonly provider?: string | undefined }> | null | undefined;
}

/**
 * FR-1.4: Returns `true` when the session user has an `email` identity
 * ( inspects `identities` and `app_metadata.providers` / `app_metadata.provider`),
 * `false` when the account is OAuth-only (e.g. signed in only with Google and
 * has no password). Defaults to `true` when provider metadata is absent so
 * legacy/mock sessions still render the password form.
 */
export function hasEmailPasswordIdentity(user: SessionProviderInfo | null | undefined): boolean {
  if (!user) return true;

  if (Array.isArray(user.identities) && user.identities.length > 0) {
    return user.identities.some(
      (identity) => typeof identity.provider === 'string' && identity.provider.toLowerCase() === 'email',
    );
  }

  const providers = user.app_metadata?.providers;
  if (Array.isArray(providers) && providers.length > 0) {
    return providers.some((p) => typeof p === 'string' && p.toLowerCase() === 'email');
  }

  const primaryProvider = user.app_metadata?.provider;
  if (typeof primaryProvider === 'string' && primaryProvider.length > 0) {
    return primaryProvider.toLowerCase() === 'email';
  }

  return true;
}

/** `user_metadata` flag the app sets whenever a password is created (sign-up, reset, change). */
export const HAS_PASSWORD_METADATA_KEY = 'has_password';

export interface PasswordAccountInfo extends SessionProviderInfo {
  readonly user_metadata?: Record<string, unknown> | undefined;
}

/**
 * FR-1.4 / BUG-017: does this account have a password to re-authenticate with?
 * Supabase gives an account an `email` identity when it is created by an emailed
 * code too, so the identity alone cannot say. In order:
 * 1. the app's own `has_password` flag (set when a password is created) → yes;
 * 2. no `email` identity (Google only) → no;
 * 3. the session's `amr` (`methods`) is readable and has no `password`, i.e. an
 *    emailed-code session of an account with no flag → no;
 * 4. otherwise (password session, unreadable token, mock session) → yes.
 * A password account created before the flag that signs in by code is told to use
 * "Forgot password?", which sets the flag.
 */
export function accountHasPassword(
  user: PasswordAccountInfo | null | undefined,
  methods: readonly string[] | null,
): boolean {
  if (user?.user_metadata?.[HAS_PASSWORD_METADATA_KEY] === true) return true;
  if (!hasEmailPasswordIdentity(user)) return false;
  if (methods === null) return true;
  return methods.includes('password');
}

export interface AuthSessionUser {
  readonly id: string;
  readonly email: string;
  readonly displayName: string;
  /**
   * FR-1.4: `false` when the account has no password set yet: it signed in through
   * Google, or by an emailed code, and never created one (see {@link accountHasPassword}).
   */
  readonly hasPassword?: boolean;
  /** `true` when the session user has no name yet — see {@link needsDisplayName}. */
  readonly needsDisplayName?: boolean;
}

/**
 * The screens of the sign-in (D-155; D-146's email-first landing is gone).
 * `landing` offers two ways in, Google and email and password. `password` is
 * where the rest lives: `register` (a new account), `email` (the emailed code's
 * address) → `code`, and `forgotPassword`. `code` is also where Google ends.
 * `name` (a new account that came by emailed code) and `resetPassword` (the
 * recovery link) are entered by the app. Order is `model/signInFlow.ts`.
 */
export type AuthFormMode =
  'landing' | 'email' | 'code' | 'name' | 'password' | 'register' | 'forgotPassword' | 'resetPassword';

/**
 * FR-1.2: Decides whether the "Continue with Google" button is rendered on
 * `SignInPage`: only when Google OAuth is enabled (`hasGoogleSignIn`) and on
 * the landing, where it is one of the two choices. Google always ends with an
 * emailed code (D-155), so it is not offered mid-way through another flow.
 */
export function shouldShowGoogleSignIn(mode: AuthFormMode, hasGoogleSignIn: boolean): boolean {
  return hasGoogleSignIn && mode === 'landing';
}

export type AuthSessionState<U extends AuthSessionUser = AuthSessionUser> =
  | { readonly status: 'loading' }
  | { readonly status: 'signedOut'; readonly error: MessageKey | null }
  | { readonly status: 'passwordRecovery'; readonly user: U; readonly error: MessageKey | null }
  | { readonly status: 'needsProfile'; readonly user: U; readonly error: MessageKey | null }
  /** Google returned, its session was discarded, and a code is awaited (D-155): nobody is signed in. */
  | {
      readonly status: 'awaitingCode';
      readonly email: string;
      readonly sentAt: number | null;
      readonly error: MessageKey | null;
    }
  | { readonly status: 'signedIn'; readonly user: U };

/**
 * FR-1.7: Pure state transition for `onAuthStateChange` events when a session
 * is present. Enters `passwordRecovery` on `PASSWORD_RECOVERY` and stays in
 * `passwordRecovery` across subsequent `TOKEN_REFRESHED` / `SIGNED_IN` /
 * `INITIAL_SESSION` events for the same user until `completePasswordRecovery`
 * explicitly transitions to `signedIn`.
 */
export function nextAuthStateForSession<U extends AuthSessionUser>(
  previous: AuthSessionState<U>,
  event: string,
  user: U,
  /** This session came from an email code, so a user without a name is asked for one. */
  viaCode = false,
): AuthSessionState<U> {
  if (event === 'PASSWORD_RECOVERY') {
    return { status: 'passwordRecovery', user, error: null };
  }
  if (previous.status === 'passwordRecovery' && previous.user.id === user.id) {
    return { status: 'passwordRecovery', user, error: previous.error };
  }
  // The name step holds the session out of the app until it is answered:
  // `USER_UPDATED` and `TOKEN_REFRESHED` for the same user must not skip it.
  if (previous.status === 'needsProfile' && previous.user.id === user.id) {
    return { status: 'needsProfile', user, error: previous.error };
  }
  if (viaCode && user.needsDisplayName === true) {
    return { status: 'needsProfile', user, error: null };
  }
  return { status: 'signedIn', user };
}

/**
 * Pure state transition for the result of saving the name a new user chose.
 * Success enters the app; failure records the sanitised error and stays on the
 * name step.
 */
export function nextAuthStateAfterProfile<U extends AuthSessionUser>(
  previous: AuthSessionState<U>,
  result: { readonly ok: true; readonly user: U } | { readonly ok: false; readonly error: MessageKey },
): AuthSessionState<U> {
  if (!result.ok) {
    return previous.status === 'needsProfile' ? { ...previous, error: result.error } : previous;
  }
  return { status: 'signedIn', user: result.user };
}

/**
 * FR-1.7: Pure state transition for the result of `completePasswordRecovery`
 * (`supabase.auth.updateUser({ password })`). Transitions `passwordRecovery`
 * to `signedIn` on success, or records the sanitised error while staying in
 * `passwordRecovery` on failure.
 */
export function nextAuthStateAfterPasswordRecovery<U extends AuthSessionUser>(
  previous: AuthSessionState<U>,
  result: { readonly ok: true; readonly user?: U } | { readonly ok: false; readonly error: MessageKey },
): AuthSessionState<U> {
  if (!result.ok) {
    return previous.status === 'passwordRecovery'
      ? { ...previous, error: result.error }
      : { status: 'signedOut', error: result.error };
  }
  if (result.user !== undefined) {
    return { status: 'signedIn', user: result.user };
  }
  return previous.status === 'passwordRecovery' ? { status: 'signedIn', user: previous.user } : previous;
}
