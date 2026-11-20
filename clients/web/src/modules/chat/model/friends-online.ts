import type { FriendsOnlineDto } from '@chat/contract/api/presence';
import type { PresenceFrame } from '@chat/contract/api/socket';

/**
 * Client-side rules for the friends-online list (FR-3.10, D-181). Pure: the hook only wires
 * them to the query cache and the socket.
 */

/**
 * Applies one `PresenceFrame` to the cached list.
 *
 * - **A state, not a delta:** `online: true` puts the person in, `false` takes them out, and
 *   applying the same frame twice (a redelivery, or two mounted listeners) changes nothing.
 * - **Nothing cached yet → nothing to patch.** Returns `undefined`, so the caller leaves the
 *   cache empty and the first pull — which includes this person — is the answer. Inventing a
 *   list from one frame would show everyone else offline until the pull landed.
 * - **Untouched when unchanged** (same reference), so a repeated frame causes no re-render.
 */
export function applyPresenceFrame(
  current: FriendsOnlineDto | undefined,
  frame: Pick<PresenceFrame, 'userId' | 'online'>,
): FriendsOnlineDto | undefined {
  if (current === undefined) return undefined;
  const present = current.online.includes(frame.userId);
  if (frame.online === present) return current;
  return {
    online: frame.online
      ? [...current.online, frame.userId]
      : current.online.filter((id) => id !== frame.userId),
  };
}

/** The ids as a set for `has()` lookups; an unread list is an empty set, i.e. nobody drawn as online. */
export function onlineIdSet(data: FriendsOnlineDto | undefined): ReadonlySet<string> {
  return new Set(data?.online ?? []);
}
