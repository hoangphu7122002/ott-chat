import { useEffect, useId, useRef, useState } from 'react';
import type { ChangeEvent, FocusEvent, FormEvent, ReactNode } from 'react';
import { getConfig, getFeatureFlags } from '@admin/configs/env.config';
import { LocaleSwitch, useI18n } from '@admin/shared/i18n';
import type { MessageKey } from '@admin/shared/i18n';
import { useAuth } from '@admin/modules/auth/AuthProvider';
import { isValidAdminEmail } from '@admin/modules/auth/model/access';
import { LANDING, initialFlow, nextFlow } from '@admin/modules/auth/model/signInFlow';
import type { Flow, FlowEvent } from '@admin/modules/auth/model/signInFlow';
import { sentAtAfter } from '@admin/modules/auth/model/googleCode';
import type { CodeFailure, CodeRequestOutcome, VerifyOutcome } from '@admin/modules/auth/model/googleCode';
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
 * Admin sign-in (FR-1.2, D-155). The first screen offers exactly two ways in:
 * **Continue with Google** and **Sign in with email and password**. Behind them:
 *
 * - the password form, with the emailed one-time code as a minor link;
 * - the code step. *Google always ends here*: the app discards Google's session,
 *   emails a 6-digit code to the address Google vouched for, and counts only the
 *   session the code creates. The step survives a reload (`AuthProvider`).
 *
 * What differs from the web is deliberate:
 *
 * - **No account is ever created here, and nothing here offers to.** The code is
 *   requested with `shouldCreateUser: false`, there is no sign-up, and a Google
 *   account that has no admin access is sent to the "not an admin" screen.
 * - Every refusal is one generic sentence that never says whether the email
 *   belongs to an admin, or to anyone.
 *
 * Each form keeps the same accessibility behaviour: `autocomplete`, errors next
 * to their field (`aria-invalid` + `aria-describedby`) on blur or submit, one
 * `role="alert"` that **takes focus** when a submit fails, a button that is never
 * disabled up-front and drops a second submit while one is in flight. Which
 * screen shows is `model/signInFlow.ts`; this component only draws it.
 */
export function SignInPage({ reason }: { readonly reason: 'expired' | 'oauth-failed' | null }) {
  const { state, requestCode, verifyCode, cancelGoogleCode } = useAuth();
  const awaiting = state.status === 'awaiting-code' ? state : null;
  const [local, setLocal] = useState<Flow>(LANDING);
  // The address and moment of a code the person asked for by typing an address.
  const [typed, setTyped] = useState<{ email: string; sentAt: number | null; notice: CodeFailure | null }>({
    email: '',
    sentAt: null,
    notice: null,
  });
  const flow = awaiting === null ? local : initialFlow(true);
  const go = (event: FlowEvent) => setLocal((current) => nextFlow(current, event));

  return (
    <SignInCard>
      {flow.screen === 'landing' && <Landing reason={reason} onPassword={() => go('choosePassword')} />}
      {flow.screen === 'password' && (
        <PasswordForm onBack={() => go('back')} onUseCode={() => go('chooseEmailCode')} />
      )}
      {flow.screen === 'codeEmail' && (
        <CodeEmailForm
          onBack={() => go('back')}
          onSent={(email, outcome) => {
            setTyped({
              email,
              sentAt: sentAtAfter(outcome, Date.now(), null),
              notice: outcome.ok ? null : outcome.reason,
            });
            go('codeSent');
          }}
        />
      )}
      {flow.screen === 'code' && flow.origin === 'google' && awaiting !== null && (
        <CodeEntry
          email={awaiting.email}
          sentAt={awaiting.sentAt}
          origin="google"
          initialNotice={awaiting.notice}
          onVerify={(code) => verifyCode(awaiting.email, code)}
          onResend={() => requestCode(awaiting.email)}
          onLeave={cancelGoogleCode}
        />
      )}
      {flow.screen === 'code' && flow.origin === 'email' && (
        <CodeEntry
          email={typed.email}
          sentAt={typed.sentAt}
          origin="email"
          initialNotice={typed.notice}
          onVerify={(code) => verifyCode(typed.email, code)}
          onResend={async () => {
            const outcome = await requestCode(typed.email);
            setTyped((current) => ({
              ...current,
              sentAt: sentAtAfter(outcome, Date.now(), current.sentAt),
            }));
            return outcome;
          }}
          onLeave={() => go('differentEmail')}
        />
      )}
    </SignInCard>
  );
}

function SignInCard({ children }: { readonly children: ReactNode }) {
  const { t } = useI18n();
  return (
    <main className="flex min-h-full items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-panel bg-panel-bg p-6 shadow-panel">
        <div className="flex items-start justify-between gap-3">
          <h1 className="text-lg font-semibold">{t('signIn.title')}</h1>
          <LocaleSwitch />
        </div>
        {children}
      </div>
    </main>
  );
}

