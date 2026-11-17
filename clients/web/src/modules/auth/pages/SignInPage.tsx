import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import {
  DISPLAY_NAME_MAX,
  OTP_CODE_LENGTH,
  PASSWORD_MIN_LENGTH,
  shouldShowGoogleSignIn,
  validateNewPasswordForm,
  validateOtpRequestForm,
  validateOtpVerifyForm,
  validatePasswordResetRequestForm,
  validateSignInForm,
  validateSignUpForm,
} from '@web/modules/auth/model/rules';
import type { AuthFormMode } from '@web/modules/auth/model/rules';
import { useI18n } from '@web/shared/i18n';
import type { FailureText, MessageKey } from '@web/shared/i18n';

/**
 * The first screen anyone sees (T12). Uses the same T0 tokens as the shell:
 * `--color-app-bg` under it, `--color-panel-bg` for the card, `--color-accent`
 * on the one primary action, `--radius-panel` / `--radius-field`, and the base
 * layer's Vietnamese line-height.
 *
 * Supports email + password (sign in & sign up), Email 6-digit one-time code,
 * and Google OAuth (FR-1.1, FR-1.2, FR-1.3).
 *
 * ### Three things here are load-bearing for the browser gate
 * `tests/e2e/support/fixtures.ts` drives every other spec through this form:
 * 1. the inputs are reachable as `getByLabel('Email')` / `getByLabel('Password')`,
 *    which is why each `<label>` wraps its input and carries no other text —
 *    anything else inside a label joins the accessible name;
 * 2. the primary button's accessible name matches `/sign in/i` at rest and must
 *    *not* while submitting, hence `Signing in…` (`shell-sign-in.spec.ts`), and
 *    secondary buttons (`Continue with Google`, `Email me a one-time code`,
 *    `Create an account`) deliberately avoid matching `/sign in/i`;
 * 3. the error is in a live region.
 */

/** 16px text on the inputs, not 14: below 16 iOS Safari zooms the page on focus. */
const fieldClass =
  'mt-1.5 block h-tap w-full rounded-field border border-hairline bg-panel-bg px-4 text-base ' +
  'text-text-primary placeholder:text-text-muted';

/** The mark. Inline SVG — the brief forbids an icon package. */
function AppMark() {
  return (
    <span
      aria-hidden="true"
      className="flex h-14 w-14 items-center justify-center rounded-panel bg-accent shadow-panel"
    >
      <svg viewBox="0 0 24 24" fill="none" className="h-7 w-7 text-accent-contrast">
        <path
          d="M21 11.5a8.38 8.38 0 0 1-8.5 8.5 8.6 8.6 0 0 1-3.8-.9L3 21l1.9-5.4A8.6 8.6 0 0 1 4 11.5 8.38 8.38 0 0 1 12.5 3 8.38 8.38 0 0 1 21 11.5Z"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}

/** Inline Google G mark — no external icon dependency. */
function GoogleMark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5 shrink-0">
      <path
        fill="#4285F4"
        d="M21.8 12.2c0-.7-.1-1.4-.2-2H12v3.8h5.5a4.7 4.7 0 0 1-2 3.1v2.6h3.3c1.9-1.8 3-4.4 3-7.5Z"
      />
      <path
        fill="#34A853"
        d="M12 22c2.7 0 5-.9 6.7-2.4l-3.3-2.6c-.9.6-2.1 1-3.4 1-2.6 0-4.8-1.8-5.6-4.1H3v2.6A10 10 0 0 0 12 22Z"
      />
      <path fill="#FBBC05" d="M6.4 13.9a6 6 0 0 1 0-3.8V7.5H3a10 10 0 0 0 0 9l3.4-2.6Z" />
      <path
        fill="#EA4335"
        d="M12 6c1.5 0 2.8.5 3.8 1.5l2.9-2.9A10 10 0 0 0 3 7.5l3.4 2.6C7.2 7.8 9.4 6 12 6Z"
      />
    </svg>
  );
}

