import type { ReactNode } from 'react';
import { LocaleSwitch, useI18n } from '@admin/shared/i18n';
import { useAuth } from '@admin/modules/auth/AuthProvider';

function Centered({ children }: { readonly children: ReactNode }) {
  return (
    <main className="flex min-h-full items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-panel bg-panel-bg p-6 shadow-panel">{children}</div>
    </main>
  );
}

const BUTTON = 'mt-5 rounded-field bg-accent px-4 py-2 text-sm font-semibold text-accent-contrast';

export function CheckingScreen() {
  const { t } = useI18n();
  return (
    <Centered>
      <p role="status" className="text-sm text-text-secondary">
        {t('guard.checking')}
      </p>
    </Centered>
  );
}

/** A signed-in account that `/admin/me` refused (403). Sign out is the only way on. */
export function NotAdminScreen() {
  const { t } = useI18n();
  const { signOut } = useAuth();
  return (
    <Centered>
      <div className="flex justify-end">
        <LocaleSwitch />
      </div>
      <h1 className="mt-2 text-lg font-semibold">{t('guard.notAdmin.title')}</h1>
      <p className="mt-2 text-sm text-text-secondary">{t('guard.notAdmin.body')}</p>
      <button type="button" onClick={() => void signOut()} className={BUTTON}>
        {t('nav.signOut')}
      </button>
    </Centered>
  );
}

/** `/admin/me` could not be answered (network, 5xx). Retry, or sign out. */
export function GuardErrorScreen() {
  const { t } = useI18n();
  const { recheck, signOut } = useAuth();
  return (
    <Centered>
      <h1 className="text-lg font-semibold">{t('guard.error.title')}</h1>
      <p role="alert" className="mt-2 text-sm text-text-secondary">
        {t('guard.error.body')}
      </p>
      <div className="flex gap-2">
        <button type="button" onClick={() => void recheck()} className={BUTTON}>
          {t('guard.retry')}
        </button>
        <button
          type="button"
          onClick={() => void signOut()}
          className="mt-5 rounded-field border border-hairline px-4 py-2 text-sm font-semibold"
        >
          {t('nav.signOut')}
        </button>
      </div>
    </Centered>
  );
}