/** The first screen: two ways in, and nothing else (no account can be made here). */
function Landing({
  reason,
  onPassword,
}: {
  readonly reason: 'expired' | 'oauth-failed' | null;
  readonly onPassword: () => void;
}) {
  const { t } = useI18n();
  const { signInWithGoogle } = useAuth();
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
    <div>
      {reason === 'expired' && <p className="mt-3 text-sm text-text-secondary">{t('signIn.expired')}</p>}
      {(reason === 'oauth-failed' || googleFailed) && (
        <p
          role="alert"
          className="mt-3 rounded-field border border-danger px-4 py-3 text-sm font-medium text-danger"
        >
          {t('signIn.oauthFailed')}
        </p>
      )}
      <p className="mt-3 text-sm text-text-secondary">{t('signIn.landing.intro')}</p>
      <div className="mt-4 flex flex-col gap-3">
        {googleAvailable && (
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
        )}
        <button
          type="button"
          onClick={onPassword}
          className="tap-target w-full rounded-field bg-accent px-4 py-2 text-sm font-semibold text-accent-contrast"
        >
          {t('signIn.withPassword')}
        </button>
      </div>
    </div>
  );
}

/** Email and password: the form the admin app has always had. */
function PasswordForm({
  onBack,
  onUseCode,
}: {
  readonly onBack: () => void;
  readonly onUseCode: () => void;
}) {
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
  const emailInput = useRef<HTMLInputElement>(null);
  // A screen reached by choosing it opens with its first field under the cursor.
  useEffect(() => emailInput.current?.focus(), []);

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
          ref={emailInput}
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

      <div className="mt-4 flex flex-col items-center gap-1 text-center">
        <button type="button" onClick={onUseCode} className={LINK_BUTTON}>
          {t('signIn.useCode')}
        </button>
        <button type="button" onClick={onBack} className={LINK_BUTTON}>
          {t('signIn.back')}
        </button>
      </div>
    </form>
  );
}

/**
 * The emailed code, step one of two: the address. Asking says the same thing
 * whether or not the address has an account (and never creates one); only a
 * failure to reach the server stays here, since it says nothing about the address.
 */
function CodeEmailForm({
  onBack,
  onSent,
}: {
  readonly onBack: () => void;
  readonly onSent: (email: string, outcome: CodeRequestOutcome) => void;
}) {
  const { t } = useI18n();
  const { requestCode } = useAuth();
  const formId = useId();
  const [email, setEmail] = useState('');
  const [error, setError] = useState<MessageKey | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const inFlight = useRef(false);
  const [focusAlert, setFocusAlert] = useState(0);
  const alertRef = useFocusWhenCounted<HTMLDivElement>(focusAlert);
  const emailInput = useRef<HTMLInputElement>(null);
  useEffect(() => emailInput.current?.focus(), []);
  const emailId = `${formId}-email`;
  const errorId = `${emailId}-error`;

  const fail = (key: MessageKey) => {
    setError(key);
    setFocusAlert((count) => count + 1);
  };

  async function send(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current) return;
    const normalised = email.trim().toLowerCase();
    if (!isValidAdminEmail(normalised)) return fail('signIn.error.email');
    inFlight.current = true;
    setSubmitting(true);
    setError(null);
    const outcome = await requestCode(normalised).catch((): CodeRequestOutcome => ({
      ok: false,
      reason: 'network',
    }));
    inFlight.current = false;
    setSubmitting(false);
    if (!outcome.ok && outcome.reason === 'network') return fail('signIn.code.network');
    onSent(normalised, outcome);
  }

  return (
    <form noValidate onSubmit={(e) => void send(e)}>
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
      <p className="mt-3 text-sm text-text-secondary">{t('signIn.code.intro')}</p>
      <Field id={emailId} label={t('signIn.email')} error={undefined}>
        <input
          ref={emailInput}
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
      <div className="mt-3 text-center">
        <button type="button" onClick={onBack} className={LINK_BUTTON}>
          {t('signIn.usePassword')}
        </button>
      </div>
    </form>
  );
}

const FAILURE_TEXT: Record<CodeFailure, MessageKey> = {
  'rate-limited': 'signIn.code.rateLimited',
  network: 'signIn.code.network',
  rejected: 'signIn.code.sendFailed',
};

const VERIFY_FAILURE_TEXT: Record<Extract<VerifyOutcome, { ok: false }>['reason'], MessageKey> = {
  invalid: 'signIn.codeInvalid',
  'rate-limited': 'signIn.code.verifyRateLimited',
  network: 'signIn.code.network',
};

