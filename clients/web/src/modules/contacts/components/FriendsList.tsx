import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { FriendRowMenu } from '@web/modules/contacts/components/FriendRowMenu';
import { CONTACTS_SEARCH_ID } from '@web/modules/contacts/components/searchId';
import { arrangeFriends, countFriends, splitOnline } from '@web/modules/contacts/friendsList';
import type { SortDirection } from '@web/modules/contacts/groupByInitial';
import { useContactsQuery } from '@web/modules/contacts/hooks/useContacts';
import { useFriendsOnline, useOpenDirectConversation } from '@web/modules/chat';
import type { ContactDto } from '@web/modules/contacts/types';
import { UNKNOWN_PERSON_KEY, personName } from '@web/modules/chat/model/display-name';
import { AvatarView } from '@web/shared/components/AvatarView';
import { SegmentedControl } from '@web/shared/components/SegmentedControl';
import { useI18n } from '@web/shared/i18n';
import { personAvatar } from '@web/shared/model/avatar';
import { Button, EmptyState, Input, Skeleton, SkeletonGroup } from '@web/shared/ui';

/** The empty state's button: the thing to do about no friends is search for one. */
const focusSearch = (): void => document.getElementById(CONTACTS_SEARCH_ID)?.focus();

const rowClass =
  'flex min-h-16 min-w-0 flex-1 items-center gap-3 rounded-panel px-3 py-2 text-base text-text-primary transition-colors';

