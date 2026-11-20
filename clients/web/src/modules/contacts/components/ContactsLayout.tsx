import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { Link, Outlet, useRouterState } from '@tanstack/react-router';
import { CONTACTS_SEARCH_ID } from '@web/modules/contacts/components/searchId';
import { useContactsQuery, useUserSearchQuery } from '@web/modules/contacts/hooks/useContacts';
import { useSendFriendRequest, useFriendRequestsQuery } from '@web/modules/people/hooks/usePeople';
import { useAuthContext } from '@web/modules/auth';
import { incomingBadge, isSelf, searchRowOffer } from '@web/modules/people/model/people';
import type { FriendRequestDto } from '@web/modules/people/types';
import { useOpenDirectConversation } from '@web/modules/chat';
import { AvatarView } from '@web/shared/components/AvatarView';
import { useI18n } from '@web/shared/i18n';
import { personAvatar } from '@web/shared/model/avatar';
import { Button, EmptyState, Input } from '@web/shared/ui';

/**
 * The frame of every contacts screen — Zalo's "Danh bạ": a menu on the left,
 * whatever it points at on the right, one screen.
 *
 * ## The menu
 *
 * Friends (N) · Friend requests (a badge for what is waiting) · Blocked, above
 * a find-people search (name or email → Add / Message). Typing in the search
 * lists the matches under the menu; clearing it brings the menu back to rest.
 * There is no groups entry: groups live in the conversation list, and there is
 * no group-invitation inbox.
 *
 * ## Two panes, by the pane's own width
 *
 * - **>= 48rem of pane** (`@3xl`): the menu on the left, the selection on the
 *   right. On a 1440px screen that is 352 + ~1000px; on an iPad in landscape
 *   (1024px, less the 64px rail) it is still 352 + ~600px.
 * - **narrower**: one column. The menu becomes a row of tabs over the page; a
 *   person's profile takes the whole screen, with a way back. While the search
 *   has text, its results take the screen instead of the page.
 *
 * The switch is a **container** query, not a viewport one. This screen sits
 * beside the nav rail, so the viewport minus 64px is what it really has; an
 * iPad in portrait (820px) has ~750px and stays one column.
 *
 * ## The URL is the selection
 *
 * `/contacts` friends · `/friend-requests` (alias `/contacts/requests`) the
 * inbox · `/contacts/blocked` the blocked list · `/u/:id` a person. There is no
 * "selected" state in here: the current menu entry is the one the URL names, so
 * deep links, reload and Back all work with nothing extra to keep in step.
 *
 * Keyboard: Tab goes search → menu → page; Down in the search jumps to the first
 * friend. When a person takes the whole screen (one column) a navigation moves
 * focus into it, and Back to contacts returns to the row you left.
 */

const REQUESTS_PATHS: readonly string[] = ['/friend-requests', '/contacts/requests'];

