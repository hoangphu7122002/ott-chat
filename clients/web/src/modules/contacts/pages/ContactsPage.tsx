import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useContactsQuery, useUserSearchQuery } from '@web/modules/contacts/hooks/useContacts';
import {
  useFriendRequestsQuery,
  useSendFriendRequest,
  useUnfriend,
} from '@web/modules/people/hooks/usePeople';
import { incomingBadge } from '@web/modules/people/model/people';
import type { FriendRequestDto } from '@web/modules/people/types';
import { useOpenDirectConversation } from '@web/modules/chat';
import { AVATAR_SHAPE_CLASS, PERSON_GLYPH_PATH, personAvatar } from '@web/shared/model/avatar';
import { UNKNOWN_PERSON_KEY, personName } from '@web/modules/chat/model/display-name';
import { useI18n } from '@web/shared/i18n';
import type { Avatar } from '@web/shared/model/avatar';

/**
 * Thin view (ADR-007 §1): request, render, done. Contacts has no client-side rule
 * to get wrong, so there is no `model/` here — the list is `GET /contacts` (your
 * friends, D-120), adding is `GET /users?q=` to find someone then a friend
 * request (`POST /friend-requests`), removing is unfriending.
 *
 * Layout: renders into the shell's non-chat column (T1's contract) — the scroll
 * pane, the gutter and the "Contacts" heading all belong to the shell, so none of
 * them appear here. A list of people reads better narrow than at 3xl.
 */

/**
 * A person, drawn the way the rest of the app draws the same person (T17).
 *
 * This screen used to have a private `initialsOf` and a flat `bg-accent-soft`
 * wash, so Chi Lê was one colour in your contacts, another in your conversation
 * list and a third on her own messages. The colour now comes from her **user
 * id** — `contact.contactId`, `user.id` — which is the same seed every other
 * surface uses, so she is one colour and one pair of letters everywhere at once.
 *
 * `ContactDto.avatarUrl` is a real uploaded picture and beats the generated
 * fallback; the fallback stays underneath it so a URL that 404s degrades to the
 * initials rather than to the browser's broken-image glyph.
 */
function PersonAvatar({ avatar }: { readonly avatar: Avatar }) {
  return (
    <span
      aria-hidden="true"
      className={`relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden text-xs font-semibold text-accent-contrast ${AVATAR_SHAPE_CLASS[avatar.shape]}`}
      style={{ backgroundColor: avatar.color }}
    >
      {avatar.initials ?? (
        <svg className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor">
          <path d={PERSON_GLYPH_PATH} />
        </svg>
      )}
      {avatar.imageUrl !== null && (
        <img
          key={avatar.imageUrl}
          src={avatar.imageUrl}
          alt=""
          onError={(event) => {
            event.currentTarget.style.display = 'none';
          }}
          className="absolute inset-0 h-full w-full object-cover"
        />
      )}
    </span>
  );
}

