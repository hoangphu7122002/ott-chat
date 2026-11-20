import { mayShowPresence } from './receipt-privacy.js';

/**
 * FR-3.10, D-181 — who may see whose online state, among friends. Pure rules; the adapter
 * only reads the facts.
 *
 * One answer serves both directions, because every rule here is symmetric: a friend is
 * visible to the person (and the person to the friend) when they are accepted friends, no
 * block exists between them in either direction, and **both** share last seen / online
 * (D-173's reciprocity). So "who may I see" for the pull and "who may be told about me" for
 * the push are the same list.
 */

/**
 * The most friends one answer carries. A friend list of this size is far past what a
 * person has here; the cap keeps a `PresenceChanged` event (which carries the list) well
 * inside the bus's 256 KB message limit (2 000 uuids is about 80 KB) and the pull's cache
 * entry small. Beyond it the oldest-listed friends simply show offline.
 */
export const MAX_PRESENCE_FRIENDS = 2000;

export interface FriendPresenceFacts {
  readonly userId: string;
  /** The ids of the person's accepted friends, from either side of the request. May repeat. */
  readonly friendIds: readonly string[];
  /** Among the person and their friends: those with a live block with the person, either direction. */
  readonly blockedIds: ReadonlySet<string>;
  /** Among the person and their friends: those who hide last seen / online. */
  readonly hidingIds: ReadonlySet<string>;
}

/**
 * The friends whose online state the person may see, and who may see theirs. Empty when the
 * person hides their own (they read as offline to everyone, and see nobody — reciprocal).
 */
export const eligiblePresenceFriends = (facts: FriendPresenceFacts): string[] => {
  const selfShares = !facts.hidingIds.has(facts.userId);
  const seen = new Set<string>();
  const eligible: string[] = [];
  for (const friendId of facts.friendIds) {
    if (friendId === facts.userId || seen.has(friendId)) continue;
    seen.add(friendId);
    if (facts.blockedIds.has(friendId)) continue;
    if (!mayShowPresence(selfShares, !facts.hidingIds.has(friendId))) continue;
    eligible.push(friendId);
    if (eligible.length >= MAX_PRESENCE_FRIENDS) break;
  }
  return eligible;
};
