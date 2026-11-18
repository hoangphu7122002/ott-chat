import { useEffect, useId, useRef, useState } from 'react';
import type { FocusEvent, FormEvent } from 'react';
import { PasswordField } from '@web/modules/auth/components/PasswordField';
import { TextField } from '@web/modules/auth/components/TextField';
import {
  NOTHING_REVEALED,
  autocompleteFor,
  reveal,
  summaryItems,
  validateFields,
  visibleErrors,
} from '@web/modules/auth/model/auth-form';
import type { AuthField, AuthFormValues } from '@web/modules/auth/model/auth-form';
import {
  DISPLAY_NAME_MAX,
  OTP_CODE_LENGTH,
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
 * ### How the form behaves (UX forms slice)
 * - **Errors sit next to their field** and are wired to it (`aria-invalid`,
 *   `aria-describedby`). They appear on blur or submit, then stay live
 *   (`model/auth-form.ts` — pure, tested).
 * - **One error summary** at the top of the form, `role="alert"`, which
 *   **receives focus** when a submit fails — for a field error (its entries
 *   jump to the field) and for the provider's answer alike.
 * - **The provider's answer is generic**: `Email hoặc mật khẩu không đúng`
 *   whether the email exists or not (FR-1.2).
 * - **The submit button is never disabled up-front.** An empty form can be
 *   submitted and says what is missing. While a request is in flight it shows
 *   `Đang đăng nhập…`, stays focused, and ignores further submits
 *   (`aria-disabled` + a ref, so a second Enter in the same tick is dropped).
 * - Password fields allow paste, carry the right `autocomplete`, and have a
 *   show/hide button (WCAG 2.2 · 3.3.8 accessible authentication).
 *
 * ### Three things here are load-bearing for the browser gate
 * `tests/e2e/support/fixtures.ts` drives every other spec through this form:
 * 1. the inputs are reachable as `getByLabel('Email')` / `getByLabel('Password')`,
 *    which is why each `<label>` is a sibling of its input carrying no other
 *    text — anything else inside a label joins the accessible name, and the
 *    show/hide button's name is its text, not an `aria-label`;
 * 2. the primary button's accessible name matches `/sign in/i` at rest and must
 *    *not* while submitting, hence `Signing in…` (`shell-sign-in.spec.ts`), and
 *    secondary buttons (`Continue with Google`, `Email me a one-time code`,
 *    `Create an account`) deliberately avoid matching `/sign in/i`;
 * 3. a failed sign-in shows exactly one `role="alert"`, with the same text for
 *    a wrong password and an unknown email (`sweep-01-account.spec.ts`).
 */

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

const EMPTY_VALUES: AuthFormValues = {
  email: '',
  password: '',
  confirmPassword: '',
  displayName: '',
  otpCode: '',
};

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
  const { t, tp, text } = useI18n();
  const formId = useId();
  const [mode, setMode] = useState<AuthFormMode>(() => (passwordRecovery ? 'resetPassword' : 'signIn'));
  const [values, setValues] = useState<AuthFormValues>(EMPTY_VALUES);
  const [revealed, setRevealed] = useState(NOTHING_REVEALED);
  // True from the first failed submit of this mode: the summary is listed.
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  // A ref as well as state: two submits in one tick both read `submitting`
  // as false, and a ref is the only thing that drops the second.
  const inFlight = useRef(false);
  const [oauthSubmitting, setOauthSubmitting] = useState(false);
  const [notice, setNotice] = useState<FailureText | null>(null);
  // The provider's answer belongs to the attempt that earned it: it is hidden
  // while the next attempt runs and as soon as the person edits anything.
  const [answerHidden, setAnswerHidden] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [focusSummary, setFocusSummary] = useState(0);
  const summary = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (passwordRecovery) goTo('resetPassword');
  }, [passwordRecovery]);

  useEffect(() => {
    if (focusSummary > 0) summary.current?.focus();
  }, [focusSummary]);

  const isSignUp = mode === 'signUp';
  const isOtpRequest = mode === 'otpRequest';
  const isOtpVerify = mode === 'otpVerify';
  const isOtp = isOtpRequest || isOtpVerify;
  const isForgotPassword = mode === 'forgotPassword';
  const isResetPassword = mode === 'resetPassword';

  const errors = validateFields(mode, values);
  const visible = visibleErrors(revealed, errors);
  const items = summaryOpen ? summaryItems(mode, visible) : [];
  const answer = error !== null && !answerHidden ? t(error) : null;

  const fieldId = (field: AuthField) => `${formId}-${field}`;
  const errorFor = (field: AuthField): string | undefined => {
    const key = visible[field];
    return key === undefined ? undefined : t(key);
  };

  const setField = (field: AuthField, value: string) => {
    setValues((current) => ({ ...current, [field]: value }));
    setAnswerHidden(true);
  };
  // Leaving a field reveals its error — unless focus is going to a button. The
  // error line would push the button down between mouse-down and mouse-up and
  // the click would land on whatever slid under the pointer. Submit reveals
  // everything anyway, and a mode switch starts clean.
  const blur = (field: AuthField) => (event: FocusEvent<HTMLInputElement>) => {
    if (event.relatedTarget instanceof HTMLButtonElement) return;
    setRevealed((current) => reveal(current, errors, { type: 'blur', field }));
  };

  /** A new screen of the form starts clean: no stale errors, no stale answer. */
  function goTo(next: AuthFormMode) {
    setMode(next);
    setRevealed(NOTHING_REVEALED);
    setSummaryOpen(false);
    setNotice(null);
    setAnswerHidden(true);
  }

  /** The request each mode makes once the form is valid, or `null` when this page was not given the means. */
  const request = (): Promise<void> | null => {
    if (isResetPassword) {
      const check = validateNewPasswordForm(values.password, values.confirmPassword);
      if (!check.ok || !onCompletePasswordRecovery) return null;
      return onCompletePasswordRecovery(check.newPassword).then(() => undefined);
    }

    if (isForgotPassword) {
      const check = validatePasswordResetRequestForm(values.email);
      if (!check.ok || !onRequestPasswordReset) return null;
      return onRequestPasswordReset(check.email).then((sentNotice) => {
        if (sentNotice !== null) {
          setField('email', check.email);
          setNotice(sentNotice);
        }
      });
    }

    if (isOtpRequest) {
      const check = validateOtpRequestForm(values.email);
      if (!check.ok || !onRequestEmailOtp) return null;
      return onRequestEmailOtp(check.email).then((sentNotice) => {
        if (sentNotice !== null) {
          setValues((current) => ({ ...current, email: check.email, otpCode: '' }));
          goTo('otpVerify');
          setNotice(sentNotice);
        }
      });
    }

    if (isOtpVerify) {
      const check = validateOtpVerifyForm(values.email, values.otpCode);
      if (!check.ok || !onVerifyEmailOtp) return null;
      return onVerifyEmailOtp(check.email, check.code);
    }

    if (isSignUp) {
      const check = validateSignUpForm(values.email, values.password, values.displayName);
      if (!check.ok) return null;
      return onSignUp(check.email, check.password, check.displayName).then(setNotice);
    }

    const check = validateSignInForm(values.email, values.password);
    if (!check.ok) return null;
    return onSignIn(check.email, check.password);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // Double submit: a second Enter, a second tap, or the button while Google runs.
    if (inFlight.current || oauthSubmitting) return;
    setNotice(null);

    const found = validateFields(mode, values);
    if (Object.keys(found).length > 0) {
      setRevealed((current) => reveal(current, found, { type: 'submit' }));
      setSummaryOpen(true);
      setAnswerHidden(true);
      setFocusSummary((count) => count + 1);
      return;
    }

    setSummaryOpen(false);
    const pending = request();
    if (pending === null) return;

    inFlight.current = true;
    setSubmitting(true);
    setAnswerHidden(true);
    void pending.finally(() => {
      inFlight.current = false;
      setSubmitting(false);
      // The provider's answer, if there is one, now belongs to this attempt.
      setAnswerHidden(false);
      setFocusSummary((count) => count + 1);
    });
  };

  const handleGoogleSignIn = () => {
    if (!onSignInWithOAuth || inFlight.current || oauthSubmitting) return;
    setNotice(null);
    setAnswerHidden(true);
    setOauthSubmitting(true);
    void onSignInWithOAuth('google').finally(() => setOauthSubmitting(false));
  };

  const switchSignInSignUp = () => goTo(isSignUp ? 'signIn' : 'signUp');

  const toggleOtpMode = () => {
    setValues((current) => ({ ...current, otpCode: '' }));
    goTo(isOtp ? 'signIn' : 'otpRequest');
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
            ? t('auth.otpVerifyTagline', { email: values.email })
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

  const busy = submitting || oauthSubmitting;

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
          {/* The one error summary. It receives focus when a submit fails, so a
              screen reader reads it and a keyboard user starts from it; each
              entry moves focus to its field. At most one `role="alert"` is on
              the page: field messages below are plain text tied to their input. */}
          {(answer !== null && answer !== '') || items.length > 0 ? (
            <div
              ref={summary}
              role="alert"
              tabIndex={-1}
              className="rounded-field border border-danger px-4 py-3 text-sm"
            >
              {answer !== null && answer !== '' ? (
                <p className="font-medium text-danger">{answer}</p>
              ) : (
                <>
                  <p className="font-semibold text-danger">{tp('auth.errorSummary', items.length)}</p>
                  <ul className="mt-1.5 list-disc space-y-1 pl-5">
                    {items.map((item) => (
                      <li key={item.field}>
                        <button
                          type="button"
                          onClick={() => document.getElementById(fieldId(item.field))?.focus()}
                          className="text-left font-medium text-danger underline underline-offset-2"
                        >
                          {t(item.key)}
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          ) : null}

          {!isResetPassword && (
            <TextField
              id={fieldId('email')}
              label={t('auth.email')}
              type="email"
              required
              autoComplete={autocompleteFor(mode, 'email')}
              placeholder={t('auth.emailPlaceholder')}
              value={values.email}
              onChange={(event) => setField('email', event.target.value)}
              onBlur={blur('email')}
              error={errorFor('email')}
            />
          )}

          {!isOtp && !isForgotPassword && (
            <PasswordField
              id={fieldId('password')}
              label={isResetPassword ? t('auth.newPassword') : t('auth.password')}
              required
              autoComplete={autocompleteFor(mode, 'password')}
              value={values.password}
              onChange={(event) => setField('password', event.target.value)}
              onBlur={blur('password')}
              error={errorFor('password')}
              hint={isSignUp || isResetPassword ? t('auth.passwordHint') : undefined}
              revealed={showPassword}
              onRevealedChange={setShowPassword}
            />
          )}

          {isResetPassword && (
            <TextField
              id={fieldId('confirmPassword')}
              label={t('auth.confirmPassword')}
              type={showPassword ? 'text' : 'password'}
              required
              autoComplete={autocompleteFor(mode, 'confirmPassword')}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={values.confirmPassword}
              onChange={(event) => setField('confirmPassword', event.target.value)}
              onBlur={blur('confirmPassword')}
              error={errorFor('confirmPassword')}
            />
          )}

          {mode === 'signIn' && onRequestPasswordReset !== undefined && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => goTo('forgotPassword')}
                className="tap-area text-sm font-medium text-text-secondary underline underline-offset-2 hover:text-text-primary"
              >
                {t('auth.forgotPassword')}
              </button>
            </div>
          )}

          {isSignUp && (
            <TextField
              id={fieldId('displayName')}
              label={t('profile.displayName')}
              type="text"
              maxLength={DISPLAY_NAME_MAX + 10}
              autoComplete={autocompleteFor(mode, 'displayName')}
              placeholder={t('auth.displayNamePlaceholder')}
              value={values.displayName}
              onChange={(event) => setField('displayName', event.target.value)}
              onBlur={blur('displayName')}
              error={errorFor('displayName')}
            />
          )}

          {isOtpVerify && (
            <TextField
              id={fieldId('otpCode')}
              label={t('auth.otpCode')}
              type="text"
              inputMode="numeric"
              autoComplete={autocompleteFor(mode, 'otpCode')}
              maxLength={OTP_CODE_LENGTH}
              placeholder={t('auth.otpCodePlaceholder')}
              value={values.otpCode}
              onChange={(event) => setField('otpCode', event.target.value)}
              onBlur={blur('otpCode')}
              error={errorFor('otpCode')}
            />
          )}

          {notice !== null && (
            <p role="status" className="text-sm text-text-secondary">
              {text(notice)}
            </p>
          )}

          {/* Not `disabled`: an empty form can be submitted and says what is
              missing, and the button keeps focus while the request runs. */}
          <button
            type="submit"
            aria-disabled={busy}
            aria-busy={submitting}
            className="h-tap w-full rounded-field bg-accent px-4 text-base font-semibold text-accent-contrast transition-colors hover:bg-accent-strong aria-disabled:cursor-wait aria-disabled:opacity-60 aria-disabled:hover:bg-accent"
          >
            {submitting ? busyLabel : idleLabel}
          </button>

          {shouldShowGoogleSignIn(mode, onSignInWithOAuth !== undefined) && (
            <button
              type="button"
              onClick={handleGoogleSignIn}
              aria-disabled={busy}
              aria-busy={oauthSubmitting}
              className="flex h-tap w-full items-center justify-center gap-2.5 rounded-field border border-hairline bg-panel-bg px-4 text-sm font-semibold text-text-primary transition-colors hover:bg-surface-hover aria-disabled:cursor-wait aria-disabled:opacity-60"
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
                    setValues((current) => ({ ...current, otpCode: '' }));
                    goTo('otpRequest');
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
                onClick={() => goTo('signIn')}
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
