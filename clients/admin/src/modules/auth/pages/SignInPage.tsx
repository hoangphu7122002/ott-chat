import { useEffect, useId, useRef, useState } from 'react';
import type { ChangeEvent, FocusEvent, FormEvent, ReactNode } from 'react';
import { getConfig, getFeatureFlags } from '@admin/configs/env.config';
import { LocaleSwitch, useI18n } from '@admin/shared/i18n';
import type { MessageKey } from '@admin/shared/i18n';
import { useAuth } from '@admin/modules/auth/AuthProvider';
import { isValidAdminEmail } from '@admin/modules/auth/model/access';
import {
  OTP_CODE_LENGTH,
  formatCountdown,
  isValidOtpCode,
  maskEmail,
  resendSecondsLeft,
  sanitiseOtpInput,
} from '@admin/modules/auth/model/otp';
import {
  NOTHING_REVEALED,
  revealAdminErrors,
  validateAdminSignIn,
  visibleAdminErrors,
} from '@admin/modules/auth/model/signInForm';
import type { AdminSignInField } from '@admin/modules/auth/model/signInForm';

const FIELD =
  'block w-full rounded-field border bg-panel-bg px-4 py-2 text-base text-text-primary tap-target';

const PRIMARY_BUTTON =
  'tap-target mt-5 w-full rounded-field bg-accent px-4 py-2 text-sm font-semibold text-accent-contrast aria-disabled:cursor-wait aria-disabled:opacity-60';

const LINK_BUTTON =
  'tap-target inline-flex items-center justify-center text-sm font-medium text-accent-fg underline underline-offset-2';

/** Inline Google G mark — no external icon dependency (copied from clients/web). */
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

/** Focus the node the first time `count` goes above zero, and again each time it grows. */
function useFocusWhenCounted<T extends HTMLElement>(count: number) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (count > 0) ref.current?.focus();
  }, [count]);
  return ref;
}

/**
 * Admin sign-in, with the three ways in the web app has (FR-1.2): email and
 * password, "Continue with Google", and a one-time code emailed to an existing
 * account. What differs from the web is deliberate:
 *
 * - **No account is ever created here.** The code is requested with
 *   `shouldCreateUser: false`, there is no sign-up, and a Google account that has
 *   no admin access is sent to the "not an admin" screen after sign-in.
 * - Every refusal is one generic sentence that never says whether the email
 *   belongs to an admin, or to anyone.
 *
 * Each form keeps the same accessibility behaviour: `autocomplete`, errors next
 * to their field (`aria-invalid` + `aria-describedby`) on blur or submit, one
 * `role="alert"` that **takes focus** when a submit fails, a button that is never
 * disabled up-front and drops a second submit while one is in flight.
 */