export interface SignInPageProps {
  /** A catalogue key, so the page shows it in the user's language (BUG-8). */
  error: MessageKey | null;
  onSignIn(email: string, password: string): Promise<void>;
  /** FR-1.1 / UC-02 — a guest can register as well as sign in (actor A1). Resolves to a notice to show, if any. */
  onSignUp(email: string, password: string, displayName?: string): Promise<FailureText | null>;
  /** FR-1.2 — Google OAuth sign-in via Supabase Auth. */
  onSignInWithOAuth?(provider?: 'google'): Promise<void>;
  /** FR-1.2 — Send a 6-digit one-time code to `email`. */
  onRequestEmailOtp?(email: string): Promise<FailureText | null>;
  /** FR-1.2 — Verify the 6-digit one-time code sent to `email`. */
  onVerifyEmailOtp?(email: string, code: string): Promise<void>;
  /** FR-1.7 — Request a password reset email link. Never reveals whether the email exists. */
  onRequestPasswordReset?(email: string): Promise<FailureText | null>;
  /** FR-1.7 — True when the user arrived via a password recovery link (`PASSWORD_RECOVERY` event). */
  passwordRecovery?: boolean;
  /** FR-1.7 — Set the new password during a recovery session. */
  onCompletePasswordRecovery?(newPassword: string): Promise<boolean>;
}

