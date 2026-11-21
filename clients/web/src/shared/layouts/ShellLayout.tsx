import type { ReactNode } from 'react';
import { Link, useRouterState } from '@tanstack/react-router';
import type { AuthUser } from '@web/modules/auth';
import { AppUpdateBanner } from '@web/modules/download';
import { EnableNotificationsBanner, usePushRegistration, useWebPushRegistration } from '@web/modules/push';
import { useI18n } from '@web/shared/i18n';
import type { MessageKey } from '@web/shared/i18n';
import { IosInstallBanner } from '@web/shared/ui/IosInstallGuide';
import { ConnectionBanner } from '@web/shared/layouts/ConnectionBanner';
import { useVisualViewportHeight } from '@web/shared/layouts/useVisualViewportHeight';
import { EmptyState } from '@web/shared/ui';

export interface ShellLayoutProps {
  user: AuthUser;
  onSignOut(): void;
  /**
   * The conversation list. Rendered by the shell rather than by the route so it
   * can stay on screen beside an open thread at >=768px — that is the whole
   * point of the two-pane layout. It is mounted only on the chat routes, so
   * `/profile`, `/contacts` and `/statistics` cost nothing extra.
   */
  listPane?: ReactNode;
  /**
   * Release #11 C3: the incoming friend-request count, already formatted
   * (`incomingBadge`), or `null` for none. Passed in, like `listPane`, so the
   * shell still owns no data.
   */
  contactsBadge?: string | null;
  /** BUG-018: total unread across conversations, formatted (`unreadBadge`), or `null`. */
  chatsBadge?: string | null;
  children?: ReactNode;
}

/* -----------------------------------------------------------------------------
 * Icons. Inline SVG on purpose: the brief forbids an icon package, and these
 * four are the whole set the shell needs. `currentColor` everywhere so the
 * active/inactive colour is decided by the link, not by the icon.
 * -------------------------------------------------------------------------- */

type IconProps = { className?: string };

const iconBase = 'h-6 w-6 shrink-0';

