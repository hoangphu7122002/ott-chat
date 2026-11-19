import { FriendsList } from '@web/modules/contacts/components/FriendsList';
import { PeopleYouMayKnow } from '@web/modules/contacts/components/PeopleYouMayKnow';

/**
 * `/contacts` — the friends screen (FR-1.14, FR-1.15): people you may know, then
 * your friends. Zalo's "Danh sách bạn bè".
 *
 * Thin view (ADR-007 §1): the data and the rules are in the two components'
 * hooks and in `friendsList.ts`; the menu beside it and the find-people search
 * are `ContactsLayout`'s, which stays mounted while this route changes to the
 * request inbox, the blocked list or a person.
 */
export function ContactsPage() {
  return (
    <div className="w-full space-y-6">
      <PeopleYouMayKnow />
      <FriendsList />
    </div>
  );
}