const iconProps = {
  className: 'h-5 w-5 shrink-0',
  viewBox: '0 0 24 24',
  fill: 'none',
  'aria-hidden': true,
} as const;
const stroke = {
  stroke: 'currentColor',
  strokeWidth: 1.7,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const;

function SearchIcon() {
  return (
    <svg {...iconProps}>
      <path d="M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16ZM21 21l-4.3-4.3" {...stroke} />
    </svg>
  );
}

function FriendsIcon() {
  return (
    <svg {...iconProps}>
      <path
        d="M16 20v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 18.5V20M10 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM20 20v-1.5a3.5 3.5 0 0 0-2.6-3.4M15.4 4.6a3.5 3.5 0 0 1 0 6.8"
        {...stroke}
      />
    </svg>
  );
}

function RequestsIcon() {
  return (
    <svg {...iconProps}>
      <path
        d="M15 20v-1.5a3.5 3.5 0 0 0-3.5-3.5h-4A3.5 3.5 0 0 0 4 18.5V20M9.5 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM19 8v6M22 11h-6"
        {...stroke}
      />
    </svg>
  );
}

function BlockedIcon() {
  return (
    <svg {...iconProps}>
      <path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM5.6 5.6l12.8 12.8" {...stroke} />
    </svg>
  );
}

function QrIcon() {
  return (
    <svg {...iconProps}>
      <path
        d="M4 4h6v6H4V4ZM14 4h6v6h-6V4ZM4 14h6v6H4v-6ZM14 14h3v3h-3v-3ZM20 14v3M14 20h3M20 20h0"
        {...stroke}
      />
    </svg>
  );
}

function BackIcon() {
  return (
    <svg {...iconProps} className="h-5 w-5 shrink-0 rtl:rotate-180">
      <path d="m15 18-6-6 6-6" {...stroke} />
    </svg>
  );
}

type MenuPath = '/contacts' | '/friend-requests' | '/contacts/blocked' | '/contacts/qr';

/** One entry of the menu (Zalo's "Danh sách bạn bè", "Lời mời kết bạn"). A tab in one column, a row beside the page. */
function MenuLink({
  to,
  current,
  icon,
  children,
}: {
  readonly to: MenuPath;
  readonly current: boolean;
  readonly icon: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <Link
      to={to}
      aria-current={current ? 'page' : undefined}
      className={`flex min-h-12 shrink-0 items-center gap-2 rounded-panel px-3 text-sm font-medium text-text-primary transition-colors @3xl:min-h-14 @3xl:gap-3 @3xl:text-base ${
        current ? 'bg-surface-selected' : 'hover:bg-surface-hover'
      }`}
    >
      <span
        aria-hidden="true"
        className="flex size-9 shrink-0 items-center justify-center rounded-pill bg-accent-soft text-accent-fg"
      >
        {icon}
      </span>
      {children}
    </Link>
  );
}

const rowClass =
  'flex min-h-16 min-w-0 flex-1 items-center gap-3 rounded-panel px-3 py-2 text-base text-text-primary transition-colors';

function Sidebar({
  query,
  onQuery,
  searching,
  onFriends,
  onRequests,
  onBlocked,
  onQr,
}: {
  readonly query: string;
  readonly onQuery: (value: string) => void;
  readonly searching: boolean;
  readonly onFriends: boolean;
  readonly onRequests: boolean;
  readonly onBlocked: boolean;
  readonly onQr: boolean;
}) {
  const { t, text, tp, formatNumber } = useI18n();
  const auth = useAuthContext();
  const meId = auth.status === 'signedIn' ? auth.user.id : null;
  const contacts = useContactsQuery();
  const search = useUserSearchQuery(query);
  // D-120: "Add" sends a friend request; the person is a friend once they
  // accept. What each tap came back as is kept per person, so the row can say
  // "Request sent" (or "Friends", if they had already asked you) instead of
  // pretending they were added.
  const addContact = useSendFriendRequest();
  const [sent, setSent] = useState<ReadonlyMap<string, FriendRequestDto['status']>>(new Map());
  const incoming = useFriendRequestsQuery('incoming');
  const incomingCount = incoming.data?.length ?? 0;
  const badge = incomingBadge(incomingCount);
  // UC-01: a 1:1 conversation starts from a person — a friend or a search result.
  const directMessage = useOpenDirectConversation();
  // D-159 (BUG-001): who the caller may message — their friends, plus anyone whose
  // request they have just answered into friendship.
  const friendIds = new Set((contacts.data ?? []).map((contact) => contact.contactId));
  const offer = (userId: string) => searchRowOffer(friendIds.has(userId), sent.get(userId));

  // Up/Down walk the search results in the order they are drawn.
  const onResultsKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (step === 0) return;
    const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-person-row]')];
    const at = rows.indexOf(document.activeElement as HTMLElement);
    const next = rows[at === -1 ? (step === 1 ? 0 : rows.length - 1) : at + step];
    if (next === undefined) return;
    event.preventDefault();
    next.focus();
  };

  return (
    <>
      <div className="shrink-0 space-y-2 px-3 pt-3 pb-1">
        <Input
          id={CONTACTS_SEARCH_ID}
          type="search"
          value={query}
          onChange={(event) => onQuery(event.target.value)}
          placeholder={t('contacts.searchPlaceholder')}
          aria-label={t('contacts.findPeople')}
          leading={<SearchIcon />}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowDown') return;
            const first = document.querySelector<HTMLElement>(
              '#contacts-results [data-person-row], #contacts-list [data-person-row]',
            );
            if (first === null) return;
            event.preventDefault();
            first.focus();
          }}
        />
        <nav
          aria-label={t('contacts.menuLabel')}
          className="flex gap-1 overflow-x-auto pb-1 @3xl:block @3xl:space-y-0.5 @3xl:overflow-visible @3xl:pb-0"
        >
          <MenuLink to="/contacts" current={onFriends} icon={<FriendsIcon />}>
            <span className="ellipsis min-w-0 flex-1">
              {t('contacts.friends')}
              {contacts.isSuccess && (
                <span className="ml-1 tabular-nums">({formatNumber(contacts.data.length)})</span>
              )}
            </span>
          </MenuLink>
          <MenuLink to="/friend-requests" current={onRequests} icon={<RequestsIcon />}>
            <span className="ellipsis min-w-0 flex-1">{t('people.requestsEntry')}</span>
            {badge !== null && (
              <span className="flex items-center">
                <span className="sr-only">{tp('people.requestsNew', incomingCount)}</span>
                <span
                  aria-hidden="true"
                  className="flex h-5 min-w-5 items-center justify-center rounded-pill bg-badge-bg px-1.5 text-micro leading-none font-semibold text-badge-text tabular-nums"
                >
                  {badge}
                </span>
              </span>
            )}
          </MenuLink>
          <MenuLink to="/contacts/qr" current={onQr} icon={<QrIcon />}>
            <span className="ellipsis min-w-0 flex-1">{t('qr.menuEntry')}</span>
          </MenuLink>
          <MenuLink to="/contacts/blocked" current={onBlocked} icon={<BlockedIcon />}>
            <span className="ellipsis min-w-0 flex-1">{t('people.blockedList')}</span>
          </MenuLink>
        </nav>
      </div>

      {searching && (
        <div
          id="contacts-results"
          onKeyDown={onResultsKeyDown}
          className="scroll-pane flex-1 border-t border-hairline px-1.5 pt-1 pb-3 @3xl:mt-1"
        >
          <section aria-label={t('contacts.findPeople')}>
            {search.isError && (
              <p role="alert" className="px-3 py-2 text-sm text-danger">
                {t('contacts.searchFailed')}
              </p>
            )}
            {search.isSuccess && (
              <ul>
                {search.data.length === 0 && <EmptyState variant="row" message={t('contacts.noMatches')} />}
                {search.data.map((user) => (
                  <li key={user.id} className="flex min-w-0 items-center gap-1">
                    <Link
                      to="/u/$userId"
                      params={{ userId: user.id }}
                      data-person-row
                      className={`${rowClass} hover:bg-surface-hover`}
                    >
                      <AvatarView
                        avatar={personAvatar({ userId: user.id, displayName: user.displayName })}
                        size="lg"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="ellipsis block font-medium">{user.displayName}</span>
                        {user.email && (
                          <span className="ellipsis block text-xs text-text-secondary">{user.email}</span>
                        )}
                      </span>
                    </Link>
                    {isSelf(meId, user.id) ? (
                      <span className="shrink-0 px-2 text-sm font-medium text-text-secondary">
                        {t('people.isYou')}
                      </span>
                    ) : (
                      <span className="flex shrink-0 items-center">
                        {/* D-159: the server refuses a conversation with a non-friend, so the
                            button is only offered where it can work. */}
                        {offer(user.id).message && (
                          <Button
                            variant="accent-text"
                            className="px-2"
                            onClick={() => directMessage.open(user.id)}
                            disabled={directMessage.pendingUserId !== null}
                            aria-label={t('contacts.messageLabel', { name: user.displayName })}
                          >
                            {t('contacts.message')}
                          </Button>
                        )}
                        {offer(user.id).add !== 'add' ? (
                          <span
                            role="status"
                            className="shrink-0 px-2 text-sm font-medium text-text-secondary"
                          >
                            {t(offer(user.id).add === 'friends' ? 'people.nowFriends' : 'people.requestSent')}
                          </span>
                        ) : (
                          <Button
                            variant="accent-text"
                            className="px-2"
                            onClick={() =>
                              addContact.mutate(user.id, {
                                onSuccess: (request) =>
                                  setSent((current) => new Map(current).set(user.id, request.status)),
                              })
                            }
                            disabled={addContact.isPending}
                          >
                            {t('contacts.add')}
                          </Button>
                        )}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {directMessage.error !== null && (
            <p role="alert" className="px-3 pt-2 text-sm text-danger">
              {t('contacts.openFailed', { reason: text(directMessage.error) })}
            </p>
          )}
          {addContact.isError && (
            <p role="alert" className="px-3 pt-2 text-sm text-danger">
              {t('contacts.actionFailed')}
            </p>
          )}
        </div>
      )}
    </>
  );
}

export function ContactsLayout() {
  const { t } = useI18n();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const onRequests = REQUESTS_PATHS.includes(pathname);
  const onBlocked = pathname === '/contacts/blocked';
  const onQr = pathname === '/contacts/qr';
  const selectedId = pathname.startsWith('/u/') ? decodeURIComponent(pathname.slice(3)) : null;
  const onPerson = selectedId !== null;
  // A person's profile is "inside" Friends: Friends stays the current entry, as it was.
  const onFriends = !onRequests && !onBlocked && !onQr;

  const [query, setQuery] = useState('');
  const searching = query.trim().length > 0;

  const listRef = useRef<HTMLElement>(null);
  const detailRef = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLAnchorElement>(null);
  const lastSelected = useRef<string | null>(null);
  const first = useRef(true);
  if (selectedId !== null) lastSelected.current = selectedId;

  useEffect(() => {
    // Not on arrival: a deep link or a reload keeps the browser's own focus.
    if (first.current) {
      first.current = false;
      return;
    }
    if (detailRef.current !== null) detailRef.current.scrollTop = 0;
    // The way-back link is drawn only when a person has the whole screen: that
    // is how this knows it is one column.
    const oneColumn = backRef.current !== null && backRef.current.offsetParent !== null;
    if (onPerson && oneColumn) {
      detailRef.current?.focus({ preventScroll: true });
    } else if (!onPerson && lastSelected.current !== null) {
      document.querySelector<HTMLElement>(`[data-person-id="${CSS.escape(lastSelected.current)}"]`)?.focus();
    }
  }, [pathname, onPerson]);

  return (
    <div className="@container size-full">
      <div className="flex size-full min-h-0 flex-col @3xl:grid @3xl:grid-cols-[var(--spacing-conv-list)_1fr]">
        <aside
          ref={listRef}
          aria-label={t('nav.contacts')}
          className={`min-w-0 flex-col overflow-hidden border-hairline bg-panel-bg @3xl:flex @3xl:min-h-0 @3xl:border-r ${
            onPerson ? 'hidden' : 'flex'
          } ${searching ? 'min-h-0 flex-1' : 'shrink-0'} @3xl:flex-none`}
        >
          <Sidebar
            query={query}
            onQuery={setQuery}
            searching={searching}
            onFriends={onFriends}
            onRequests={onRequests}
            onBlocked={onBlocked}
            onQr={onQr}
          />
        </aside>

        <div
          ref={detailRef}
          tabIndex={-1}
          className={`scroll-pane min-h-0 min-w-0 flex-1 bg-thread-bg focus:outline-none @3xl:block ${
            searching && !onPerson ? 'hidden' : 'block'
          }`}
        >
          <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col px-pane-x py-4 @3xl:px-8 @3xl:py-8">
            <Link
              ref={backRef}
              to="/contacts"
              className={`tap-target -ml-2 mb-2 w-fit items-center gap-1 rounded-field px-2 text-sm font-semibold text-accent-fg hover:bg-accent-soft ${
                onPerson ? 'inline-flex @3xl:hidden' : 'hidden'
              }`}
            >
              <BackIcon />
              {t('contacts.back')}
            </Link>
            <Outlet />
          </div>
        </div>
      </div>
    </div>
  );
}
