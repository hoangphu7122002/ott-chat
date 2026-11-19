import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { Link, Outlet, useRouterState } from '@tanstack/react-router';
import { useContactsQuery, useUserSearchQuery } from '@web/modules/contacts/hooks/useContacts';
import { groupByInitial } from '@web/modules/contacts/groupByInitial';
import { useSendFriendRequest, useFriendRequestsQuery } from '@web/modules/people/hooks/usePeople';
import { useAuthContext } from '@web/modules/auth';
import { incomingBadge, isSelf, searchRowOffer } from '@web/modules/people/model/people';
import type { FriendRequestDto } from '@web/modules/people/types';
import { useOpenDirectConversation } from '@web/modules/chat';
import { UNKNOWN_PERSON_KEY, personName } from '@web/modules/chat/model/display-name';
import { AvatarView } from '@web/shared/components/AvatarView';
import { useI18n } from '@web/shared/i18n';
import { personAvatar } from '@web/shared/model/avatar';
import { Button, EmptyState, Input, Skeleton, SkeletonGroup } from '@web/shared/ui';

/**
 * The frame of every contacts screen — the list of people, the friend-request
 * inbox and one person's profile are **one screen** with one list.
 *
 * ## Two panes, by the pane's own width
 *
 * - **>= 48rem of pane** (`@3xl`): the list on the left (menu, search, people),
 *   whatever the route is selected on the right. On a 1440px screen that is
 *   352 + ~1000px; on an iPad in landscape (1024px, less the 64px rail) it is
 *   still 352 + ~600px.
 * - **narrower**: one column at a time, as it always was. `/contacts` is the
 *   list; a person or the inbox is the whole screen, with a way back.
 *
 * The switch is a **container** query, not a viewport one. This screen sits
 * beside the nav rail, so the viewport minus 64px is what it really has; an
 * iPad in portrait (820px) has ~750px and stays one column rather than cramming
 * 352px of list beside 400px of person.
 *
 * ## The URL is the selection
 *
 * `/contacts` nothing selected · `/u/:id` a person · `/friend-requests` (and
 * its alias `/contacts/requests`) the inbox. There is no "selected" state in
 * here: the selected row is the one whose link matches the URL, so deep links,
 * reload and Back all work with nothing extra to keep in step.
 *
 * Keyboard: Tab goes search → menu → rows; Up/Down move between rows; Enter
 * opens one. When the right pane is the whole screen (one column) a navigation
 * moves focus into it, and Back to contacts returns to the row you left.
 */

const SEARCH_ID = 'contacts-search';
const REQUESTS_PATHS: readonly string[] = ['/friend-requests', '/contacts/requests'];

/** The empty state's button: the thing to do about no contacts is search for one. */
function focusSearch(): void {
  document.getElementById(SEARCH_ID)?.focus();
}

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

function BackIcon() {
  return (
    <svg {...iconProps} className="h-5 w-5 shrink-0 rtl:rotate-180">
      <path d="m15 18-6-6 6-6" {...stroke} />
    </svg>
  );
}