export function SignInPage({
  error,
  onSignIn,
  onSignUp,
  onSignInWithOAuth,
  onRequestEmailOtp,
  onVerifyEmailOtp,
  onRequestPasswordReset,
  passwordRecovery = false,
  onCompletePasswordRecovery,
}: SignInPageProps) {
  const { t, text } = useI18n();
  const [mode, setMode] = useState<AuthFormMode>(() => (passwordRecovery ? 'resetPassword' : 'signIn'));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [oauthSubmitting, setOauthSubmitting] = useState(false);
  const [validationError, setValidationError] = useState<MessageKey | null>(null);
  const [notice, setNotice] = useState<FailureText | null>(null);

  useEffect(() => {
    if (passwordRecovery) {
      setMode('resetPassword');
      setValidationError(null);
      setNotice(null);
    }
  }, [passwordRecovery]);

  const isSignUp = mode === 'signUp';
  const isOtpRequest = mode === 'otpRequest';
  const isOtpVerify = mode === 'otpVerify';
  const isOtp = isOtpRequest || isOtpVerify;
  const isForgotPassword = mode === 'forgotPassword';
  const isResetPassword = mode === 'resetPassword';

  const clearFeedback = () => {
    setValidationError(null);
    setNotice(null);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    clearFeedback();

    if (isResetPassword) {
      const check = validateNewPasswordForm(password, confirmPassword);
      if (!check.ok) {
        setValidationError(check.errorKey);
        return;
      }
      if (!onCompletePasswordRecovery) return;
      setSubmitting(true);
      void onCompletePasswordRecovery(check.newPassword).finally(() => setSubmitting(false));
      return;
    }

    if (isForgotPassword) {
      const check = validatePasswordResetRequestForm(email);
      if (!check.ok) {
        setValidationError(check.errorKey);
        return;
      }
      if (!onRequestPasswordReset) return;
      setSubmitting(true);
      void onRequestPasswordReset(check.email)
        .then((sentNotice) => {
          if (sentNotice !== null) {
            setEmail(check.email);
            setNotice(sentNotice);
          }
        })
        .finally(() => setSubmitting(false));
      return;
    }

    if (isOtpRequest) {
      const check = validateOtpRequestForm(email);
      if (!check.ok) {
        setValidationError(check.errorKey);
        return;
      }
      if (!onRequestEmailOtp) return;
      setSubmitting(true);
      void onRequestEmailOtp(check.email)
        .then((sentNotice) => {
          if (sentNotice !== null) {
            setEmail(check.email);
            setOtpCode('');
            setNotice(sentNotice);
            setMode('otpVerify');
          }
        })
        .finally(() => setSubmitting(false));
      return;
    }

    if (isOtpVerify) {
      const check = validateOtpVerifyForm(email, otpCode);
      if (!check.ok) {
        setValidationError(check.errorKey);
        return;
      }
      if (!onVerifyEmailOtp) return;
      setSubmitting(true);
      void onVerifyEmailOtp(check.email, check.code).finally(() => setSubmitting(false));
      return;
    }

    if (isSignUp) {
      const check = validateSignUpForm(email, password, displayName);
      if (!check.ok) {
        setValidationError(check.errorKey);
        return;
      }
      setSubmitting(true);
      void onSignUp(check.email, check.password, check.displayName)
        .then(setNotice)
        .finally(() => setSubmitting(false));
      return;
    }

    const check = validateSignInForm(email, password);
    if (!check.ok) {
      setValidationError(check.errorKey);
      return;
    }
    setSubmitting(true);
    void onSignIn(check.email, check.password).finally(() => setSubmitting(false));
  };

  const handleGoogleSignIn = () => {
    if (!onSignInWithOAuth || submitting || oauthSubmitting) return;
    clearFeedback();
    setOauthSubmitting(true);
    void onSignInWithOAuth('google').finally(() => setOauthSubmitting(false));
  };

  const switchSignInSignUp = () => {
    setMode(isSignUp ? 'signIn' : 'signUp');
    clearFeedback();
  };

  const toggleOtpMode = () => {
    setMode(isOtp ? 'signIn' : 'otpRequest');
    setOtpCode('');
    clearFeedback();
  };

  const tagline = isResetPassword
    ? t('auth.resetPasswordTagline')
    : isForgotPassword
      ? t('auth.forgotTagline')
      : isSignUp
        ? t('auth.signUpTagline')
        : isOtpRequest
          ? t('auth.otpTagline')
          : isOtpVerify
            ? t('auth.otpVerifyTagline', { email })
            : t('auth.signInTagline');

  const idleLabel = isResetPassword
    ? t('auth.updatePassword')
    : isForgotPassword
      ? t('auth.sendResetLink')
      : isSignUp
        ? t('auth.createAccount')
        : isOtpRequest
          ? t('auth.sendCode')
          : isOtpVerify
            ? t('auth.verifyCode')
            : t('auth.signIn');

  const busyLabel = isResetPassword
    ? t('auth.updatingPassword')
    : isForgotPassword
      ? t('auth.sendingResetLink')
      : isSignUp
        ? t('auth.creatingAccount')
        : isOtpRequest
          ? t('auth.sendingCode')
          : isOtpVerify
            ? t('auth.verifyingCode')
            : t('auth.signingIn');

  const displayedError = validationError !== null ? t(validationError) : error !== null ? t(error) : null;

  return (
    <main className="flex min-h-full w-full flex-col items-center justify-center bg-app-bg px-5 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center gap-3 text-center">
          <AppMark />
          <div>
            <h1 className="text-2xl font-semibold text-text-primary">{t('auth.appName')}</h1>
            <p className="mt-1 text-sm text-text-secondary">{tagline}</p>
          </div>
        </div>

        <form
          noValidate
          onSubmit={handleSubmit}
          className="space-y-4 rounded-panel border border-hairline bg-panel-bg p-5 shadow-panel sm:p-6"
        >
          {!isResetPassword && (
            <label className="block text-sm font-medium text-text-secondary">
              {t('auth.email')}
              <input
                type="email"
                required
                autoComplete="email"
                placeholder={t('auth.emailPlaceholder')}
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  if (validationError !== null) setValidationError(null);
                }}
                className={fieldClass}
              />
            </label>
          )}

          {!isOtp && !isForgotPassword && (
            <label className="block text-sm font-medium text-text-secondary">
              {isResetPassword ? t('auth.newPassword') : t('auth.password')}
              <input
                type="password"
                required
                minLength={isSignUp || isResetPassword ? PASSWORD_MIN_LENGTH : undefined}
                autoComplete={isSignUp || isResetPassword ? 'new-password' : 'current-password'}
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                  if (validationError !== null) setValidationError(null);
                }}
                className={fieldClass}
              />
            </label>
          )}

          {isResetPassword && (
            <label className="block text-sm font-medium text-text-secondary">
              {t('auth.confirmPassword')}
              <input
                type="password"
                required
                minLength={PASSWORD_MIN_LENGTH}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(event) => {
                  setConfirmPassword(event.target.value);
                  if (validationError !== null) setValidationError(null);
                }}
                className={fieldClass}
              />
            </label>
          )}

          {mode === 'signIn' && onRequestPasswordReset !== undefined && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => {
                  setMode('forgotPassword');
                  clearFeedback();
                }}
                className="tap-area text-sm font-medium text-text-secondary underline underline-offset-2 hover:text-text-primary"
              >
                {t('auth.forgotPassword')}
              </button>
            </div>
          )}

          {isSignUp && (
            <label className="block text-sm font-medium text-text-secondary">
              {t('profile.displayName')}
              <input
                type="text"
                maxLength={DISPLAY_NAME_MAX + 10}
                autoComplete="name"
                placeholder={t('auth.displayNamePlaceholder')}
                value={displayName}
                onChange={(event) => {
                  setDisplayName(event.target.value);
                  if (validationError !== null) setValidationError(null);
                }}
                className={fieldClass}
              />
            </label>
          )}

          {isOtpVerify && (
            <label className="block text-sm font-medium text-text-secondary">
              {t('auth.otpCode')}
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={OTP_CODE_LENGTH}
                placeholder={t('auth.otpCodePlaceholder')}
                value={otpCode}
                onChange={(event) => {
                  setOtpCode(event.target.value);
                  if (validationError !== null) setValidationError(null);
                }}
                className={fieldClass}
              />
            </label>
          )}

          {/* Always mounted, so a screen reader announces an error that arrives
              after the form is already on screen rather than missing the
              insertion of the region itself. */}
          <div role="alert" aria-live="assertive">
            {displayedError !== null && displayedError !== '' && (
              <p className="text-sm font-medium text-danger">{displayedError}</p>
            )}
          </div>

          {notice !== null && (
            <p role="status" className="text-sm text-text-secondary">
              {text(notice)}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting || oauthSubmitting}
            aria-busy={submitting}
            className="h-tap w-full rounded-field bg-accent px-4 text-base font-semibold text-accent-contrast transition-colors hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-accent"
          >
            {submitting ? busyLabel : idleLabel}
          </button>

          {shouldShowGoogleSignIn(mode, onSignInWithOAuth !== undefined) && (
            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={submitting || oauthSubmitting}
              aria-busy={oauthSubmitting}
              className="flex h-tap w-full items-center justify-center gap-2.5 rounded-field border border-hairline bg-panel-bg px-4 text-sm font-semibold text-text-primary transition-colors hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-60"
            >
              <GoogleMark />
              <span>{oauthSubmitting ? t('auth.redirectingToGoogle') : t('auth.continueWithGoogle')}</span>
            </button>
          )}

          {onRequestEmailOtp !== undefined && !isForgotPassword && !isResetPassword && (
            <div className="flex flex-wrap items-center justify-center gap-3 text-center text-sm">
              <button
                type="button"
                onClick={toggleOtpMode}
                className="tap-area inline-block font-medium text-text-secondary underline underline-offset-2 hover:text-text-primary"
              >
                {isOtp ? t('auth.usePasswordInstead') : t('auth.useEmailCode')}
              </button>
              {isOtpVerify && (
                <button
                  type="button"
                  onClick={() => {
                    setMode('otpRequest');
                    setOtpCode('');
                    clearFeedback();
                  }}
                  className="tap-area inline-block font-medium text-accent-fg underline underline-offset-2"
                >
                  {t('auth.resendCode')}
                </button>
              )}
            </div>
          )}

          {isForgotPassword && (
            <div className="flex items-center justify-center text-center text-sm">
              <button
                type="button"
                onClick={() => {
                  setMode('signIn');
                  clearFeedback();
                }}
                className="tap-area inline-block font-medium text-text-secondary underline underline-offset-2 hover:text-text-primary"
              >
                {t('auth.usePasswordInstead')}
              </button>
            </div>
          )}

          {/* FR-1.1 / UC-02. The toggle is a link-weight control, never a second
              primary button — and in the default (sign-in) mode its label is
              "Create an account", which does not match `/sign in/i`, so the
              gate's submit-button selector stays unambiguous. */}
          {!isOtp && !isForgotPassword && !isResetPassword && (
            <p className="text-center text-sm text-text-secondary">
              {isSignUp ? t('auth.haveAccount') : t('auth.newHere')}{' '}
              <button
                type="button"
                onClick={switchSignInSignUp}
                className="tap-area inline-block font-semibold text-accent-fg underline underline-offset-2"
              >
                {isSignUp ? t('auth.signIn') : t('auth.createAnAccount')}
              </button>
            </p>
          )}
        </form>
      </div>
    </main>
  );
}