export function SignInPage({ reason }: { readonly reason: 'expired' | 'oauth-failed' | null }) {
  const { t } = useI18n();
  const { signInWithGoogle } = useAuth();
  const [mode, setMode] = useState<'password' | 'code'>('password');
  const [googleBusy, setGoogleBusy] = useState(false);
  const [googleFailed, setGoogleFailed] = useState(false);
  const googleInFlight = useRef(false);
  const googleAvailable = getConfig().googleSignInEnabled || getFeatureFlags().USE_MOCK_IDENTITY;

  async function google() {
    if (googleInFlight.current) return;
    googleInFlight.current = true;
    setGoogleBusy(true);
    setGoogleFailed(false);
    const started = await signInWithGoogle().catch(() => false);
    // Started: the browser is on its way to Google (or, in the mock, the guard has moved on).
    if (!started) {
      googleInFlight.current = false;
      setGoogleBusy(false);
      setGoogleFailed(true);
    }
  }

  return (
    <main className="flex min-h-full items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-panel bg-panel-bg p-6 shadow-panel">
        <div className="flex items-start justify-between gap-3">
          <h1 className="text-lg font-semibold">{t('signIn.title')}</h1>
          <LocaleSwitch />
        </div>

        {reason === 'expired' && <p className="mt-3 text-sm text-text-secondary">{t('signIn.expired')}</p>}
        {(reason === 'oauth-failed' || googleFailed) && (
          <p
            role="alert"
            className="mt-3 rounded-field border border-danger px-4 py-3 text-sm font-medium text-danger"
          >
            {t('signIn.oauthFailed')}
          </p>
        )}

        {mode === 'password' ? <PasswordForm /> : <CodeForm onBack={() => setMode('password')} />}

        {googleAvailable && (
          <>
            <div className="my-4 flex items-center gap-3" aria-hidden="true">
              <span className="h-px flex-1 bg-hairline" />
              <span className="text-xs text-text-muted">{t('signIn.or')}</span>
              <span className="h-px flex-1 bg-hairline" />
            </div>
            <button
              type="button"
              onClick={() => void google()}
              aria-disabled={googleBusy}
              aria-busy={googleBusy}
              className="tap-target flex w-full items-center justify-center gap-2.5 rounded-field border border-hairline bg-panel-bg px-4 text-sm font-semibold text-text-primary hover:bg-surface-hover aria-disabled:cursor-wait aria-disabled:opacity-60"
            >
              <GoogleMark />
              <span>{googleBusy ? t('signIn.redirectingToGoogle') : t('signIn.continueWithGoogle')}</span>
            </button>
          </>
        )}

        {mode === 'password' && (
          <div className="mt-4 text-center">
            <button type="button" onClick={() => setMode('code')} className={LINK_BUTTON}>
              {t('signIn.useCode')}
            </button>
          </div>
        )}
      </div>
    </main>
  );
}