/**
 * The code step, step two of the emailed code and the **last step of Google**.
 * The address is shown masked and never asked again. `sentAt` (the parent's: it
 * survives a reload on the Google path) drives a 60 s resend countdown; a rate
 * limit, a wrong or expired code and a failed request each say what happened.
 * `origin` only changes the sentence above the field and the way out: *Use a
 * different email*, or *Cancel and start over* for Google (the address is
 * Google's to give, not ours to retype).
 */
function CodeEntry({
  email,
  sentAt,
  origin,
  initialNotice,
  onVerify,
  onResend,
  onLeave,
}: {
  readonly email: string;
  readonly sentAt: number | null;
  readonly origin: 'email' | 'google';
  /** What asking for the first code came to, when it was not plain success. */
  readonly initialNotice: CodeFailure | null;
  readonly onVerify: (code: string) => Promise<VerifyOutcome>;
  readonly onResend: () => Promise<CodeRequestOutcome>;
  readonly onLeave: () => void;
}) {
  const { t } = useI18n();
  const formId = useId();
  const [code, setCode] = useState('');
  const [error, setError] = useState<MessageKey | null>(null);
  // A failed request says so for Google; for a typed address a bare refusal stays uniform ("if it can").
  const noticeFor = (failure: CodeFailure | null): MessageKey | null =>
    failure === null || (failure === 'rejected' && origin === 'email') ? null : FAILURE_TEXT[failure];
  const [notice, setNotice] = useState<MessageKey | null>(noticeFor(initialNotice));
  const [resent, setResent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const inFlight = useRef(false);
  const resending = useRef(false);
  const [now, setNow] = useState(() => Date.now());
  const [focusAlert, setFocusAlert] = useState(0);
  const alertRef = useFocusWhenCounted<HTMLDivElement>(focusAlert);
  const codeInput = useRef<HTMLInputElement>(null);
  const codeId = `${formId}-code`;
  const errorId = `${codeId}-error`;
  const left = sentAt === null ? 0 : resendSecondsLeft(sentAt, now);

  // One tick a second while a resend is locked: the wait is stated, not hidden.
  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [sentAt]);

  useEffect(() => codeInput.current?.focus(), []);

  const fail = (key: MessageKey) => {
    setError(key);
    setFocusAlert((count) => count + 1);
  };

  async function verify(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current) return;
    if (!isValidOtpCode(code)) return fail('signIn.error.code');
    inFlight.current = true;
    setSubmitting(true);
    setError(null);
    const outcome = await onVerify(code).catch((): VerifyOutcome => ({ ok: false, reason: 'network' }));
    inFlight.current = false;
    // On success the guard moves on and this page unmounts; only a refusal stays here.
    if (!outcome.ok) {
      setSubmitting(false);
      fail(VERIFY_FAILURE_TEXT[outcome.reason]);
    }
  }

  async function resend() {
    if (resending.current || inFlight.current) return;
    resending.current = true;
    setError(null);
    const outcome = await onResend().catch((): CodeRequestOutcome => ({ ok: false, reason: 'network' }));
    resending.current = false;
    setCode('');
    setResent(outcome.ok);
    setNotice(outcome.ok ? null : (noticeFor(outcome.reason) ?? 'signIn.code.sendFailed'));
    codeInput.current?.focus();
  }

  const sentLine =
    origin === 'google'
      ? t('signIn.google.codeSent', { email: maskEmail(email) })
      : t('signIn.code.sent', { email: maskEmail(email) });

  return (
    <form noValidate onSubmit={(e) => void verify(e)}>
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
      <p role="status" className="mt-3 text-sm text-text-secondary">
        {resent ? t('signIn.code.sentAgain', { email: maskEmail(email) }) : sentLine}
      </p>
      {notice !== null && (
        <p role="status" className="mt-2 text-sm font-medium text-danger">
          {t(notice)}
        </p>
      )}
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
          onChange={(event: ChangeEvent<HTMLInputElement>) => {
            setCode(sanitiseOtpInput(event.target.value));
            setError(null);
          }}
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
          onClick={() => void resend()}
          className={`${LINK_BUTTON} disabled:cursor-default disabled:text-text-secondary disabled:no-underline`}
        >
          {left > 0 ? t('signIn.code.resendIn', { time: formatCountdown(left) }) : t('signIn.code.resend')}
        </button>
        {/* Only the end of the wait is announced; a ticking live region would drown the reader. */}
        <span role="status" className="sr-only">
          {left === 0 ? t('signIn.code.resendReady') : ''}
        </span>
      </div>
      <div className="mt-3 text-center">
        <button type="button" onClick={onLeave} className={LINK_BUTTON}>
          {origin === 'google' ? t('signIn.google.cancel') : t('signIn.code.otherEmail')}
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
