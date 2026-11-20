import { useEffect, useId, useRef, useState } from 'react';
import type { FocusEvent, FormEvent, ReactNode } from 'react';
import { OtpCodeInput } from '@web/modules/auth/components/OtpCodeInput';
import { PasswordField } from '@web/modules/auth/components/PasswordField';
import { ResendCodeButton } from '@web/modules/auth/components/ResendCodeButton';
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
  formatCountdown,
  maskEmail,
  normaliseDisplayName,
  shouldShowGoogleSignIn,
  validateNewPasswordForm,
  validateOtpRequestForm,
  validateOtpVerifyForm,
  validatePasswordResetRequestForm,
  validateSignInForm,
  validateSignUpForm,
} from '@web/modules/auth/model/rules';
import type { AuthFormMode } from '@web/modules/auth/model/rules';
import type { PasswordResetOutcome } from '@web/modules/auth/model/passwordFlows';
import { cooldownKey, cooldownSecondsLeft, startCooldown } from '@web/modules/auth/model/resendCooldown';
import type { Cooldown } from '@web/modules/auth/model/resendCooldown';
import { initialFlow, nextFlow } from '@web/modules/auth/model/signInFlow';
import type { CodeOrigin, FlowEvent } from '@web/modules/auth/model/signInFlow';
import { AndroidBanner, ApkDownloadLink } from '@web/modules/download';
import { useI18n } from '@web/shared/i18n';
import type { FailureText, MessageKey } from '@web/shared/i18n';

