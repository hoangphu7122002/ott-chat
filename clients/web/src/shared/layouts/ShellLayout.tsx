import type { ReactNode } from 'react';
import { Link, useRouterState } from '@tanstack/react-router';
import type { AuthUser } from '@web/modules/auth';
import { AVATAR_SHAPE_CLASS, PERSON_GLYPH_PATH, personAvatar } from '@web/shared/model/avatar';
import { useI18n } from '@web/shared/i18n';
import type { MessageKey } from '@web/shared/i18n';
import { ConnectionBanner } from '@web/shared/layouts/ConnectionBanner';
import { useVisualViewportHeight } from '@web/shared/layouts/useVisualViewportHeight';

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
  /**
   * Your own uploaded picture (`ProfileDto.avatarUrl`, D-122), or `null`.
   * Passed in by the route that already reads the profile, so the shell still
   * owns no data (QA-1: the rail drew initials only).
   */
  myAvatarUrl?: string | null;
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
function NavBadge({ value }: { readonly value: string | null }) {
  if (value === null) return null;
  return (
    <span
      aria-hidden="true"
      className="absolute -top-1.5 -right-2.5 flex h-4 min-w-4 items-center justify-center rounded-pill bg-badge-bg px-1 text-[10px] leading-none font-semibold text-badge-text tabular-nums"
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
  myAvatarUrl = null,
  children,
}: ShellLayoutProps) {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const { t } = useI18n();
  useVisualViewportHeight();

  // `/c/:id` is the only route that is "inside" a conversation. On mobile that
  // means the thread replaces the list and the tab bar steps out of the way;
  // on desktop it only decides which list row is selected (T2's problem).
  const inThread = pathname.startsWith('/c/');
  const isChatRoute = inThread || pathname === '/';
  // `/u/:id` is a person's profile (C3): one title for every id.
  const pageTitleKey = pathname.startsWith('/u/') ? 'people.profileTitle' : PAGE_TITLE_KEYS[pathname];
  const pageTitle = pageTitleKey === undefined ? '' : t(pageTitleKey);
  // `/statistics` is a dashboard, not a document: six figures and three
  // headline tiles in a 768px column left two thirds of a 1440px screen
  // empty and squeezed two side-by-side line charts into 370px each (T28).
  // `/contacts` and `/profile` are lists of prose and keep the reading
  // measure — this is a per-route cap, not a wider shell.
  const isWideRoute = pathname.startsWith('/statistics');

  // The friend-request inbox and a person's profile are reached from Contacts (C3).
  const isActive = (to: NavTarget) =>
    to === '/'
      ? isChatRoute
      : to === '/contacts'
        ? ['/contacts', '/friend-requests', '/u/'].some((prefix) => pathname.startsWith(prefix))
        : pathname.startsWith(to);
  const badgeFor = (to: NavTarget) => (to === '/contacts' ? contactsBadge : null);

  // The shell draws exactly one person: you. `AuthUser` carries no `avatarUrl`
  // — only `ProfileDto` does, and the shell owns no data (no fetch here, per
  // the brief) — so the route hands the picture in as `myAvatarUrl`. The
  // fallback's *colour* is seeded on your id, so it matches you everywhere else.
  const me = personAvatar({ userId: user.id, displayName: user.displayName, avatarUrl: myAvatarUrl });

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

      {/* Everything below the banner. The row/column switch lives here, not on
          the root, so the banner is always a full-width strip above the rail
          and the panes at >=768px instead of a fourth column beside them. */}
      <div className="flex min-h-0 w-full flex-1 flex-col overflow-hidden panes:flex-row">
        {/* Desktop/tablet: the icon rail. Replaces the old text nav entirely. */}
        <nav
          aria-label={t('nav.landmark')}
          className="hidden w-[4.5rem] shrink-0 flex-col items-center gap-1 border-r border-hairline bg-panel-bg py-3 panes:flex"
        >
          {NAV_ITEMS.map(({ to, labelKey, Icon }) => {
            const label = t(labelKey);
            return (
              <Link
                key={to}
                to={to}
                aria-label={label}
                title={label}
                aria-current={isActive(to) ? 'page' : undefined}
                className={`tap-target flex flex-col items-center justify-center gap-0.5 rounded-panel px-2 py-2 transition-colors hover:bg-surface-hover ${
                  isActive(to) ? 'bg-accent-soft text-accent' : 'text-text-secondary'
                }`}
              >
                <span className="relative">
                  <Icon />
                  <NavBadge value={badgeFor(to)} />
                </span>
                <span className="text-[10px] leading-none">{label}</span>
              </Link>
            );
          })}

          {/* The signed-in user lives at the foot of the rail, not in the nav.
            Drawn by `shared/model/avatar` like every other person in the app
            (T25): this button had its own `initialsOf` — the fourth copy, which
            uppercased without the `vi-VN` locale so `đặng` read `DV` — and a
            flat `bg-accent`, so you were blue `AN` here and brown `AN` on your
            own profile in the same screenshot. Seeded on `user.id`, which is
            the same id `ProfilePage` seeds on, so the two cannot disagree. */}
          <Link
            to="/profile"
            aria-label={t('nav.signedInAs', { name: user.displayName })}
            title={user.displayName}
            className="tap-target mt-auto flex items-center justify-center rounded-pill"
          >
            <span
              className={`relative flex h-9 w-9 items-center justify-center overflow-hidden text-xs font-semibold text-accent-contrast ${AVATAR_SHAPE_CLASS[me.shape]}`}
              style={{ backgroundColor: me.color }}
            >
              {me.initials ?? (
                <svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor" aria-hidden="true">
                  <path d={PERSON_GLYPH_PATH} />
                </svg>
              )}
              {me.imageUrl !== null && (
                <img
                  key={me.imageUrl}
                  src={me.imageUrl}
                  alt=""
                  onError={(event) => {
                    event.currentTarget.style.display = 'none';
                  }}
                  className="absolute inset-0 h-full w-full object-cover"
                />
              )}
            </span>
          </Link>
        </nav>

        {/* The content region: two panes on chat routes, one column elsewhere. */}
        {isChatRoute ? (
          <div className="grid min-h-0 min-w-0 flex-1 grid-cols-1 panes:grid-cols-[var(--spacing-conv-list-tablet)_1fr] lg:grid-cols-[var(--spacing-conv-list)_1fr]">
            <aside
              aria-label={t('list.landmark')}
              className={`min-h-0 min-w-0 flex-col overflow-hidden border-hairline bg-panel-bg panes:flex panes:border-r ${
                inThread ? 'hidden' : 'flex'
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
                inThread ? 'flex' : 'hidden'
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
              <h1 className="ellipsis text-base font-semibold">{pageTitle}</h1>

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

            <div className="scroll-pane flex-1 px-pane-x py-4">
              <div className={`mx-auto w-full ${isWideRoute ? 'max-w-[88rem]' : 'max-w-3xl'}`}>
                {children}
              </div>
            </div>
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
                  aria-label={label}
                  aria-current={isActive(to) ? 'page' : undefined}
                  className={`tap-target flex flex-1 flex-col items-center justify-center gap-0.5 py-1.5 ${
                    isActive(to) ? 'text-accent' : 'text-text-secondary'
                  }`}
                >
                  <span className="relative">
                    <Icon />
                    <NavBadge value={badgeFor(to)} />
                  </span>
                  <span className="text-[11px] leading-none">{label}</span>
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
    <div className="flex h-full flex-col items-center justify-center gap-3 px-pane-x text-center">
      <span className="flex h-16 w-16 items-center justify-center rounded-pill bg-accent-soft text-accent">
        <ChatsIcon className="h-8 w-8" />
      </span>
      <p className="text-sm text-text-muted">{t('nav.noConversationSelected')}</p>
    </div>
  );
}