function ChatsIcon({ className = iconBase }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M21 11.5a8.38 8.38 0 0 1-8.5 8.5 8.6 8.6 0 0 1-3.8-.9L3 21l1.9-5.4A8.6 8.6 0 0 1 4 11.5 8.38 8.38 0 0 1 12.5 3 8.38 8.38 0 0 1 21 11.5Z"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ContactsIcon({ className = iconBase }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M16 20v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 18.5V20M10 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM20 20v-1.5a3.5 3.5 0 0 0-2.6-3.4M15.4 4.6a3.5 3.5 0 0 1 0 6.8"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function StatisticsIcon({ className = iconBase }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M4 20V10M10 20V4M16 20v-6M22 20H2"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ProfileIcon({ className = iconBase }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M20 20v-1.6a4.4 4.4 0 0 0-4.4-4.4H8.4A4.4 4.4 0 0 0 4 18.4V20M12 10.8a3.9 3.9 0 1 0 0-7.8 3.9 3.9 0 0 0 0 7.8Z"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SignOutIcon({ className = iconBase }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M15 17l5-5-5-5M20 12H9M11 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/* -----------------------------------------------------------------------------
 * Navigation
 * -------------------------------------------------------------------------- */

/**
 * The count on a nav icon (C3). Decorative (`aria-hidden`): the link keeps its
 * one accessible name, which e2e selectors pin, and the count is said in words
 * on the Contacts screen's own Friend requests entry.
 */
export function NavBadge({
  value,
  ringClass,
}: {
  readonly value: string | null;
  readonly ringClass: string;
}) {
  if (value === null) return null;
  return (
    <span
      aria-hidden="true"
      className={`absolute -top-1.5 -right-2.5 flex h-4 min-w-4 items-center justify-center rounded-pill bg-badge-bg px-1 text-micro leading-none font-semibold text-badge-text tabular-nums ring-2 ${ringClass}`}
    >
      {value}
    </span>
  );
}

type NavTarget = '/' | '/contacts' | '/profile' | '/statistics';

interface NavItem {
  to: NavTarget;
  /* The catalogue key, not the word. A module-level constant is evaluated once,
     before any provider exists and long before anyone can switch language, so
     holding the English text here would have frozen the nav in English. The
     word is looked up inside the component, on every render. */
  labelKey: MessageKey;
  Icon: (props: IconProps) => ReactNode;
}

/* Order is Zalo's: conversations first, the self screen last. */
const NAV_ITEMS: readonly NavItem[] = [
  { to: '/', labelKey: 'nav.chats', Icon: ChatsIcon },
  { to: '/contacts', labelKey: 'nav.contacts', Icon: ContactsIcon },
  { to: '/statistics', labelKey: 'nav.statistics', Icon: StatisticsIcon },
  { to: '/profile', labelKey: 'nav.profile', Icon: ProfileIcon },
];

const PAGE_TITLE_KEYS: Record<string, MessageKey> = {
  '/contacts': 'nav.contacts',
  '/contacts/requests': 'people.requestsTitle',
  '/contacts/blocked': 'people.blockedList',
  '/contacts/qr': 'qr.pageTitle',
  '/friend-requests': 'people.requestsTitle',
  '/profile': 'nav.profile',
  '/statistics': 'nav.statistics',
};

/**
 * The frame every signed-in screen renders inside. Layout only — it owns no
 * data, and the only decision it makes is which route shape is on screen.
 *
 * THE SHAPE
 *   >=768px (`panes:`)  a narrow icon rail, then the conversation list, then
 *                       the thread. All three are siblings; only the list and
 *                       the thread scroll.
 *   <768px              one pane at a time plus a bottom tab bar. The tab bar
 *                       is a flex sibling, not `fixed`, so nothing can ever
 *                       overlap it — which is what the old top nav did at
 *                       390px, colliding with the user's name and Sign out.
 *
 * The page itself never scrolls: the root is `h-full overflow-hidden` and every
 * scrolling region below it uses `scroll-pane` (which carries `min-height: 0`).
 */
export function ShellLayout({
  user,
  onSignOut,
  listPane,
  contactsBadge = null,
  chatsBadge = null,
  children,
}: ShellLayoutProps) {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const { t } = useI18n();
  useVisualViewportHeight();
  // D-189: the installed Android app registers this phone for new-message notifications. Nothing on the web.
  usePushRegistration();
  // D-191: the web build (browsers and the iPhone Home Screen app) keeps its Web Push subscription fresh and releases it on sign-out.
  useWebPushRegistration();

  // `/c/:id` is the only route that is "inside" a conversation. On mobile that
  // means the thread replaces the list and the tab bar steps out of the way;
  // on desktop it only decides which list row is selected (T2's problem).
  const inThread = pathname.startsWith('/c/');
  const isChatRoute = inThread || pathname === '/';
  // `/u/:id` is a person's profile (C3): one title for every id.
  const pageTitleKey = pathname.startsWith('/u/') ? 'people.profileTitle' : PAGE_TITLE_KEYS[pathname];
  const pageTitle = pageTitleKey === undefined ? '' : t(pageTitleKey);
  // Contacts, the friend-request inbox and a person's profile are one two-pane
  // screen (`ContactsLayout`): it brings its own panes and their scrolling, so
  // the shell hands it the whole region instead of a padded, capped column.
  // Every other non-chat page (profile, statistics) is a column capped at
  // `max-w-6xl` (1152px) — wide enough for a settings layout or a chart grid,
  // narrow enough that a 2560px screen is not a line of text a metre long.
  const isSplitRoute =
    pathname.startsWith('/contacts') || pathname.startsWith('/friend-requests') || pathname.startsWith('/u/');

  // The friend-request inbox and a person's profile are reached from Contacts (C3).
  const isActive = (to: NavTarget) =>
    to === '/'
      ? isChatRoute
      : to === '/contacts'
        ? ['/contacts', '/friend-requests', '/u/'].some((prefix) => pathname.startsWith(prefix))
        : pathname.startsWith(to);
  const badgeFor = (to: NavTarget) => (to === '/contacts' ? contactsBadge : to === '/' ? chatsBadge : null);
  // The badge is aria-hidden, so the Chats link says the count: "Chats, 5 unread".
  // Without a badge the name stays the bare label that e2e selectors pin.
  const linkLabelFor = (to: NavTarget, label: string) =>
    to === '/' && chatsBadge !== null ? t('nav.chatsUnread', { label, count: chatsBadge }) : label;

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-app-bg text-text-primary">
      {/* The first focusable thing on every signed-in screen (EVAL D18).
          Invisible until it takes keyboard focus, which is the whole pattern:
          a pointer user never sees it, and a keyboard user gets past the rail
          and the conversation list — eleven tab stops before the redesign —
          in one press. It needs `<main>` below to have somewhere to land. */}
      <a
        href="#main-content"
        className="sr-only z-50 rounded-field bg-accent text-sm font-semibold text-accent-contrast shadow-popover focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:px-4 focus:py-2.5"
      >
        {t('nav.skipToContent')}
      </a>

      {/* Above the panes, in flow: it pushes the app down while it is showing
          rather than covering a header, and is zero-height while it is not. */}
      <ConnectionBanner />

      {/* The installed Android app only: a newer APK is published (D-186). Nothing on the web. */}
      <AppUpdateBanner />

      {/* iPhone Safari in a tab only: how to add the app to the Home Screen (D-188). */}
      <IosInstallBanner />

      {/* Notifications undecided and supported here: one-tap enable, same flow as Profile (D-192). */}
      <EnableNotificationsBanner />

      {/* Everything below the banner. The row/column switch lives here, not on
          the root, so the banner is always a full-width strip above the rail
          and the panes at >=768px instead of a fourth column beside them. */}
      <div className="flex min-h-0 w-full flex-1 flex-col overflow-hidden panes:flex-row">
        {/* Desktop/tablet: the narrow icon rail — brand blue with white icons, like
          Zalo's. Icon-only: the name is the link's `aria-label` (and its tooltip),
          so a screen reader and every e2e selector still find "Chats" by name. */}
        <nav
          aria-label={t('nav.landmark')}
          className="hidden w-rail shrink-0 flex-col items-center gap-1.5 bg-rail-bg py-3 panes:flex"
        >
          {NAV_ITEMS.map(({ to, labelKey, Icon }) => {
            const label = t(labelKey);
            return (
              <Link
                key={to}
                to={to}
                aria-label={linkLabelFor(to, label)}
                title={label}
                aria-current={isActive(to) ? 'page' : undefined}
                className={`flex size-11 items-center justify-center rounded-panel transition-colors ${
                  isActive(to)
                    ? 'bg-rail-active-bg text-rail-active-icon'
                    : 'text-rail-icon hover:bg-rail-hover-bg'
                }`}
              >
                <span className="relative">
                  <Icon />
                  <NavBadge value={badgeFor(to)} ringClass="ring-rail-bg" />
                </span>
              </Link>
            );
          })}
        </nav>

        {/* The content region: two panes on chat routes, one column elsewhere. */}
        {isChatRoute ? (
          <div className="grid min-h-0 min-w-0 flex-1 grid-cols-1 panes:grid-cols-[var(--spacing-conv-list-tablet)_1fr] lg:grid-cols-[var(--spacing-conv-list)_1fr]">
            <aside
              aria-label={t('list.landmark')}
              className={`min-h-0 min-w-0 flex-col overflow-hidden border-hairline bg-panel-bg panes:flex panes:border-r ${
                inThread ? 'hidden' : 'flex max-panes:animate-pane-back'
              }`}
            >
              {listPane}
            </aside>

            {/* THE `<main>` LANDMARK (EVAL D18). The shell used to render `nav`,
              `aside` and `section` and no `main` at all, so the only one in the
              app was on the signed-out sign-in page: every signed-in screen sat
              in no main region, `/contacts`, `/profile` and `/statistics` sat in
              no landmark whatsoever, and fourteen call sites in the qa suite
              timed out looking for it.

              It wraps the **thread**, not the whole content region, because on
              a two-pane chat screen the thread is the main content and the list
              beside it is exactly what `complementary` means — nesting the
              aside inside main would say the opposite. `<section
              aria-label={t('thread.landmark')}>` stays where it is inside: it is the
              landmark every e2e fixture asks for by role+name, and turning it
              into the main would have renamed `region` → `main` under 40-odd
              specs. One element added, none renamed.

              Below 768px on `/` this is display:none (the list is the screen),
              so that one route has no *visible* main — the price of one pane at
              a time, and the list still carries its own two landmarks there. */}
            <main
              id="main-content"
              tabIndex={-1}
              className={`min-h-0 min-w-0 flex-col overflow-hidden bg-thread-bg focus:outline-none panes:flex ${
                inThread ? 'flex max-panes:animate-pane-in' : 'hidden'
              }`}
            >
              <section
                aria-label={t('thread.landmark')}
                className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
              >
                {children}
              </section>
            </main>
          </div>
        ) : (
          <main
            id="main-content"
            tabIndex={-1}
            className="flex min-h-0 min-w-0 flex-1 flex-col bg-panel-bg focus:outline-none"
          >
            <header className="flex h-header shrink-0 items-center justify-between gap-3 border-b border-hairline px-pane-x">
              <h1 className="ellipsis text-lg font-bold">{pageTitle}</h1>

              {/* Sign out lives behind the Profile entry at every width — never in
                the primary nav, which is what used to collide at 390px. */}
              {pathname.startsWith('/profile') && (
                <div className="flex min-w-0 items-center gap-2">
                  <span className="ellipsis hidden text-sm text-text-secondary sm:inline">
                    {user.displayName}
                  </span>
                  <button
                    type="button"
                    onClick={onSignOut}
                    className="tap-target flex items-center gap-1.5 rounded-field px-3 text-sm text-text-secondary hover:bg-surface-hover"
                  >
                    <SignOutIcon className="h-5 w-5 shrink-0" />
                    <span>{t('nav.signOut')}</span>
                  </button>
                </div>
              )}
            </header>

            {isSplitRoute ? (
              <div className="min-h-0 flex-1 bg-thread-bg">{children}</div>
            ) : (
              <div className="scroll-pane flex-1 bg-thread-bg px-pane-x py-4 panes:py-6">
                <div className="mx-auto w-full max-w-6xl">{children}</div>
              </div>
            )}
          </main>
        )}

        {/* Mobile: the bottom tab bar. Hidden inside a thread so the composer owns
          the bottom edge, the way both Zalo and Messenger behave. */}
        {!inThread && (
          <nav
            aria-label={t('nav.landmark')}
            className="flex shrink-0 items-stretch border-t border-hairline bg-panel-bg pb-[env(safe-area-inset-bottom)] panes:hidden"
          >
            {NAV_ITEMS.map(({ to, labelKey, Icon }) => {
              const label = t(labelKey);
              return (
                <Link
                  key={to}
                  to={to}
                  aria-label={linkLabelFor(to, label)}
                  aria-current={isActive(to) ? 'page' : undefined}
                  className={`tap-target flex flex-1 flex-col items-center justify-center gap-0.5 py-1.5 ${
                    isActive(to) ? 'text-accent-fg' : 'text-text-secondary'
                  }`}
                >
                  <span className="relative">
                    <Icon />
                    <NavBadge value={badgeFor(to)} ringClass="ring-panel-bg" />
                  </span>
                  <span className="text-micro leading-none">{label}</span>
                </Link>
              );
            })}
          </nav>
        )}
      </div>
    </div>
  );
}

/**
 * What the thread pane shows at >=768px when no conversation is open. It is
 * shell furniture rather than a screen: below 768px the thread pane is hidden
 * on `/`, so this is never on a phone.
 */
export function NoConversationSelected() {
  const { t } = useI18n();

  return (
    <div className="flex h-full items-center justify-center">
      <EmptyState illustration="chats" message={t('nav.noConversationSelected')} />
    </div>
  );
}
