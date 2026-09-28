import { useState } from 'react';
import type { FormEvent } from 'react';
import { useI18n } from '@web/shared/i18n';
import type { FailureText } from '@web/shared/i18n';

/**
 * The first screen anyone sees (T12). It had been the one page the redesign
 * missed — a flat grey page behind a white shadowed card — so it advertised a
 * different product from the one behind it. It now uses the same T0 tokens as
 * the shell: `--color-app-bg` under it, `--color-panel-bg` for the card,
 * `--color-accent` on the one primary action, `--radius-panel` / `--radius-field`,
 * and the base layer's Vietnamese line-height (never re-declared here).
 *
 * Shape follows Zalo and Messenger: a small mark, the product name, one line of
 * orientation, then two fields and one button. There is nothing else to do on
 * this screen, so there is nothing else on it.
 *
 * ### Three things here are load-bearing for the browser gate
 * `tests/e2e/support/fixtures.ts` drives every other spec through this form:
 * 1. the inputs are reachable as `getByLabel('Email')` / `getByLabel('Password')`,
 *    which is why each `<label>` wraps its input and carries no other text —
 *    anything else inside a label joins the accessible name. Those names are
 *    now catalogue strings (T22), which is why the suite pins its language in
 *    `playwright.config.ts` rather than here: the English words are unchanged,
 *    and the Vietnamese ones are `Email` / `Mật khẩu`;
 * 2. the button's accessible name matches `/sign in/i` at rest and must *not*
 *    while submitting, hence `Signing in…` (`shell-sign-in.spec.ts`);
 * 3. the error is in a live region.
 *
 * A show/hide password toggle is deliberately absent: any honest name for it
 * ("Show password") contains "Password", and `getByLabel` matches on a
 * substring, so the toggle would make `getByLabel('Password')` ambiguous and
 * hang the whole suite on its first line.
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

export interface SignInPageProps {
  error: string | null;
  onSignIn(email: string, password: string): Promise<void>;
  /** FR-1.1 / UC-02 — a guest can register as well as sign in (actor A1). Resolves to a notice to show, if any. */
  onSignUp(email: string, password: string): Promise<FailureText | null>;
}

type Mode = 'signIn' | 'signUp';

export function SignInPage({ error, onSignIn, onSignUp }: SignInPageProps) {
  const { t, text } = useI18n();
  const [mode, setMode] = useState<Mode>('signIn');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<FailureText | null>(null);

  const isSignUp = mode === 'signUp';

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    setNotice(null);
    const run = isSignUp ? onSignUp(email, password).then(setNotice) : onSignIn(email, password);
    void run.finally(() => setSubmitting(false));
  };

  const switchMode = () => {
    setMode(isSignUp ? 'signIn' : 'signUp');
    setNotice(null);
  };

  const idleLabel = isSignUp ? t('auth.createAccount') : t('auth.signIn');
  const busyLabel = isSignUp ? t('auth.creatingAccount') : t('auth.signingIn');

  return (
    <main className="flex min-h-full w-full flex-col items-center justify-center bg-app-bg px-5 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center gap-3 text-center">
          <AppMark />
          <div>
            <h1 className="text-2xl font-semibold text-text-primary">{t('auth.appName')}</h1>
            <p className="mt-1 text-sm text-text-secondary">
              {isSignUp ? t('auth.signUpTagline') : t('auth.signInTagline')}
            </p>
          </div>
        </div>

        <form
          onSubmit={handleSubmit}
          className="space-y-4 rounded-panel border border-hairline bg-panel-bg p-5 shadow-panel sm:p-6"
        >
          <label className="block text-sm font-medium text-text-secondary">
            {t('auth.email')}
            <input
              type="email"
              required
              autoComplete="email"
              placeholder={t('auth.emailPlaceholder')}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className={fieldClass}
            />
          </label>

          <label className="block text-sm font-medium text-text-secondary">
            {t('auth.password')}
            <input
              type="password"
              required
              minLength={isSignUp ? 6 : undefined}
              autoComplete={isSignUp ? 'new-password' : 'current-password'}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className={fieldClass}
            />
          </label>

          {/* Always mounted, so a screen reader announces an error that arrives
              after the form is already on screen rather than missing the
              insertion of the region itself. */}
          <div role="alert" aria-live="assertive">
            {error !== null && error !== '' && <p className="text-sm font-medium text-danger">{error}</p>}
          </div>

          {notice !== null && (
            <p role="status" className="text-sm text-text-secondary">
              {text(notice)}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            aria-busy={submitting}
            className="h-tap w-full rounded-field bg-accent px-4 text-base font-semibold text-accent-contrast transition-colors hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-accent"
          >
            {submitting ? busyLabel : idleLabel}
          </button>

          {/* FR-1.1 / UC-02. The toggle is a link-weight control, never a second
              primary button — and in the default (sign-in) mode its label is
              "Create an account", which does not match `/sign in/i`, so the
              gate's submit-button selector stays unambiguous. */}
          <p className="text-center text-sm text-text-secondary">
            {isSignUp ? t('auth.haveAccount') : t('auth.newHere')}{' '}
            <button
              type="button"
              onClick={switchMode}
              className="font-semibold text-accent underline underline-offset-2"
            >
              {isSignUp ? t('auth.signIn') : t('auth.createAnAccount')}
            </button>
          </p>
        </form>
      </div>
    </main>
  );
}
