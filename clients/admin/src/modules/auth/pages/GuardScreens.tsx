import { useEffect, useRef } from 'react';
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

/** 44px high (WCAG 2.5.8): these buttons are the only way out of a refused or failed check. */
const BUTTON = 'tap-target mt-5 rounded-field bg-accent px-4 py-2 text-sm font-semibold text-accent-contrast';
const SECONDARY_BUTTON =
  'tap-target mt-5 rounded-field border border-hairline px-4 py-2 text-sm font-semibold';

/**
 * A screen that replaces the one the person was on (sign-in → refused) puts
 * focus on its heading, so a keyboard or screen-reader user is told where they
 * are instead of being left on a control that no longer exists.
 */
function useFocusOnMount<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return ref;
}

export function CheckingScreen() {
  const { t } = useI18n();
  return (
    <Centered>
      <p role="status" aria-busy="true" className="text-sm text-text-secondary">
        {t('guard.checking')}
      </p>
    </Centered>
  );
}

/**
 * A signed-in account that `/admin/me` refused (403). Sign out is the only way
 * on. It names the account, so the person can ask an admin to grant exactly that
 * email (Administrators page); nothing of the admin app has rendered or loaded.
 */
export function NotAdminScreen({ email }: { readonly email: string | null }) {
  const { t } = useI18n();
  const { signOut } = useAuth();
  const heading = useFocusOnMount<HTMLHeadingElement>();
  return (
    <Centered>
      <div className="flex justify-end">
        <LocaleSwitch />
      </div>
      <h1 ref={heading} tabIndex={-1} className="mt-2 text-lg font-semibold">
        {t('guard.notAdmin.title')}
      </h1>
      <p className="mt-2 text-sm text-text-secondary">{t('guard.notAdmin.body')}</p>
      {email !== null && (
        <p className="mt-2 text-sm">
          {t('guard.notAdmin.account')} <strong className="break-all font-semibold">{email}</strong>
        </p>
      )}
      <p className="mt-2 text-sm text-text-secondary">{t('guard.notAdmin.ask')}</p>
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
  const heading = useFocusOnMount<HTMLHeadingElement>();
  return (
    <Centered>
      <h1 ref={heading} tabIndex={-1} className="text-lg font-semibold">
        {t('guard.error.title')}
      </h1>
      <p className="mt-2 text-sm text-text-secondary">{t('guard.error.body')}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => void recheck()} className={BUTTON}>
          {t('guard.retry')}
        </button>
        <button type="button" onClick={() => void signOut()} className={SECONDARY_BUTTON}>
          {t('nav.signOut')}
        </button>
      </div>
    </Centered>
  );
}