/** One entry of the menu above the list (Zalo's "Friend list", "Friend requests"). */
function MenuLink({
  to,
  current,
  icon,
  children,
}: {
  readonly to: '/contacts' | '/friend-requests';
  readonly current: boolean;
  readonly icon: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <Link
      to={to}
      aria-current={current ? 'page' : undefined}
      className={`flex min-h-14 items-center gap-3 rounded-panel px-3 text-base font-medium text-text-primary transition-colors ${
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

/** Same box as a real row, so the list landing moves nothing. */
function ContactRowsSkeleton({ label }: { readonly label: string }) {
  return (
    <SkeletonGroup label={label}>
      {Array.from({ length: 6 }, (_, index) => (
        <div key={index} className="flex h-16 items-center gap-3 px-3">
          <Skeleton shape="circle" className="size-avatar-lg" />
          <Skeleton className={`h-3.5 ${index % 2 === 0 ? 'w-2/5' : 'w-1/3'}`} />
        </div>
      ))}
    </SkeletonGroup>
  );
}

const rowClass =
  'flex min-h-16 min-w-0 flex-1 items-center gap-3 rounded-panel px-3 py-2 text-base text-text-primary transition-colors';

function Sidebar({
  selectedId,
  onRequests,
}: {
  readonly selectedId: string | null;
  readonly onRequests: boolean;
}) {
  const { t, text, tp, locale, formatNumber } = useI18n();
  const auth = useAuthContext();
  const meId = auth.status === 'signedIn' ? auth.user.id : null;
  const [query, setQuery] = useState('');
  const contacts = useContactsQuery();
  const search = useUserSearchQuery(query);
  // D-120: "Add" sends a friend request; the person is a contact once they
  // accept. What each tap came back as is kept per person, so the row can say
  // "Request sent" (or "Friends", if they had already asked you) instead of
  // pretending they were added.
  const addContact = useSendFriendRequest();
  const [sent, setSent] = useState<ReadonlyMap<string, FriendRequestDto['status']>>(new Map());
  const incoming = useFriendRequestsQuery('incoming');
  const incomingCount = incoming.data?.length ?? 0;
  const badge = incomingBadge(incomingCount);
  // UC-01: a 1:1 conversation starts from a person — a contact or a search result.
  const directMessage = useOpenDirectConversation();
  const searching = query.trim().length > 0;
  // D-159 (BUG-001): who the caller may message — their friends, plus anyone whose
  // request they have just answered into friendship.
  const friendIds = new Set((contacts.data ?? []).map((contact) => contact.contactId));
  const offer = (userId: string) => searchRowOffer(friendIds.has(userId), sent.get(userId));

  // A deep link to someone far down the alphabet must show them selected.
  const ready = contacts.isSuccess && !searching;
  useEffect(() => {
    if (!ready || selectedId === null) return;
    document
      .querySelector<HTMLElement>(`[data-person-id="${CSS.escape(selectedId)}"]`)
      ?.scrollIntoView({ block: 'center' });
  }, [ready, selectedId]);

  // Up/Down walk the rows in the order they are drawn, across group headers.
  const onListKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (step === 0) return;
    const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-person-row]')];
    const at = rows.indexOf(document.activeElement as HTMLElement);
    const next = rows[at === -1 ? (step === 1 ? 0 : rows.length - 1) : at + step];
    if (next === undefined) return;
    event.preventDefault();
    next.focus();
  };

  const groups =
    contacts.isSuccess && !searching
      ? groupByInitial(contacts.data, (contact) => contact.displayName, locale)
      : [];

  return (
    <>
      <div className="shrink-0 space-y-2 px-3 pt-3 pb-1">
        <Input
          id={SEARCH_ID}
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('contacts.searchPlaceholder')}
          aria-label={t('contacts.findPeople')}
          leading={<SearchIcon />}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowDown') return;
            const first = document.querySelector<HTMLElement>('#contacts-list [data-person-row]');
            if (first === null) return;
            event.preventDefault();
            first.focus();
          }}
        />
        <nav aria-label={t('contacts.menuLabel')} className="space-y-0.5">
          <MenuLink to="/contacts" current={!onRequests} icon={<FriendsIcon />}>
            <span className="min-w-0 flex-1">{t('contacts.friends')}</span>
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
        </nav>
      </div>

      <div id="contacts-list" onKeyDown={onListKeyDown} className="scroll-pane flex-1 px-1.5 pt-1 pb-3">
        {searching ? (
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
        ) : (
          <section aria-label={t('contacts.yours')}>
            {contacts.isPending && <ContactRowsSkeleton label={t('contacts.loading')} />}
            {contacts.isError && (
              <p role="alert" className="px-3 py-2 text-sm text-danger">
                {t('contacts.loadFailed')}
              </p>
            )}
            {contacts.isSuccess && contacts.data.length === 0 && (
              <EmptyState
                illustration="contacts"
                compact
                message={t('contacts.empty')}
                action={
                  <Button size="lg" onClick={focusSearch}>
                    {t('contacts.emptyCta')}
                  </Button>
                }
              />
            )}
            {contacts.isSuccess && contacts.data.length > 0 && (
              <>
                <p className="px-3 pt-2 pb-1 text-xs font-semibold tracking-wide text-text-muted uppercase">
                  {t('contacts.yours')}
                  <span className="ml-1 tabular-nums">({formatNumber(contacts.data.length)})</span>
                </p>
                <ul>
                  {groups.map((group) => (
                    <li key={group.letter}>
                      <div
                        aria-hidden="true"
                        className="sticky top-0 z-10 bg-panel-bg px-3 pt-3 pb-1 text-xs font-semibold text-accent-fg"
                      >
                        {group.letter}
                      </div>
                      <ul aria-label={group.letter}>
                        {group.items.map((contact) => {
                          const selected = contact.contactId === selectedId;
                          const avatar = (
                            <AvatarView
                              size="lg"
                              avatar={personAvatar({
                                userId: contact.contactId,
                                displayName: contact.displayName,
                                avatarUrl: contact.avatarUrl,
                              })}
                            />
                          );
                          return (
                            <li key={contact.contactId} className="flex">
                              {/* FR-1.6 (T19/D3): `null` means identity has no live
                                  profile for the id — said plainly (`UNKNOWN_PERSON`),
                                  never as a UUID, and with no profile to open. */}
                              {contact.displayName === null ? (
                                <span className={rowClass}>
                                  {avatar}
                                  <span className="ellipsis text-text-muted italic">
                                    {personName(null, t(UNKNOWN_PERSON_KEY))}
                                  </span>
                                </span>
                              ) : (
                                <Link
                                  to="/u/$userId"
                                  params={{ userId: contact.contactId }}
                                  data-person-row
                                  data-person-id={contact.contactId}
                                  aria-current={selected ? 'page' : undefined}
                                  className={`${rowClass} ${selected ? 'bg-surface-selected' : 'hover:bg-surface-hover'}`}
                                >
                                  {avatar}
                                  <span className="ellipsis font-medium">{contact.displayName}</span>
                                </Link>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        )}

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
    </>
  );
}

export function ContactsLayout() {
  const { t } = useI18n();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const onRequests = REQUESTS_PATHS.includes(pathname);
  const detail = pathname !== '/contacts' && pathname !== '/contacts/';
  const selectedId = pathname.startsWith('/u/') ? decodeURIComponent(pathname.slice(3)) : null;

  const listRef = useRef<HTMLElement>(null);
  const detailRef = useRef<HTMLDivElement>(null);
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
    // A hidden pane has no offsetParent: that is how this knows it is one column.
    const oneColumn = listRef.current?.offsetParent === null;
    if (detail && oneColumn) {
      detailRef.current?.focus({ preventScroll: true });
    } else if (!detail && !oneColumn && lastSelected.current !== null) {
      document.querySelector<HTMLElement>(`[data-person-id="${CSS.escape(lastSelected.current)}"]`)?.focus();
    }
  }, [pathname, detail]);

  return (
    <div className="@container size-full">
      <div className="grid size-full min-h-0 grid-cols-1 @3xl:grid-cols-[var(--spacing-conv-list)_1fr]">
        <aside
          ref={listRef}
          aria-label={t('nav.contacts')}
          className={`min-h-0 min-w-0 flex-col overflow-hidden border-hairline bg-panel-bg @3xl:flex @3xl:border-r ${
            detail ? 'hidden' : 'flex'
          }`}
        >
          <Sidebar selectedId={selectedId} onRequests={onRequests} />
        </aside>

        <div
          ref={detailRef}
          tabIndex={-1}
          className={`scroll-pane min-w-0 bg-thread-bg focus:outline-none @3xl:block ${detail ? 'block' : 'hidden'}`}
        >
          <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col px-pane-x py-4 @3xl:px-8 @3xl:py-8">
            <Link
              to="/contacts"
              className="tap-target -ml-2 mb-2 inline-flex w-fit items-center gap-1 rounded-field px-2 text-sm font-semibold text-accent-fg hover:bg-accent-soft @3xl:hidden"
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
