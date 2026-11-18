import { useEffect, useId, useRef, useState } from 'react';
import type { FocusEvent, FormEvent, ReactNode } from 'react';
import { LocaleSwitch, useI18n } from '@admin/shared/i18n';
import { useAuth } from '@admin/modules/auth/AuthProvider';
import {
  NOTHING_REVEALED,
  revealAdminErrors,
  validateAdminSignIn,
  visibleAdminErrors,
} from '@admin/modules/auth/model/signInForm';
import type { AdminSignInField } from '@admin/modules/auth/model/signInForm';

const FIELD =
  'block w-full rounded-field border bg-panel-bg px-4 py-2 text-base text-text-primary tap-target';

/**
 * Admin sign-in. The same behaviour as the web form, for two fields:
 *
 * - `autocomplete` `username` / `current-password`, paste allowed, and a
 *   show/hide password button at the 44px target (WCAG 2.2 · 3.3.8);
 * - an error sits next to its field (`aria-invalid` + `aria-describedby`),
 *   appearing on blur or submit and live from then on;
 * - one `role="alert"` summary that **takes focus** when a submit fails. The
 *   provider's answer is the single sentence `Email hoặc mật khẩu không đúng`
 *   — it never says whether the email belongs to an admin, or to anyone;
 * - the button is never disabled up-front; while the request runs it says
 *   `Đang đăng nhập…`, keeps focus and drops further submits.
 *
 * The labels are siblings of their inputs and the toggle is named by its text:
 * the browser specs find these fields with `getByLabel('Email')` /
 * `getByLabel('Password')`, which also match an `aria-label`.
 */
export function SignInPage({ expired }: { readonly expired: boolean }) {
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
  const summary = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (focusSummary > 0) summary.current?.focus();
  }, [focusSummary]);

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
    <main className="flex min-h-full items-center justify-center p-4">
      <form
        noValidate
        onSubmit={(e) => void submit(e)}
        className="w-full max-w-sm rounded-panel bg-panel-bg p-6 shadow-panel"
      >
        <div className="flex items-start justify-between gap-3">
          <h1 className="text-lg font-semibold">{t('signIn.title')}</h1>
          <LocaleSwitch />
        </div>

        {expired && !summaryOpen && <p className="mt-3 text-sm text-text-secondary">{t('signIn.expired')}</p>}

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

        <button
          type="submit"
          aria-disabled={submitting}
          aria-busy={submitting}
          className="tap-target mt-5 w-full rounded-field bg-accent px-4 py-2 text-sm font-semibold text-accent-contrast aria-disabled:cursor-wait aria-disabled:opacity-60"
        >
          {submitting ? t('signIn.submitting') : t('signIn.submit')}
        </button>
      </form>
    </main>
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
