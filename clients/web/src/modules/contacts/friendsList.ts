import { foldName, groupByInitial } from '@web/modules/contacts/groupByInitial';
import type { ContactGroup, SortDirection } from '@web/modules/contacts/groupByInitial';

/**
 * What the friends list shows for a search box and a sort (FR-1.14): the people
 * whose name contains the typed words, accents and case ignored, filed under
 * their initial in A–Z or Z–A order. Pure, like `groupByInitial` beside it, so
 * "typing `duc` finds Đức" is a unit test rather than something to type by hand.
 *
 * A friend with no name (their account is gone) matches no search: there is
 * nothing to match against. They are listed only while the box is empty.
 */
export function arrangeFriends<T>(
  friends: readonly T[],
  nameOf: (friend: T) => string | null,
  { query, sort }: { readonly query: string; readonly sort: SortDirection },
  locale: string,
): readonly ContactGroup<T>[] {
  const needle = foldName(query);
  const shown =
    needle.length === 0
      ? friends
      : friends.filter((friend) => {
          const name = nameOf(friend);
          return name !== null && foldName(name).includes(needle);
        });
  return groupByInitial(shown, nameOf, locale, sort);
}

/** How many people the groups hold — the empty states count what is on screen. */
export function countFriends<T>(groups: readonly ContactGroup<T>[]): number {
  return groups.reduce((total, group) => total + group.items.length, 0);
}
