import { useState } from 'react';
import { AccountsPage } from '@admin/modules/accounts/pages/AccountsPage';
import { DashboardPage } from '@admin/modules/analytics/pages/DashboardPage';
import { ModerationPage } from '@admin/modules/moderation/pages/ModerationPage';
import { UsersPage } from '@admin/modules/users/pages/UsersPage';
import { LocaleSwitch, useI18n } from '@admin/shared/i18n';
import type { MessageKey } from '@admin/shared/i18n';

const SECTIONS = [
  { id: 'dashboard', label: 'nav.dashboard' },
  { id: 'users', label: 'nav.users' },
  { id: 'accounts', label: 'nav.accounts' },
  { id: 'moderation', label: 'nav.moderation' },
] as const satisfies readonly { id: string; label: MessageKey }[];

type SectionId = (typeof SECTIONS)[number]['id'];

/**
 * The frame the app lives in: a nav and the section it points at. Four sections,
 * held in state rather than a router — nothing links into them from outside yet.
 */
export function AdminLayout({ name, onSignOut }: { readonly name: string; readonly onSignOut: () => void }) {
  const { t } = useI18n();
  const [section, setSection] = useState<SectionId>('dashboard');

  return (
    <div className="flex min-h-full flex-col">
      <header className="border-b border-hairline bg-panel-bg">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-2">
          <span className="font-semibold">{t('app.title')}</span>

          <nav aria-label={t('nav.landmark')} className="flex gap-1">
            {SECTIONS.map(({ id, label }) => (
              <button
                key={id}
                type="button"
                aria-current={section === id ? 'page' : undefined}
                onClick={() => setSection(id)}
                className={`rounded-field px-3 py-1.5 text-sm font-medium ${
                  section === id
                    ? 'bg-accent-soft text-accent-strong'
                    : 'text-text-secondary hover:bg-surface-hover hover:text-text-primary'
                }`}
              >
                {t(label)}
              </button>
            ))}
          </nav>

          <div className="ml-auto flex flex-wrap items-center gap-3">
            <span className="ellipsis max-w-48 text-xs text-text-secondary">
              {t('nav.signedInAs', { name })}
            </span>
            <LocaleSwitch />
            <button
              type="button"
              onClick={onSignOut}
              className="rounded-field border border-hairline px-3 py-1.5 text-sm font-medium hover:bg-surface-hover"
            >
              {t('nav.signOut')}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-4">
        {section === 'dashboard' && <DashboardPage />}
        {section === 'users' && <UsersPage />}
        {section === 'accounts' && <AccountsPage />}
        {section === 'moderation' && <ModerationPage />}
      </main>
    </div>
  );
}