/** Email and password: the form the admin app has always had. */
function PasswordForm() {
  const { t } = useI18n();
  const { signIn } = useAuth();
  const formId = useId();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [revealed, setRevealed] = useState(NOTHING_REVEALED);
  const [submitting, setSubmitting] = useState(false);
  const inFlight = useRef(false);
  const [refused, setRefused] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [focusSummary, setFocusSummary] = useState(0);
  const summary = useFocusWhenCounted<HTMLDivElement>(focusSummary);

  const normalisedEmail = email.trim().toLowerCase();
  const errors = validateAdminSignIn(normalisedEmail, password);
  const visible = visibleAdminErrors(revealed, errors);
  const listed = (['email', 'password'] as const).filter((field) => visible[field] !== undefined);
  const summaryOpen = listed.length > 0 || refused;

  const id = (field: AdminSignInField) => `${formId}-${field}`;

  // Not on the way to a button: the error line would push it down between
  // mouse-down and mouse-up and the click would miss.
  const blur = (field: AdminSignInField) => (event: FocusEvent<HTMLInputElement>) => {
    if (event.relatedTarget instanceof HTMLButtonElement) return;
    setRevealed((current) => revealAdminErrors(current, errors, field));
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current) return;
    if (Object.keys(errors).length > 0) {
      setRevealed((current) => revealAdminErrors(current, errors, 'submit'));
      setRefused(false);
      setFocusSummary((count) => count + 1);
      return;
    }
    inFlight.current = true;
    setSubmitting(true);
    setRefused(false);
    const ok = await signIn(normalisedEmail, password).catch(() => false);
    inFlight.current = false;
    // On success the guard moves on and this page unmounts; only a refusal stays here.
    if (!ok) {
      setSubmitting(false);
      setRefused(true);
      setFocusSummary((count) => count + 1);
    }
  }

  const edited = () => setRefused(false);

  return (
    <form noValidate onSubmit={(e) => void submit(e)}>
      {summaryOpen && (
        <div
          ref={summary}
          role="alert"
          tabIndex={-1}
          className="mt-3 rounded-field border border-danger px-4 py-3 text-sm"
        >
          {refused && listed.length === 0 ? (
            <p className="font-medium text-danger">{t('signIn.failed')}</p>
          ) : (
            <>
              <p className="font-semibold text-danger">{t('signIn.fixBelow')}</p>
              <ul className="mt-1.5 list-disc space-y-1 pl-5">
                {listed.map((field) => (
                  <li key={field}>
                    <button
                      type="button"
                      onClick={() => document.getElementById(id(field))?.focus()}
                      className="text-left font-medium text-danger underline underline-offset-2"
                    >
                      {t(visible[field] ?? 'signIn.error.email')}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}

      <Field
        id={id('email')}
        label={t('signIn.email')}
        error={visible.email === undefined ? undefined : t(visible.email)}
      >
        <input
          id={id('email')}
          type="email"
          required
          autoComplete="username"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            edited();
          }}
          onBlur={blur('email')}
          aria-invalid={visible.email === undefined ? undefined : true}
          aria-describedby={visible.email === undefined ? undefined : `${id('email')}-error`}
          className={`${FIELD} ${visible.email === undefined ? 'border-hairline' : 'border-danger'}`}
        />
      </Field>

      <Field
        id={id('password')}
        label={t('signIn.password')}
        error={visible.password === undefined ? undefined : t(visible.password)}
      >
        <div className="relative">
          <input
            id={id('password')}
            type={showPassword ? 'text' : 'password'}
            required
            autoComplete="current-password"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              edited();
            }}
            onBlur={blur('password')}
            aria-invalid={visible.password === undefined ? undefined : true}
            aria-describedby={visible.password === undefined ? undefined : `${id('password')}-error`}
            className={`${FIELD} pr-20 ${visible.password === undefined ? 'border-hairline' : 'border-danger'}`}
          />
          <button
            type="button"
            onClick={() => setShowPassword((shown) => !shown)}
            aria-controls={id('password')}
            className="tap-target absolute inset-y-0 right-0 rounded-field px-3 text-sm font-medium text-text-secondary hover:text-text-primary"
          >
            {showPassword ? t('signIn.hidePassword') : t('signIn.showPassword')}
            <span className="sr-only"> {t('signIn.passwordToggleSuffix')}</span>
          </button>
        </div>
      </Field>

      <button type="submit" aria-disabled={submitting} aria-busy={submitting} className={PRIMARY_BUTTON}>
        {submitting ? t('signIn.submitting') : t('signIn.submit')}
      </button>
    </form>
  );
}

/**
 * The emailed one-time code, in two steps: the address, then the six digits.
 * Asking for a code says the same thing whether or not the address has an account
 * (and never creates one); a wrong or expired code is one sentence.
 */
function CodeForm({ onBack }: { readonly onBack: () => void }) {
  const { t } = useI18n();
  const { requestCode, verifyCode } = useAuth();
  const formId = useId();
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<MessageKey | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const inFlight = useRef(false);
  const [sentAt, setSentAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [focusAlert, setFocusAlert] = useState(0);
  const alertRef = useFocusWhenCounted<HTMLDivElement>(focusAlert);
  const codeInput = useRef<HTMLInputElement>(null);
  const emailId = `${formId}-email`;
  const codeId = `${formId}-code`;

  const normalisedEmail = email.trim().toLowerCase();
  const left = resendSecondsLeft(sentAt, now);

  // One tick a second while a resend is locked: the wait is stated, not hidden.
  useEffect(() => {
    if (step !== 'code') return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [step, sentAt]);

  useEffect(() => {
    if (step === 'code') codeInput.current?.focus();
  }, [step]);

  const fail = (key: MessageKey) => {
    setError(key);
    setFocusAlert((count) => count + 1);
  };

  async function send() {
    if (inFlight.current) return;
    if (!isValidAdminEmail(normalisedEmail)) return fail('signIn.error.email');
    inFlight.current = true;
    setSubmitting(true);
    setError(null);
    await requestCode(normalisedEmail).catch(() => undefined);
    inFlight.current = false;
    setSubmitting(false);
    setCode('');
    setSentAt(Date.now());
    setStep('code');
  }

  async function verify() {
    if (inFlight.current) return;
    if (!isValidOtpCode(code)) return fail('signIn.error.code');
    inFlight.current = true;
    setSubmitting(true);
    setError(null);
    const ok = await verifyCode(normalisedEmail, code).catch(() => false);
    inFlight.current = false;
    // On success the guard moves on and this page unmounts; only a refusal stays here.
    if (!ok) {
      setSubmitting(false);
      fail('signIn.codeInvalid');
    }
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void (step === 'email' ? send() : verify());
  };

  const onCode = (event: ChangeEvent<HTMLInputElement>) => {
    setCode(sanitiseOtpInput(event.target.value));
    setError(null);
  };

  const errorId = `${step === 'email' ? emailId : codeId}-error`;

  return (
    <form noValidate onSubmit={submit}>
      {error !== null && (
        <div
          ref={alertRef}
          role="alert"
          tabIndex={-1}
          className="mt-3 rounded-field border border-danger px-4 py-3 text-sm"
        >
          <p id={errorId} className="font-medium text-danger">
            {t(error)}
          </p>
        </div>
      )}

      {step === 'email' ? (
        <>
          <p className="mt-3 text-sm text-text-secondary">{t('signIn.code.intro')}</p>
          <Field id={emailId} label={t('signIn.email')} error={undefined}>
            <input
              id={emailId}
              type="email"
              required
              autoComplete="username"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setError(null);
              }}
              aria-invalid={error === 'signIn.error.email' ? true : undefined}
              aria-describedby={error === 'signIn.error.email' ? errorId : undefined}
              className={`${FIELD} ${error === 'signIn.error.email' ? 'border-danger' : 'border-hairline'}`}
            />
          </Field>
          <button type="submit" aria-disabled={submitting} aria-busy={submitting} className={PRIMARY_BUTTON}>
            {submitting ? t('signIn.code.sending') : t('signIn.code.send')}
          </button>
        </>
      ) : (
        <>
          <p role="status" className="mt-3 text-sm text-text-secondary">
            {t('signIn.code.sent', { email: maskEmail(normalisedEmail) })}
          </p>
          <Field id={codeId} label={t('signIn.code.label')} error={undefined}>
            <input
              ref={codeInput}
              id={codeId}
              name="code"
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              autoComplete="one-time-code"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="go"
              placeholder={'0'.repeat(OTP_CODE_LENGTH)}
              value={code}
              onChange={onCode}
              aria-invalid={error === null ? undefined : true}
              aria-describedby={error === null ? undefined : errorId}
              className={`${FIELD} text-center font-mono tracking-[0.4em] ${error === null ? 'border-hairline' : 'border-danger'}`}
            />
          </Field>
          <button type="submit" aria-disabled={submitting} aria-busy={submitting} className={PRIMARY_BUTTON}>
            {submitting ? t('signIn.code.verifying') : t('signIn.code.verify')}
          </button>
          <div className="mt-3 text-center">
            <button
              type="button"
              disabled={left > 0}
              onClick={() => void send()}
              className={`${LINK_BUTTON} disabled:cursor-default disabled:text-text-secondary disabled:no-underline`}
            >
              {left > 0
                ? t('signIn.code.resendIn', { time: formatCountdown(left) })
                : t('signIn.code.resend')}
            </button>
            {/* Only the end of the wait is announced; a ticking live region would drown the reader. */}
            <span role="status" className="sr-only">
              {left === 0 ? t('signIn.code.resendReady') : ''}
            </span>
          </div>
        </>
      )}

      <div className="mt-3 text-center">
        <button
          type="button"
          onClick={step === 'code' ? () => setStep('email') : onBack}
          className={LINK_BUTTON}
        >
          {step === 'code' ? t('signIn.code.otherEmail') : t('signIn.usePassword')}
        </button>
      </div>
    </form>
  );
}

function Field({
  id,
  label,
  error,
  children,
}: {
  readonly id: string;
  readonly label: string;
  readonly error: string | undefined;
  readonly children: ReactNode;
}) {
  return (
    <div className="mt-4">
      <label htmlFor={id} className="mb-1 block text-sm font-medium">
        {label}
      </label>
      {children}
      {error !== undefined && (
        <p id={`${id}-error`} className="mt-1.5 text-sm font-medium text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
