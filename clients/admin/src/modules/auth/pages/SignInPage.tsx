import { useState } from 'react';
import type { FormEvent } from 'react';
import { LocaleSwitch, useI18n } from '@admin/shared/i18n';
import { useAuth } from '@admin/modules/auth/AuthProvider';
import { canSubmitAdminSignIn } from '@admin/modules/auth/model/access';

export function SignInPage({ expired }: { readonly expired: boolean }) {
  const { t } = useI18n();
  const { signIn } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [failed, setFailed] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const normalisedEmail = email.trim().toLowerCase();
    if (!canSubmitAdminSignIn(normalisedEmail, password)) {
      setFailed(true);
      return;
    }
    setSubmitting(true);
    setFailed(false);
    const ok = await signIn(normalisedEmail, password).catch(() => false);
    // On success the guard moves on and this page unmounts; only a refusal stays here.
    if (!ok) {
      setFailed(true);
      setSubmitting(false);
    }
  }

  const field =
    'mt-1 w-full rounded-field border border-hairline bg-panel-bg px-4 py-2 text-sm pointer-coarse:min-h-tap';

  return (
    <main className="flex min-h-full items-center justify-center p-4">
      <form
        onSubmit={(e) => void submit(e)}
        className="w-full max-w-sm rounded-panel bg-panel-bg p-6 shadow-panel"
      >
        <div className="flex items-start justify-between gap-3">
          <h1 className="text-lg font-semibold">{t('signIn.title')}</h1>
          <LocaleSwitch />
        </div>

        {expired && !failed && <p className="mt-3 text-sm text-text-secondary">{t('signIn.expired')}</p>}
        {failed && (
          <p role="alert" className="mt-3 text-sm text-danger">
            {t('signIn.failed')}
          </p>
        )}

        <label className="mt-4 block text-sm font-medium">
          {t('signIn.email')}
          <input
            type="email"
            required
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={field}
          />
        </label>
        <label className="mt-3 block text-sm font-medium">
          {t('signIn.password')}
          <input
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={field}
          />
        </label>

        <button
          type="submit"
          disabled={submitting}
          className="mt-5 w-full rounded-field bg-accent px-4 py-2 text-sm font-semibold text-accent-contrast pointer-coarse:min-h-tap disabled:opacity-60"
        >
          {submitting ? t('signIn.submitting') : t('signIn.submit')}
        </button>
      </form>
    </main>
  );
}
