import { useState } from 'react';
import type { AdminMeDto } from '@identity/contract/api/admin';
import { sectionsFor } from '@admin/modules/auth/model/access';
import type { SectionId } from '@admin/modules/auth/model/access';
import { AdminsPage } from '@admin/modules/admins/pages/AdminsPage';
import { AccountsPage } from '@admin/modules/accounts/pages/AccountsPage';
import { DashboardPage } from '@admin/modules/analytics/pages/DashboardPage';
import { BannedTermsPage } from '@admin/modules/bannedTerms/pages/BannedTermsPage';
import { ModerationPage } from '@admin/modules/moderation/pages/ModerationPage';
import { UsersPage } from '@admin/modules/users/pages/UsersPage';
import { LocaleSwitch, useI18n } from '@admin/shared/i18n';
import { ThemeSwitch } from '@admin/shared/theme/ThemeSwitch';
import { patchSearch, readChoice } from '@admin/shared/url/urlParams';
import { replaceSearch } from '@admin/shared/url/useUrlParams';
import type { MessageKey } from '@admin/shared/i18n';

const SECTION_LABEL = {
  dashboard: 'nav.dashboard',
  users: 'nav.users',
  accounts: 'nav.accounts',
  moderation: 'nav.moderation',
  bannedTerms: 'nav.bannedTerms',
  admins: 'nav.admins',
} as const satisfies Record<SectionId, MessageKey>;

const SECTION_PARAM = 'view';

/**
 * Side gutters are `max(1rem, safe-area)` so a landscape tablet's notch or
 * rounded corner never clips the content (`viewport-fit=cover`, index.html).
 */
const GUTTER = 'pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))]';

/**
 * The frame the app lives in: a nav and the section it points at. Six sections,
 * held in state and mirrored to `?view=` rather than a router: a link opens one,
 * and each list keeps its sort and filters in the same query string.
 *
 * The header is one row only from `lg` (1024px) up, where the title, six
 * sections, the signed-in name and the two controls all fit. Below that it is two
 * rows — title and controls, then the sections as a full-width tab bar — which a
 * phone or a portrait tablet can hold without the controls wrapping onto a line
 * of their own. `order` does the rearranging, so the DOM (and the reading order)
 * stays title, sections, controls at every width.
 */
export function AdminLayout({
  name,
  me,
  onSignOut,
}: {
  readonly name: string;
  /** Which sections are shown follows `me.permissions` (D-161); the server checks each request again. */
  readonly me: Pick<AdminMeDto, 'permissions'>;
  readonly onSignOut: () => void;
}) {
  const { t } = useI18n();
  const sectionIds = sectionsFor(me);
  const [section, setSection] = useState<SectionId>(() =>
    readChoice(window.location.search, SECTION_PARAM, sectionIds, sectionIds[0] ?? 'dashboard'),
  );

  /** The section is in the URL (`?view=`), so a link opens it; the filters of the one left behind are dropped. */
  const choose = (id: SectionId) => {
    setSection(id);
    replaceSearch(patchSearch('', { [SECTION_PARAM]: id }));
  };

  return (
    <div className="flex min-h-full flex-col">
      <header className="border-b border-hairline bg-panel-bg pt-[env(safe-area-inset-top)]">
        <div
          className={`mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-1 py-2 sm:gap-x-4 lg:gap-x-6 ${GUTTER}`}
        >
          <span className="order-1 text-sm font-semibold sm:text-base">{t('app.title')}</span>

          <nav
            aria-label={t('nav.landmark')}
            className="order-3 flex w-full flex-wrap gap-1 lg:order-2 lg:w-auto lg:flex-nowrap"
          >
            {sectionIds.map((id) => (
              <button
                key={id}
                type="button"
                aria-current={section === id ? 'page' : undefined}
                onClick={() => choose(id)}
                className={`flex min-h-9 flex-auto items-center justify-center rounded-field px-3 py-1.5 text-sm font-medium pointer-coarse:min-h-tap lg:flex-none ${
                  section === id
                    ? 'bg-accent-soft text-accent-fg'
                    : 'text-text-secondary hover:bg-surface-hover hover:text-text-primary'
                }`}
              >
                {t(SECTION_LABEL[id])}
              </button>
            ))}
          </nav>

          <div className="order-2 ml-auto flex items-center gap-2 lg:order-3 lg:gap-3">
            {/* Dropped on a phone, where the row has no room for it. */}
            <span className="ellipsis hidden max-w-48 text-xs text-text-secondary sm:inline">
              {t('nav.signedInAs', { name })}
            </span>
            <LocaleSwitch />
            <ThemeSwitch />
            <button
              type="button"
              onClick={onSignOut}
              title={t('nav.signedInAs', { name })}
              className="flex min-h-9 items-center rounded-field border border-hairline px-2.5 py-1.5 text-sm font-medium hover:bg-surface-hover sm:px-3 pointer-coarse:min-h-tap"
            >
              {t('nav.signOut')}
            </button>
          </div>
        </div>
      </header>

      <main
        className={`mx-auto w-full max-w-6xl flex-1 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] ${GUTTER}`}
      >
        {sectionIds.includes(section) && (
          <>
            {section === 'dashboard' && <DashboardPage />}
            {section === 'users' && <UsersPage />}
            {section === 'accounts' && <AccountsPage />}
            {section === 'moderation' && <ModerationPage />}
            {section === 'bannedTerms' && <BannedTermsPage />}
            {section === 'admins' && <AdminsPage />}
          </>
        )}
      </main>
    </div>
  );
}