/**
 * The first screen anyone sees (T12). The landing offers exactly two ways in
 * (D-155, FR-1.1, FR-1.2, FR-1.3): **Continue with Google** and **Sign in with
 * email and password**. Same T0 tokens as the shell: `--color-app-bg` under it,
 * `--color-panel-bg` for the card, `--color-accent` on the one primary action,
 * `--radius-panel` / `--radius-field`, and the base layer's Vietnamese line-height.
 *
 * ### The screens (their order is `model/signInFlow.ts`)
 * 1. `landing` — Google, or the password choice. Nothing else.
 * 2. `password` — email and password, with **Create a new account** (registration
 *    lives here, not beside the landing's choices), *Forgot password?*, and the
 *    emailed code as a minor link.
 * 3. `register` — email, an optional display name, a password and its confirmation.
 * 4. `email` → `code` — the emailed code: an address, then six digits submitted by
 *    themselves at the sixth, a **Verify** fallback, a resend countdown, and *Use
 *    a different email*. The address is carried over, never asked twice (WCAG 3.3.7).
 *    **Google ends on this same code screen**: the app discards Google's session,
 *    emails the code to the address Google vouched for, and the screen's way out
 *    is *Cancel and start over* (that address is not ours to retype).
 * 5. `name` — new accounts that came by an emailed code, decided by the parent from
 *    the *verified session* (`needsProfile`): a display name, and a photo if wanted.
 * 6. `forgotPassword` and `resetPassword` — the recovery link.
 *
 * ### How the form behaves (UX forms slice)
 * - **Errors sit next to their field** and are wired to it (`aria-invalid`,
 *   `aria-describedby`). They appear on blur or submit, then stay live
 *   (`model/auth-form.ts` — pure, tested).
 * - **One error summary**, `role="alert"`, which **receives focus** when a
 *   submit fails — except on the code screen, where focus stays in the code
 *   field (and is selected) so the next attempt is one keystroke away.
 * - **The provider's answer is generic**: `Email hoặc mật khẩu không đúng`
 *   whether the email exists or not (FR-1.2).
 * - **The submit button is never disabled up-front.** An empty form can be
 *   submitted and says what is missing. While a request is in flight it shows
 *   `Đang đăng nhập…`, stays focused, and ignores further submits
 *   (`aria-disabled` + a ref, so a second Enter in the same tick is dropped).
 * - Password and code fields allow paste, carry the right `autocomplete`
 *   (WCAG 2.2 · 3.3.8 accessible authentication).
 *
 * ### Three things here are load-bearing for the browser gate
 * `tests/e2e/support/fixtures.ts` drives every other spec through this form —
 * by the landing's password choice (`showPasswordForm`):
 * 1. the inputs are reachable as `getByLabel('Email')` / `getByLabel('Password')`,
 *    which is why each `<label>` is a sibling of its input carrying no other
 *    text — anything else inside a label joins the accessible name, and the
 *    show/hide button's name is its text, not an `aria-label`;
 * 2. the password screen's primary button's accessible name matches
 *    `/sign in/i` at rest and must *not* while submitting, hence `Signing in…`
 *    (`shell-sign-in.spec.ts`), and every other button on that screen
 *    (`Create a new account`, `Email me a one-time code`, `Back`) deliberately
 *    avoids matching `/sign in/i`. The landing's `Sign in with email and password`
 *    does match, but it is gone from the page before the form exists;
 * 3. a failed password sign-in shows exactly one `role="alert"`, with the same
 *    text for a wrong password and an unknown email (`sweep-01-account.spec.ts`).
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
  /** Password sign-in — the secondary path. */
  onSignIn(email: string, password: string): Promise<void>;
  /**
   * FR-1.1 — Create an account with email and password (the password screen's
   * "Create a new account"). Resolves to a notice when the account needs confirming
   * before it can sign in, else `null` (signed in at once, or failed: `error`).
   */
  onSignUp?(email: string, password: string, displayName?: string): Promise<FailureText | null>;
  /** FR-1.2 — Google OAuth sign-in via Supabase Auth. It always ends on the code step (D-155). */
  onSignInWithOAuth?(provider?: 'google'): Promise<void>;
  /**
   * Google returned and its session was discarded: a code is on its way to `email`
   * and the page opens on the code step. `sentAt` is when the last code went out
   * (`null`: unknown, so "send a new code" is available at once).
   */
  googleCode?: { readonly email: string; readonly sentAt: number | null };
  /** "Send a new code" on that step — to Google's address, never creating an account. */
  onResendGoogleCode?(): Promise<FailureText | null>;
  /** Cancel that step and go back to the landing. */
  onCancelGoogleCode?(): void;
  /** FR-1.2 — Send a 6-digit one-time code to `email`. Resolves to a notice, or `null` when it could not be sent. */
  onRequestEmailOtp(email: string): Promise<FailureText | null>;
  /** FR-1.2 — Verify the 6-digit one-time code sent to `email`. A failure arrives as the `error` prop. */
  onVerifyEmailOtp(email: string, code: string): Promise<void>;
  /**
   * FR-1.7 — Request a password reset email link. Never reveals whether the email
   * exists: `sent` for any address, `rateLimited` (start the wait again) or `failed` (offline).
   */
  onRequestPasswordReset?(email: string): Promise<PasswordResetOutcome>;
  /** FR-1.7 — True when the user arrived via a password recovery link (`PASSWORD_RECOVERY` event). */
  passwordRecovery?: boolean;
  /** FR-1.7 — Set the new password during a recovery session. */
  onCompletePasswordRecovery?(newPassword: string): Promise<boolean>;
  /** The code was right and this account has no name yet: ask for one. Decided from the verified session. */
  needsProfile?: boolean;
  /** Save the chosen name. Resolves to the message to show when it could not be saved, else `null`. */
  onCompleteProfile?(displayName: string): Promise<MessageKey | null>;
  /** The optional photo control for the name step (it needs the signed-in API, so the parent supplies it). */
  photoPicker?: ReactNode;
  /** Leave a half-finished sign-up ("Not you?") from the name step. */
  onSignOut?(): Promise<void>;
  /** Shown above the landing's heading, e.g. "Open this invite in the app?" for an invite link opened signed out. */
  inviteNotice?: ReactNode;
}

const EMPTY_VALUES: AuthFormValues = {
  email: '',
  password: '',
  confirmPassword: '',
  displayName: '',
  otpCode: '',
};

