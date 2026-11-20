import { ok, type AppError, type RateLimiter, type Result } from '@ott/kernel';
import type { FriendsOnlineSource } from './friends-online-source.js';
import { ChatRate, takeRate } from './rate-rules.js';

export interface ReadFriendsOnlineInput {
  /** The authenticated caller. The only person whose friends are ever read: there is no "whose" parameter. */
  readonly callerId: string;
}

/**
 * FR-3.10, D-181 — `GET /presence/friends`: which of the caller's own friends are online.
 *
 * The answer is `eligible friends ∩ online users`, both from `FriendsOnlineSource` (one cached
 * friend list for this caller, one cached read of everyone connected). It is **never wider than
 * the caller's friend list**, because the list is the starting point and the connections can
 * only remove from it; a block, a hidden last seen on either side, or a missing friendship has
 * already taken the person out before the intersection happens, and what is left out reads as
 * offline, so the three cannot be told apart (D-159, D-173).
 *
 * Order is the friend list's, so the answer is stable between two calls.
 */
export const readFriendsOnline = async (
  ports: { source: FriendsOnlineSource; limiter?: RateLimiter | undefined },
  input: ReadFriendsOnlineInput,
): Promise<Result<readonly string[], AppError>> => {
  const limited = await takeRate(ports.limiter, ChatRate.presenceFriends, input.callerId);
  if (!limited.ok) return limited;

  const friends = await ports.source.friendsOf(input.callerId);
  if (!friends.ok) return friends;
  if (friends.value.length === 0) return ok([]);

  const online = await ports.source.onlineUsers();
  if (!online.ok) return online;

  return ok(friends.value.filter((friendId) => online.value.has(friendId)));
};
