import { useState } from 'react';
import {
  useAddContactMutation,
  useContactsQuery,
  useRemoveContactMutation,
  useUserSearchQuery,
} from '@web/modules/contacts/hooks/useContacts';
import { useOpenDirectConversation } from '@web/modules/chat';

/**
 * Thin view (ADR-007 §1): request, render, done. Contacts has no client-side rule
 * to get wrong, so there is no `model/` here — the list is `GET /contacts`, adding
 * is `GET /users?q=` to find someone then `POST /contacts`, removing is `DELETE`.
 */
export function ContactsPage() {
  const [query, setQuery] = useState('');
  const contacts = useContactsQuery();
  const search = useUserSearchQuery(query);
  const addContact = useAddContactMutation();
  const removeContact = useRemoveContactMutation();
  // UC-01: a 1:1 conversation starts from a person — a contact or a search result.
  const directMessage = useOpenDirectConversation();

  return (
    <section className="max-w-md space-y-6 rounded-xl bg-white p-6 shadow-sm">
      <div>
        <h2 className="text-lg font-semibold text-slate-900">Contacts</h2>

        {contacts.isPending && <p className="text-sm text-slate-500">Loading contacts…</p>}
        {contacts.isError && (
          <p role="alert" className="text-sm text-red-600">
            Could not load your contacts.
          </p>
        )}

        {contacts.isSuccess && (
          <ul className="mt-2 divide-y divide-slate-100">
            {contacts.data.length === 0 && <li className="py-2 text-sm text-slate-500">No contacts yet.</li>}
            {contacts.data.map((contact) => (
              <li key={contact.contactId} className="flex items-center justify-between py-2 text-sm">
                <span className="text-slate-700">{contact.displayName ?? 'Deleted account'}</span>
                <span className="flex gap-3">
                  <button
                    type="button"
                    onClick={() => directMessage.open(contact.contactId)}
                    disabled={directMessage.pendingUserId !== null}
                    aria-label={`message ${contact.displayName ?? 'contact'}`}
                    className="text-xs text-slate-900 hover:underline disabled:opacity-50"
                  >
                    Message
                  </button>
                  <button
                    type="button"
                    onClick={() => removeContact.mutate(contact.contactId)}
                    disabled={removeContact.isPending}
                    className="text-xs text-red-600 hover:underline disabled:opacity-50"
                  >
                    Remove
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div>
        <label className="block text-sm font-medium text-slate-700">
          Find people
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search by name or email"
            className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
          />
        </label>

        {search.isError && (
          <p role="alert" className="mt-2 text-sm text-red-600">
            Search failed.
          </p>
        )}

        {search.isSuccess && (
          <ul className="mt-2 divide-y divide-slate-100">
            {search.data.length === 0 && <li className="py-2 text-sm text-slate-500">No matches.</li>}
            {search.data.map((user) => (
              <li key={user.id} className="flex items-center justify-between py-2 text-sm">
                <span className="text-slate-700">
                  {user.displayName}
                  {user.email ? ` (${user.email})` : ''}
                </span>
                <span className="flex gap-3">
                  <button
                    type="button"
                    onClick={() => directMessage.open(user.id)}
                    disabled={directMessage.pendingUserId !== null}
                    aria-label={`message ${user.displayName}`}
                    className="text-xs text-slate-900 hover:underline disabled:opacity-50"
                  >
                    Message
                  </button>
                  <button
                    type="button"
                    onClick={() => addContact.mutate(user.id)}
                    disabled={addContact.isPending}
                    className="text-xs text-slate-900 hover:underline disabled:opacity-50"
                  >
                    Add
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {directMessage.error !== null && (
        <p role="alert" className="text-sm text-red-600">
          Could not open the conversation: {directMessage.error}
        </p>
      )}

      {(addContact.isError || removeContact.isError) && (
        <p role="alert" className="text-sm text-red-600">
          That did not work — try again.
        </p>
      )}
    </section>
  );
}