/** The field that should take focus when a screen opens. */
function firstFieldOf(mode: AuthFormMode, email: string): AuthField {
  switch (mode) {
    case 'landing':
    case 'email':
    case 'register':
      return 'email';
    case 'code':
      return 'otpCode';
    case 'name':
      return 'displayName';
    case 'password':
      return email.length > 0 ? 'password' : 'email';
    case 'forgotPassword':
      return 'email';
    case 'resetPassword':
      return 'password';
  }
}

export function SignInPage({
  error,
  onSignIn,
  onSignUp,
  onSignInWithOAuth,
  googleCode,
  onResendGoogleCode,
  onCancelGoogleCode,
  onRequestEmailOtp,
  onVerifyEmailOtp,
  onRequestPasswordReset,
  passwordRecovery = false,
  onCompletePasswordRecovery,
  needsProfile = false,
  onCompleteProfile,
  photoPicker,
  onSignOut,
  inviteNotice,
}: SignInPageProps) {
  const { t, tp, text } = useI18n();
  const formId = useId();
  const start = initialFlow({
    recovery: passwordRecovery,
    needsProfile,
    googleCode: googleCode !== undefined,
  });
  const [mode, setMode] = useState<AuthFormMode>(start.screen);
  // Where the code on the code screen came from: the way out and the resend differ.
  const [origin, setOrigin] = useState<CodeOrigin | null>(start.origin);
  const [values, setValues] = useState<AuthFormValues>(() => ({
    ...EMPTY_VALUES,
    email: googleCode?.email ?? '',
  }));
  const [revealed, setRevealed] = useState(NOTHING_REVEALED);
  // True from the first failed submit of this mode: the summary is listed.
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  // A ref as well as state: two submits in one tick both read `submitting`
  // as false, and a ref is the only thing that drops the second.
  const inFlight = useRef(false);
  const [oauthSubmitting, setOauthSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [notice, setNotice] = useState<FailureText | null>(null);
  // The address a reset link was last sent to: what the confirmation on the forgot screen names.
  const [resetSentTo, setResetSentTo] = useState<string | null>(null);
  // The wait before that address may ask again. Kept across screens (the server's limit does not
  // care that someone went back and returned), cleared only by being over.
  const [resetCooldown, setResetCooldown] = useState<Cooldown | null>(null);
  const [now, setNow] = useState(() => Date.now());
  // The parent's answer to the name step, when it is not the `error` prop.
  const [localAnswer, setLocalAnswer] = useState<MessageKey | null>(null);
  // `Date.now()` of the last code sent — what the resend countdown counts from.
  const [codeSentAt, setCodeSentAt] = useState(0);
  // The provider's answer belongs to the attempt that earned it: it is hidden
  // while the next attempt runs and as soon as the person edits anything.
  const [answerHidden, setAnswerHidden] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [focusSummary, setFocusSummary] = useState(0);
  const summary = useRef<HTMLDivElement>(null);
  const codeInput = useRef<HTMLInputElement>(null);
  const lastScreen = useRef<AuthFormMode | null>(null);
  // `go` is called from effects and promise callbacks: it reads the current screen from here, not from a stale closure.
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const originRef = useRef(origin);
  originRef.current = origin;

  useEffect(() => {
    if (passwordRecovery) go('recovery');
  }, [passwordRecovery]);

  useEffect(() => {
    if (needsProfile) go('needsProfile');
  }, [needsProfile]);

  // Google's code step opens when the app says a code is waiting, and closes with it.
  const googleEmail = googleCode?.email;
  useEffect(() => {
    if (googleEmail !== undefined) {
      setValues((current) => ({ ...current, email: googleEmail, otpCode: '' }));
      go('googleCodeStarted');
    } else {
      go('googleCodeCancelled');
    }
  }, [googleEmail]);

  // Each screen opens with its one task under the cursor (autofocus, for the
  // phone keyboard too) — except the very first, where the keyboard would
  // cover the Google button before anyone chose a way in.
  useEffect(() => {
    // `lastScreen` rather than a "first render" flag: React's dev-mode double
    // effect run must not look like a second screen.
    if (lastScreen.current === mode) return;
    const wasFirst = lastScreen.current === null;
    lastScreen.current = mode;
    if (wasFirst && mode === 'landing') return;
    document.getElementById(`${formId}-${firstFieldOf(mode, values.email)}`)?.focus();
    // Only a change of screen moves focus, not typing.
  }, [mode]);

  useEffect(() => {
    if (focusSummary === 0) return;
    // On the code screen focus stays in the code field: the alert is announced
    // by its role, and the next attempt should be one keystroke away.
    if (mode === 'code') {
      codeInput.current?.focus();
      codeInput.current?.select();
    } else {
      summary.current?.focus();
    }
    // Same: only a failed attempt moves focus.
  }, [focusSummary]);

  // One timer while a wait is running: the label's number comes from the clock, not from counting ticks.
  const waiting = resetCooldown !== null && resetCooldown.endsAt > now;
  useEffect(() => {
    if (!waiting) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [waiting, resetCooldown]);

  const isLanding = mode === 'landing';
  const isRegister = mode === 'register';
  const isEmail = mode === 'email';
  const isCode = mode === 'code';
  const isName = mode === 'name';
  const isPassword = mode === 'password';
  const isForgotPassword = mode === 'forgotPassword';
  const isResetPassword = mode === 'resetPassword';

  const errors = validateFields(mode, values);
  const visible = visibleErrors(revealed, errors);
  const items = summaryOpen ? summaryItems(mode, visible) : [];
  const answerKey = error ?? localAnswer;
  const answer = answerKey !== null && !answerHidden ? t(answerKey) : null;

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
    setResetSentTo(null);
    setLocalAnswer(null);
    setAnswerHidden(true);
  }

  /** Moves by a named event (`model/signInFlow.ts`): which screen comes next is that file's to say. */
  function go(event: FlowEvent) {
    const next = nextFlow({ screen: modeRef.current, origin: originRef.current }, event);
    if (next.screen === modeRef.current && next.origin === originRef.current) return;
    modeRef.current = next.screen;
    originRef.current = next.origin;
    setOrigin(next.origin);
    goTo(next.screen);
  }

  /** The request each screen makes once the form is valid, or `null` when this page was not given the means. */
  const request = (current: AuthFormValues): Promise<void> | null => {
    if (isResetPassword) {
      const check = validateNewPasswordForm(current.password, current.confirmPassword);
      if (!check.ok || !onCompletePasswordRecovery) return null;
      return onCompletePasswordRecovery(check.newPassword).then(() => undefined);
    }

    if (isForgotPassword) {
      const check = validatePasswordResetRequestForm(current.email);
      if (!check.ok || !onRequestPasswordReset) return null;
      // Still waiting for this address: the button says so, and a press does nothing.
      if (cooldownSecondsLeft(resetCooldown, check.email, Date.now()) > 0) return null;
      setResetSentTo(null);
      return onRequestPasswordReset(check.email).then((outcome) => {
        const at = Date.now();
        setNow(at);
        setField('email', check.email);
        if (outcome.kind === 'failed') {
          setLocalAnswer(outcome.errorKey);
          return;
        }
        // Sent, or told to slow down: either way the next press is a minute away.
        setResetCooldown(startCooldown(check.email, at));
        if (outcome.kind === 'rateLimited') setLocalAnswer('auth.error.rateLimited');
        else setResetSentTo(check.email);
      });
    }

    if (isRegister) {
      const name = current.displayName.trim();
      const check = validateSignUpForm(current.email, current.password, name.length > 0 ? name : undefined);
      if (!check.ok || !onSignUp) return null;
      return onSignUp(check.email, check.password, check.displayName).then((sentNotice) => {
        // An account that needs confirming cannot sign in yet: back to the password screen, with the notice.
        if (sentNotice !== null) {
          setValues((existing) => ({ ...existing, email: check.email, password: '', confirmPassword: '' }));
          go('back');
          setNotice(sentNotice);
        }
      });
    }

    if (isEmail) {
      const check = validateOtpRequestForm(current.email);
      if (!check.ok) return null;
      return onRequestEmailOtp(check.email).then((sentNotice) => {
        if (sentNotice !== null) {
          setValues((existing) => ({ ...existing, email: check.email, otpCode: '' }));
          setCodeSentAt(Date.now());
          go('codeSent');
          setNotice(sentNotice);
        }
      });
    }

    if (isCode) {
      const check = validateOtpVerifyForm(current.email, current.otpCode);
      if (!check.ok) return null;
      return onVerifyEmailOtp(check.email, check.code);
    }

    if (isName) {
      const name = normaliseDisplayName(current.displayName);
      if (name === null || !onCompleteProfile) return null;
      return onCompleteProfile(name).then(setLocalAnswer);
    }

    const check = validateSignInForm(current.email, current.password);
    if (!check.ok) return null;
    return onSignIn(check.email, check.password);
  };

  const submit = (current: AuthFormValues) => {
    // Double submit: a second Enter, a second tap, auto-submit racing the
    // Verify button, or the button while Google runs.
    if (inFlight.current || oauthSubmitting || resending) return;
    setNotice(null);
    setLocalAnswer(null);

    const found = validateFields(mode, current);
    if (Object.keys(found).length > 0) {
      setRevealed((existing) => reveal(existing, found, { type: 'submit' }));
      setSummaryOpen(true);
      setAnswerHidden(true);
      setFocusSummary((count) => count + 1);
      return;
    }

    setSummaryOpen(false);
    const pending = request(current);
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

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    submit(values);
  };

  /** The sixth digit arrived — typed, pasted or autofilled: no button press needed. */
  const handleCodeComplete = (code: string) => submit({ ...values, otpCode: code });

  const handleGoogleSignIn = () => {
    if (!onSignInWithOAuth || inFlight.current || oauthSubmitting) return;
    setNotice(null);
    setAnswerHidden(true);
    setOauthSubmitting(true);
    void onSignInWithOAuth('google').finally(() => setOauthSubmitting(false));
  };

  const handleResend = () => {
    if (inFlight.current || resending) return;
    const check = validateOtpRequestForm(values.email);
    if (!check.ok) return;
    setResending(true);
    setNotice(null);
    setAnswerHidden(true);
    // After Google the new code goes to Google's address and never creates an account.
    const asked =
      origin === 'google' && onResendGoogleCode !== undefined
        ? onResendGoogleCode()
        : onRequestEmailOtp(check.email);
    void asked
      .then((sentNotice) => {
        if (sentNotice === null) return;
        setValues((existing) => ({ ...existing, otpCode: '' }));
        setCodeSentAt(Date.now());
        setNotice(sentNotice);
        codeInput.current?.focus();
      })
      .finally(() => {
        setResending(false);
        setAnswerHidden(false);
      });
  };

  const useDifferentEmail = () => {
    setValues((current) => ({ ...current, otpCode: '' }));
    go('differentEmail');
  };

  const cancelGoogleCode = () => {
    setValues((current) => ({ ...current, otpCode: '' }));
    onCancelGoogleCode?.();
    go('googleCodeCancelled');
  };

  const title = isLanding
    ? t('auth.landingTitle')
    : isRegister
      ? t('auth.registerTitle')
      : isResetPassword
        ? t('auth.resetPasswordTitle')
        : isForgotPassword
          ? t('auth.forgotTitle')
          : isName
            ? t('auth.nameTitle')
            : isCode
              ? t('auth.codeTitle')
              : isPassword
                ? t('auth.passwordTitle')
                : t('auth.emailTitle');

  const tagline = isLanding
    ? t('auth.landingTagline')
    : isRegister
      ? t('auth.registerTagline')
      : isResetPassword
        ? t('auth.resetPasswordTagline')
        : isForgotPassword
          ? t('auth.forgotTagline')
          : isName
            ? t('auth.nameTagline')
            : isCode
              ? origin === 'google'
                ? t('auth.google.codeTagline', { email: maskEmail(values.email) })
                : t('auth.codeTagline', { email: maskEmail(values.email) })
              : isPassword
                ? t('auth.passwordTagline')
                : t('auth.emailTagline');

  const idleLabel = isRegister
    ? t('auth.registerSubmit')
    : isResetPassword
      ? t('auth.updatePassword')
      : isForgotPassword
        ? t('auth.sendResetLink')
        : isCode
          ? t('auth.verifyCode')
          : isPassword
            ? t('auth.signIn')
            : t('auth.continue');

  const busyLabel = isRegister
    ? t('auth.creatingAccount')
    : isResetPassword
      ? t('auth.updatingPassword')
      : isForgotPassword
        ? t('auth.sendingResetLink')
        : isName
          ? t('auth.savingProfile')
          : isCode
            ? t('auth.verifyingCode')
            : isPassword
              ? t('auth.signingIn')
              : t('auth.sendingCode');

  const resetSecondsLeft = isForgotPassword ? cooldownSecondsLeft(resetCooldown, values.email, now) : 0;
  const resetCooling = resetSecondsLeft > 0;
  // "Resend" only once a link went to the address now in the field; edit it and this is a fresh send.
  const resetResend = resetSentTo !== null && cooldownKey(resetSentTo) === cooldownKey(values.email);
  // Announced once, when the wait is over: a live region ticking every second would drown a screen reader.
  const resetReady =
    isForgotPassword &&
    resetCooldown !== null &&
    resetCooldown.key === cooldownKey(values.email) &&
    !resetCooling;
  const busy = submitting || oauthSubmitting || resending;
  const showGoogle = shouldShowGoogleSignIn(mode, onSignInWithOAuth !== undefined);

  const googleButton = showGoogle ? (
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
  ) : null;

  return (
    <main className="flex min-h-full w-full flex-col items-center justify-center bg-app-bg px-5 py-10">
      <div className="w-full max-w-sm">
        {isLanding && inviteNotice}
        <div className="mb-6 flex flex-col items-center gap-3 text-center">
          <AppMark />
          <div>
            <p className="text-sm font-semibold text-text-secondary">{t('auth.appName')}</p>
            <h1 className="mt-1 text-2xl font-semibold text-text-primary">{title}</h1>
            <p className="mt-1 text-sm text-text-secondary">{tagline}</p>
          </div>
        </div>

        <form
          noValidate
          onSubmit={handleSubmit}
          className="space-y-4 rounded-panel border border-hairline bg-panel-bg p-5 shadow-panel sm:p-6"
        >
          {/* The one error summary. It receives focus when a submit fails (not
              on the code screen — see above), so a screen reader reads it and a
              keyboard user starts from it; each entry moves focus to its field.
              At most one `role="alert"` is on the page: field messages below are
              plain text tied to their input. */}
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

          {/* The landing: exactly two ways in. Google leads (no password to remember); it ends on
              an emailed code all the same (D-155). Everything else is behind the second choice. */}
          {isLanding && googleButton}
          {isLanding && (
            <button
              type="button"
              onClick={() => go('choosePassword')}
              className="h-tap w-full rounded-field bg-accent px-4 text-base font-semibold text-accent-contrast transition-colors hover:bg-accent-strong"
            >
              {t('auth.withPassword')}
            </button>
          )}

          {(isEmail || isPassword || isForgotPassword || isRegister) && (
            <TextField
              id={fieldId('email')}
              label={t('auth.email')}
              type="email"
              inputMode="email"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              required
              autoComplete={autocompleteFor(mode, 'email')}
              placeholder={t('auth.emailPlaceholder')}
              value={values.email}
              onChange={(event) => setField('email', event.target.value)}
              onBlur={blur('email')}
              error={errorFor('email')}
            />
          )}

          {isRegister && (
            <TextField
              id={fieldId('displayName')}
              label={t('profile.displayName')}
              type="text"
              maxLength={DISPLAY_NAME_MAX + 10}
              autoComplete={autocompleteFor(mode, 'displayName')}
              placeholder={t('auth.displayNamePlaceholder')}
              hint={t('auth.registerNameHint')}
              value={values.displayName}
              onChange={(event) => setField('displayName', event.target.value)}
              onBlur={blur('displayName')}
              error={errorFor('displayName')}
            />
          )}

          {(isPassword || isResetPassword || isRegister) && (
            <PasswordField
              id={fieldId('password')}
              label={isResetPassword ? t('auth.newPassword') : t('auth.password')}
              required
              autoComplete={autocompleteFor(mode, 'password')}
              value={values.password}
              onChange={(event) => setField('password', event.target.value)}
              onBlur={blur('password')}
              error={errorFor('password')}
              hint={isResetPassword || isRegister ? t('auth.passwordHint') : undefined}
              revealed={showPassword}
              onRevealedChange={setShowPassword}
            />
          )}

          {(isResetPassword || isRegister) && (
            <PasswordField
              id={fieldId('confirmPassword')}
              label={t('auth.confirmPassword')}
              required
              autoComplete={autocompleteFor(mode, 'confirmPassword')}
              value={values.confirmPassword}
              onChange={(event) => setField('confirmPassword', event.target.value)}
              onBlur={blur('confirmPassword')}
              error={errorFor('confirmPassword')}
              revealed={showConfirmPassword}
              onRevealedChange={setShowConfirmPassword}
            />
          )}

          {isPassword && onRequestPasswordReset !== undefined && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => go('chooseForgotPassword')}
                className="tap-area text-sm font-medium text-text-secondary underline underline-offset-2 hover:text-text-primary"
              >
                {t('auth.forgotPassword')}
              </button>
            </div>
          )}

          {isCode && (
            <OtpCodeInput
              id={fieldId('otpCode')}
              label={t('auth.otpCode')}
              hint={t('auth.codeHint')}
              value={values.otpCode}
              onChange={(code) => setField('otpCode', code)}
              onComplete={handleCodeComplete}
              error={errorFor('otpCode')}
              invalid={answer !== null && answer !== ''}
              busy={submitting}
              inputRef={codeInput}
            />
          )}

          {isName && (
            <>
              <TextField
                id={fieldId('displayName')}
                label={t('profile.displayName')}
                type="text"
                required
                maxLength={DISPLAY_NAME_MAX + 10}
                autoComplete={autocompleteFor(mode, 'displayName')}
                placeholder={t('auth.displayNamePlaceholder')}
                hint={t('auth.nameHint')}
                value={values.displayName}
                onChange={(event) => setField('displayName', event.target.value)}
                onBlur={blur('displayName')}
                error={errorFor('displayName')}
              />
              {photoPicker !== undefined && (
                <section aria-labelledby={`${formId}-photo`} className="space-y-2">
                  <h2 id={`${formId}-photo`} className="text-sm font-medium text-text-secondary">
                    {t('auth.photoTitle')}
                  </h2>
                  {photoPicker}
                  <p className="text-xs text-text-muted">{t('auth.photoHint')}</p>
                </section>
              )}
            </>
          )}

          {/* The one confirmation of a sent link. The region is on the page before its text arrives,
              so a screen reader announces the text when it is added. */}
          {isForgotPassword && (
            <div role="status" aria-live="polite">
              {resetSentTo !== null && (
                <p className="rounded-field border border-accent bg-accent-soft px-4 py-3 text-sm font-medium text-accent-fg">
                  {t('auth.resetLinkSentTo', { email: resetSentTo })}
                </p>
              )}
            </div>
          )}
          {isForgotPassword && (
            <p role="status" className="sr-only">
              {resetReady ? t('auth.resetResendReady') : ''}
            </p>
          )}
          {notice !== null && !isForgotPassword && (
            <p role="status" className="text-sm text-text-secondary">
              {text(notice)}
            </p>
          )}
          {isCode && (
            <p role="status" className="sr-only">
              {submitting ? t('auth.checkingCode') : ''}
            </p>
          )}

          {/* Not `disabled`: an empty form can be submitted and says what is
              missing, and the button keeps focus while the request runs. */}
          {!isLanding && (
            <button
              type="submit"
              aria-disabled={busy || resetCooling}
              aria-busy={submitting}
              className="h-tap w-full rounded-field bg-accent px-4 text-base font-semibold text-accent-contrast transition-colors hover:bg-accent-strong aria-disabled:cursor-wait aria-disabled:opacity-60 aria-disabled:hover:bg-accent"
            >
              {submitting
                ? busyLabel
                : resetCooling
                  ? t('auth.resendLinkIn', { time: formatCountdown(resetSecondsLeft) })
                  : isForgotPassword && resetResend
                    ? t('auth.resendResetLink')
                    : idleLabel}
            </button>
          )}

          {isLanding && <p className="text-center text-xs text-text-muted">{t('auth.termsNotice')}</p>}

          {/* Registration lives here, one step inside the password screen: it is a thing a person
              does once, not one of the two ways to sign in. */}
          {isPassword && onSignUp !== undefined && (
            <button
              type="button"
              onClick={() => go('chooseRegister')}
              className="h-tap w-full rounded-field border border-hairline bg-panel-bg px-4 text-sm font-semibold text-text-primary transition-colors hover:bg-surface-hover"
            >
              {t('auth.createAccount')}
            </button>
          )}

          {isPassword && (
            <div className="flex flex-col items-center gap-1 text-center text-sm">
              <button
                type="button"
                onClick={() => go('chooseEmailCode')}
                className="tap-area inline-block font-medium text-text-secondary underline underline-offset-2 hover:text-text-primary"
              >
                {t('auth.useEmailCode')}
              </button>
              <button
                type="button"
                onClick={() => go('back')}
                className="tap-area inline-block font-medium text-text-secondary underline underline-offset-2 hover:text-text-primary"
              >
                {t('auth.back')}
              </button>
            </div>
          )}

          {isRegister && (
            <>
              <p className="text-center text-xs text-text-muted">{t('auth.termsNotice')}</p>
              <div className="flex justify-center text-center text-sm">
                <button
                  type="button"
                  onClick={() => go('back')}
                  className="tap-area inline-block font-medium text-text-secondary underline underline-offset-2 hover:text-text-primary"
                >
                  {t('auth.backToSignIn')}
                </button>
              </div>
            </>
          )}

          {isEmail && (
            <>
              <p className="text-center text-xs text-text-muted">{t('auth.termsNotice')}</p>
              <div className="flex justify-center text-center text-sm">
                <button
                  type="button"
                  onClick={() => go('back')}
                  className="tap-area inline-block font-medium text-text-secondary underline underline-offset-2 hover:text-text-primary"
                >
                  {t('auth.back')}
                </button>
              </div>
            </>
          )}

          {isCode && (
            <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-1 text-center">
              <ResendCodeButton
                sentAt={origin === 'google' ? (googleCode?.sentAt ?? 0) : codeSentAt}
                onResend={handleResend}
                busy={resending}
              />
              {/* After Google the address is Google's to give: the way out is Cancel, not retyping it. */}
              <button
                type="button"
                onClick={origin === 'google' ? cancelGoogleCode : useDifferentEmail}
                className="tap-area inline-block text-sm font-medium text-text-secondary underline underline-offset-2 hover:text-text-primary"
              >
                {origin === 'google' ? t('auth.google.cancel') : t('auth.differentEmail')}
              </button>
            </div>
          )}

          {isForgotPassword && (
            <div className="flex items-center justify-center text-center text-sm">
              <button
                type="button"
                onClick={() => go('back')}
                className="tap-area inline-block font-medium text-text-secondary underline underline-offset-2 hover:text-text-primary"
              >
                {t('auth.backToSignIn')}
              </button>
            </div>
          )}

          {isName && onSignOut !== undefined && (
            <div className="flex justify-center text-center text-sm">
              <button
                type="button"
                onClick={() => void onSignOut()}
                className="tap-area inline-block font-medium text-text-secondary underline underline-offset-2 hover:text-text-primary"
              >
                {t('auth.notYou')}
              </button>
            </div>
          )}
        </form>
        {/* Landing only: the later steps are mid-task, and a link out would lose the form. */}
        {isLanding && (
          <div className="mt-6 flex flex-col items-center gap-3">
            <AndroidBanner />
            <ApkDownloadLink />
          </div>
        )}
      </div>
    </main>
  );
}