function RowsSkeleton({ label }: { readonly label: string }) {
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

/**
 * The friends list (FR-1.14, D-120): "Bạn bè (N)", a filter box, A–Z / Z–A, and
 * the friends under their initials. What the box and the sort do is
 * `arrangeFriends` (pure, tested); this draws it.
 *
 * Keyboard: Up/Down walk the rows, across the letter headers; Enter opens one.
 * A friend whose profile is gone (`displayName === null`) is shown as such, with
 * no profile to open and no menu: there is nobody to message or block, and
 * unfriending is done from the profile, which does not exist either.
 */
export function FriendsList() {
  const { t, text, locale, formatNumber } = useI18n();
  const contacts = useContactsQuery();
  const directMessage = useOpenDirectConversation();
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortDirection>('asc');

  const total = contacts.data?.length ?? 0;
  const groups = contacts.isSuccess
    ? arrangeFriends(contacts.data, (contact) => contact.displayName, { query, sort }, locale)
    : [];
  const shown = countFriends(groups);
  const filtering = query.trim().length > 0;
  // FR-3.10, D-181: the friends who are online, lifted into an *Online (N)* section at the top. The
  // filter box and the sort have already been applied to `groups`, so they apply to both sections.
  const friendsOnline = useFriendsOnline();
  const split = splitOnline(groups, (contact) => contact.contactId, friendsOnline.online);

  /**
   * One friend's row. `online` draws the green dot (FR-3.10, D-181); the words are the *Online (N)*
   * heading above it, so the dot stays decorative. A friend whose profile is gone has no dot: there is
   * nobody to be online.
   */
  const renderFriend = (contact: ContactDto, online: boolean) => {
    const avatar = (
      <AvatarView
        size="lg"
        online={online && contact.displayName !== null}
        avatar={personAvatar({
          userId: contact.contactId,
          displayName: contact.displayName,
          avatarUrl: contact.avatarUrl,
        })}
      />
    );
    return (
      <li key={contact.contactId} className="flex items-center gap-1 pr-2">
        {/* FR-1.6 (T19/D3): `null` means identity has no live profile for the
            id — said plainly (`UNKNOWN_PERSON`), never as a UUID. */}
        {contact.displayName === null ? (
          <span className={rowClass}>
            {avatar}
            <span className="ellipsis text-text-muted italic">{personName(null, t(UNKNOWN_PERSON_KEY))}</span>
          </span>
        ) : (
          <>
            <Link
              to="/u/$userId"
              params={{ userId: contact.contactId }}
              data-person-row
              data-person-id={contact.contactId}
              className={`${rowClass} hover:bg-surface-hover`}
            >
              {avatar}
              <span className="ellipsis font-medium">{contact.displayName}</span>
            </Link>
            <FriendRowMenu
              userId={contact.contactId}
              name={contact.displayName}
              onMessage={directMessage.open}
              messageBusy={directMessage.pendingUserId !== null}
            />
          </>
        )}
      </li>
    );
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    // The menu inside a row owns its own arrows.
    if (step === 0 || (event.target as HTMLElement).closest('[role="menu"]') !== null) return;
    const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-person-row]')];
    const at = rows.indexOf(document.activeElement as HTMLElement);
    const next = rows[at === -1 ? (step === 1 ? 0 : rows.length - 1) : at + step];
    if (next === undefined) return;
    event.preventDefault();
    next.focus();
  };

  return (
    <section aria-label={t('contacts.yours')} onKeyDown={onKeyDown}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pb-3">
        <h2 id="friends-title" className="min-w-0 flex-1 text-lg font-semibold text-text-primary">
          {contacts.isSuccess
            ? t('contacts.friendsTitle', { count: formatNumber(total) })
            : t('contacts.friends')}
        </h2>
        {total > 1 && (
          <>
            <span id="friends-sort-label" className="sr-only">
              {t('contacts.sortLabel')}
            </span>
            <SegmentedControl<SortDirection>
              labelledBy="friends-sort-label"
              value={sort}
              onChange={setSort}
              options={[
                { value: 'asc', label: t('contacts.sortAsc') },
                { value: 'desc', label: t('contacts.sortDesc') },
              ]}
            />
          </>
        )}
      </div>

      {total > 0 && (
        <div className="pb-2">
          <Input
            id="friends-filter"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('contacts.filterPlaceholder')}
            aria-label={t('contacts.filterLabel')}
          />
        </div>
      )}

      {contacts.isPending && <RowsSkeleton label={t('contacts.loading')} />}
      {contacts.isError && (
        <p role="alert" className="px-3 py-2 text-sm text-danger">
          {t('contacts.loadFailed')}
        </p>
      )}
      {contacts.isSuccess && total === 0 && (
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
      {contacts.isSuccess && total > 0 && filtering && shown === 0 && (
        <EmptyState variant="row" message={t('contacts.noFriendMatches', { query: query.trim() })} />
      )}

      {split.online.length > 0 && (
        <section
          aria-labelledby="friends-online-title"
          data-testid="friends-online"
          className="mb-3 rounded-panel border border-hairline bg-panel-bg pb-2"
        >
          <h3 id="friends-online-title" className="px-3 pt-3 pb-1 text-xs font-semibold text-accent-fg">
            {t('contacts.onlineTitle', { count: formatNumber(split.online.length) })}
          </h3>
          <ul aria-labelledby="friends-online-title">
            {split.online.map((contact) => renderFriend(contact, true))}
          </ul>
        </section>
      )}

      {split.groups.length > 0 && (
        <ul id="contacts-list" className="rounded-panel border border-hairline bg-panel-bg pb-2">
          {split.groups.map((group) => (
            <li key={group.letter}>
              <div
                aria-hidden="true"
                className="sticky top-0 z-10 rounded-t-panel bg-panel-bg px-3 pt-3 pb-1 text-xs font-semibold text-accent-fg"
              >
                {group.letter}
              </div>
              <ul aria-label={group.letter}>{group.items.map((contact) => renderFriend(contact, false))}</ul>
            </li>
          ))}
        </ul>
      )}

      {directMessage.error !== null && (
        <p role="alert" className="px-3 pt-2 text-sm text-danger">
          {t('contacts.openFailed', { reason: text(directMessage.error) })}
        </p>
      )}
    </section>
  );
}
