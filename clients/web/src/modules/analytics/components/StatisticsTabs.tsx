import { Link, useRouterState } from '@tanstack/react-router';
import { useI18n } from '@web/shared/i18n';
import type { MessageKey } from '@web/shared/i18n';

const TABS: ReadonlyArray<{ readonly to: '/statistics' | '/statistics/me'; readonly labelKey: MessageKey }> =
  [
    { to: '/statistics', labelKey: 'stats.tab.system' },
    { to: '/statistics/me', labelKey: 'stats.tab.mine' },
  ];

/**
 * The tab switch between the system-wide page and the caller's own (D-124,
 * release #12 W1). Both are real routes (`/statistics`, `/statistics/me`), so
 * these are `Link`s rather than buttons that flip local state — deep-linking,
 * reload and Back all fall out of the router for free, the same reason C1's
 * conversation-info drawer is a route rather than an overlay flag.
 *
 * `aria-current="page"` (ShellLayout's own pattern for the nav rail) rather
 * than `role="tablist"`/`role="tab"`: `BrowseMediaSection`'s tabs swap a panel
 * in place with no URL, so ARIA tabs are the right shape there. Here the two
 * "tabs" are two pages, and a real page needs its accessible name to be a
 * link's, not a synthetic tab's — a screen reader user gets "System, link" and
 * "Mine, link, current page", which is what they are.
 */
export function StatisticsTabs() {
  const { t } = useI18n();
  const pathname = useRouterState({ select: (state) => state.location.pathname });

  return (
    <nav aria-label={t('stats.tabs.label')} className="mb-4 flex gap-1 border-b border-hairline">
      {TABS.map((tab) => {
        const active = pathname === tab.to;
        return (
          <Link
            key={tab.to}
            to={tab.to}
            aria-current={active ? 'page' : undefined}
            className={`tap-target -mb-px border-b-2 px-3 text-sm font-medium transition-colors ${
              active
                ? 'border-accent text-accent'
                : 'border-transparent text-text-secondary hover:text-text-primary'
            }`}
          >
            {t(tab.labelKey)}
          </Link>
        );
      })}
    </nav>
  );
}