function SearchIcon() {
  return (
    <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16ZM21 21l-4.3-4.3"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const rowClass = 'flex min-w-0 items-center gap-3 px-4 py-2';
const cardClass = 'overflow-hidden rounded-panel border border-hairline bg-panel-bg';
const sectionTitleClass = 'block px-1 pb-2 text-xs font-semibold uppercase tracking-wide text-text-muted';
const messageButtonClass =
  'tap-target shrink-0 rounded-field px-3 text-sm font-semibold text-accent transition-colors hover:bg-accent-soft disabled:opacity-50';

export function ContactsPage() {
  const { t, text, tp } = useI18n();
  const [query, setQuery] = useState('');
  const contacts = useContactsQuery();
  const search = useUserSearchQuery(query);
  // D-120: "Add" sends a friend request; the person is a contact once they
  // accept. What each tap came back as is kept per person, so the row can say
  // "Request sent" (or "Friends", if they had already asked you) instead of
  // pretending they were added.
  const addContact = useSendFriendRequest();
  const removeContact = useUnfriend();
  const [sent, setSent] = useState<ReadonlyMap<string, FriendRequestDto['status']>>(new Map());
  const incoming = useFriendRequestsQuery('incoming');
  const incomingCount = incoming.data?.length ?? 0;
  const badge = incomingBadge(incomingCount);
  // UC-01: a 1:1 conversation starts from a person — a contact or a search result.
  const directMessage = useOpenDirectConversation();

  return (
    <div className="mx-auto w-full max-w-xl space-y-6">
      {/* C3: the friend-request inbox, with the count the nav badge shows. */}
      <Link
        to="/friend-requests"
        className={`${cardClass} flex min-h-tap items-center justify-between gap-3 px-4 py-2 text-sm font-semibold text-text-primary hover:bg-surface-hover`}
      >
        <span>{t('people.requestsEntry')}</span>
        {badge !== null && (
          <span className="flex items-center">
            <span className="sr-only">{tp('people.requestsNew', incomingCount)}</span>
            <span
              aria-hidden="true"
              className="flex h-5 min-w-5 items-center justify-center rounded-pill bg-badge-bg px-1.5 text-[11px] leading-none font-semibold text-badge-text tabular-nums"
            >
              {badge}
            </span>
          </span>
        )}
      </Link>

      {/* Search first: on a contacts screen the thing you came to do is find someone. */}
      <div>
        <label className="block">
          <span className={sectionTitleClass}>{t('contacts.findPeople')}</span>
          <span className="relative block">
            <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-text-muted">
              <SearchIcon />
            </span>
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('contacts.searchPlaceholder')}
              className="h-tap w-full rounded-field border border-hairline bg-surface-hover pl-11 pr-4 text-sm text-text-primary placeholder:text-text-muted"
            />
          </span>
        </label>

        {search.isError && (
          <p role="alert" className="mt-2 text-sm text-danger">
            {t('contacts.searchFailed')}
          </p>
        )}

        {search.isSuccess && (
          <ul className={`mt-3 ${cardClass} divide-y divide-hairline`}>
            {search.data.length === 0 && (
              <li className="px-4 py-3 text-sm text-text-muted">{t('contacts.noMatches')}</li>
            )}
            {search.data.map((user) => (
              <li key={user.id} className={rowClass}>
                <PersonAvatar avatar={personAvatar({ userId: user.id, displayName: user.displayName })} />
                <span className="min-w-0 flex-1">
                  <Link
                    to="/u/$userId"
                    params={{ userId: user.id }}
                    className="-my-3 ellipsis block py-3 text-sm font-medium text-text-primary hover:underline"
                  >
                    {user.displayName}
                  </Link>
                  {user.email && (
                    <span className="ellipsis block text-xs text-text-secondary">{user.email}</span>
                  )}
                </span>
                <span className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => directMessage.open(user.id)}
                    disabled={directMessage.pendingUserId !== null}
                    aria-label={t('contacts.messageLabel', { name: user.displayName })}
                    className={messageButtonClass}
                  >
                    {t('contacts.message')}
                  </button>
                  {sent.has(user.id) ? (
                    <span role="status" className="shrink-0 px-3 text-sm font-medium text-text-secondary">
                      {t(sent.get(user.id) === 'accepted' ? 'people.nowFriends' : 'people.requestSent')}
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        addContact.mutate(user.id, {
                          onSuccess: (request) =>
                            setSent((current) => new Map(current).set(user.id, request.status)),
                        })
                      }
                      disabled={addContact.isPending}
                      className="tap-target shrink-0 rounded-field px-3 text-sm font-semibold text-accent transition-colors hover:bg-accent-soft disabled:opacity-50"
                    >
                      {t('contacts.add')}
                    </button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div>
        <h2 className={sectionTitleClass}>{t('contacts.yours')}</h2>

        {contacts.isPending && <p className="px-1 text-sm text-text-secondary">{t('contacts.loading')}</p>}
        {contacts.isError && (
          <p role="alert" className="px-1 text-sm text-danger">
            {t('contacts.loadFailed')}
          </p>
        )}

        {contacts.isSuccess && (
          <ul className={`${cardClass} divide-y divide-hairline`}>
            {contacts.data.length === 0 && (
              <li className="px-4 py-3 text-sm text-text-muted">{t('contacts.empty')}</li>
            )}
            {contacts.data.map((contact) => (
              <li key={contact.contactId} className={rowClass}>
                {/* FR-1.6 (T19/D3): `ContactDto.displayName` arrives now, so a
                    saved contact is a person rather than the raw `contactId`
                    this row used to print. `null` means identity has no live
                    profile for the id — said plainly, never as a UUID.

                    The wording is `UNKNOWN_PERSON`, not the `Deleted account`
                    this row used to say (T17 asked for one wording across the
                    app). Both are the same case to a reader — "we cannot name
                    this person" — but only one of them is true in both places
                    it is drawn: in a thread, `null` means identity never had a
                    profile for that id, and a soft-deleted account still
                    resolves *with its name* (AGENTS rule 6), so calling it
                    deleted there would be a lie. One vague wording beats one
                    confident wrong one. */}
                <PersonAvatar
                  avatar={personAvatar({
                    userId: contact.contactId,
                    displayName: contact.displayName,
                    avatarUrl: contact.avatarUrl,
                  })}
                />
                {contact.displayName === null ? (
                  <span className="ellipsis min-w-0 flex-1 text-sm text-text-muted italic">
                    {t(UNKNOWN_PERSON_KEY)}
                  </span>
                ) : (
                  <Link
                    to="/u/$userId"
                    params={{ userId: contact.contactId }}
                    className="-my-3 ellipsis min-w-0 flex-1 py-3 text-sm text-text-primary hover:underline"
                  >
                    {contact.displayName}
                  </Link>
                )}
                <span className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => directMessage.open(contact.contactId)}
                    disabled={directMessage.pendingUserId !== null}
                    // T17 left this reading `message contact` for someone
                    // identity has no profile row for, where every other
                    // surface says the one wording. Same fallback as the label
                    // beside it now, so the button and the name agree.
                    aria-label={t('contacts.messageLabel', {
                      name: personName(contact.displayName, t(UNKNOWN_PERSON_KEY)),
                    })}
                    className={messageButtonClass}
                  >
                    {t('contacts.message')}
                  </button>
                  <button
                    type="button"
                    onClick={() => removeContact.mutate(contact.contactId)}
                    disabled={removeContact.isPending}
                    className="tap-target shrink-0 rounded-field px-3 text-sm font-medium text-danger transition-colors hover:bg-surface-hover disabled:opacity-50"
                  >
                    {t('contacts.remove')}
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {directMessage.error !== null && (
        <p role="alert" className="px-1 text-sm text-danger">
          {t('contacts.openFailed', { reason: text(directMessage.error) })}
        </p>
      )}

      {(addContact.isError || removeContact.isError) && (
        <p role="alert" className="px-1 text-sm text-danger">
          {t('contacts.actionFailed')}
        </p>
      )}
    </div>
  );
}
