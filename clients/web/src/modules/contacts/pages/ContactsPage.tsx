import { useState } from 'react';
import {
  useAddContactMutation,
  useContactsQuery,
  useRemoveContactMutation,
  useUserSearchQuery,
} from '@web/modules/contacts/hooks/useContacts';

/**
 * Thin view (ADR-007 §1): request, render, done. Contacts has no client-side rule
 * to get wrong, so there is no `model/` here — the list is `GET /contacts`, adding
 * is `GET /users?q=` to find someone then `POST /contacts`, removing is `DELETE`.
 *
 * Layout: renders into the shell's non-chat column (T1's contract) — the scroll
 * pane, the gutter and the "Contacts" heading all belong to the shell, so none of
 * them appear here. A list of people reads better narrow than at 3xl.
 */

/** Two initials at most, so "Nguyễn Hoàng Phú" reads as NP and never wraps. */
function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  const first = parts[0]?.[0] ?? '';
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '';
  return (first + last).toUpperCase();
}

const avatarClass =
  'flex h-10 w-10 shrink-0 items-center justify-center rounded-pill bg-accent-soft text-xs font-semibold text-accent';

function Avatar({ name }: { name: string }) {
  return (
    <span aria-hidden="true" className={avatarClass}>
      {initialsOf(name)}
    </span>
  );
}

/**
 * `GET /contacts` returns only an id (`ContactDto` has no `displayName`), so a
 * contact row has no name to take initials from. A generic glyph is honest;
 * initials of a UUID would not be.
 */
function AnonymousAvatar() {
  return (
    <span aria-hidden="true" className={avatarClass}>
      <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none">
        <path
          d="M20 20v-1.6a4.4 4.4 0 0 0-4.4-4.4H8.4A4.4 4.4 0 0 0 4 18.4V20M12 10.8a3.9 3.9 0 1 0 0-7.8 3.9 3.9 0 0 0 0 7.8Z"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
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

export function ContactsPage() {
  const [query, setQuery] = useState('');
  const contacts = useContactsQuery();
  const search = useUserSearchQuery(query);
  const addContact = useAddContactMutation();
  const removeContact = useRemoveContactMutation();

  return (
    <div className="mx-auto w-full max-w-xl space-y-6">
      {/* Search first: on a contacts screen the thing you came to do is find someone. */}
      <div>
        <label className="block">
          <span className={sectionTitleClass}>Find people</span>
          <span className="relative block">
            <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-text-muted">
              <SearchIcon />
            </span>
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search by name or email"
              className="h-tap w-full rounded-field border border-hairline bg-surface-hover pl-11 pr-4 text-sm text-text-primary placeholder:text-text-muted"
            />
          </span>
        </label>

        {search.isError && (
          <p role="alert" className="mt-2 text-sm text-danger">
            Search failed.
          </p>
        )}

        {search.isSuccess && (
          <ul className={`mt-3 ${cardClass} divide-y divide-hairline`}>
            {search.data.length === 0 && <li className="px-4 py-3 text-sm text-text-muted">No matches.</li>}
            {search.data.map((user) => (
              <li key={user.id} className={rowClass}>
                <Avatar name={user.displayName} />
                <span className="min-w-0 flex-1">
                  <span className="ellipsis block text-sm font-medium text-text-primary">
                    {user.displayName}
                  </span>
                  {user.email && (
                    <span className="ellipsis block text-xs text-text-secondary">{user.email}</span>
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => addContact.mutate(user.id)}
                  disabled={addContact.isPending}
                  className="tap-target shrink-0 rounded-field px-4 text-sm font-semibold text-accent transition-colors hover:bg-accent-soft disabled:opacity-50"
                >
                  Add
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div>
        <h2 className={sectionTitleClass}>Your contacts</h2>

        {contacts.isPending && <p className="px-1 text-sm text-text-secondary">Loading contacts…</p>}
        {contacts.isError && (
          <p role="alert" className="px-1 text-sm text-danger">
            Could not load your contacts.
          </p>
        )}

        {contacts.isSuccess && (
          <ul className={`${cardClass} divide-y divide-hairline`}>
            {contacts.data.length === 0 && (
              <li className="px-4 py-3 text-sm text-text-muted">No contacts yet.</li>
            )}
            {contacts.data.map((contact) => (
              <li key={contact.contactId} className={rowClass}>
                <AnonymousAvatar />
                <span className="ellipsis min-w-0 flex-1 text-sm text-text-primary">{contact.contactId}</span>
                <button
                  type="button"
                  onClick={() => removeContact.mutate(contact.contactId)}
                  disabled={removeContact.isPending}
                  className="tap-target shrink-0 rounded-field px-4 text-sm font-medium text-danger transition-colors hover:bg-surface-hover disabled:opacity-50"
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {(addContact.isError || removeContact.isError) && (
        <p role="alert" className="px-1 text-sm text-danger">
          That did not work — try again.
        </p>
      )}
    </div>
  );
}
