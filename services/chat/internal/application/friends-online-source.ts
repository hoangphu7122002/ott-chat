import { createTtlCache, type AppError, type Clock, type Result } from '@ott/kernel';
import { PRESENCE_ONLINE_WINDOW_MS } from '@chat/contract/api/presence.js';
import type { ConnectionRepository, FriendPresenceReader } from './ports.js';

/**
 * D-182 — how stale each half of the friends-online answer may be.
 *
 * The friend list (accepted, not blocked, both sharing) changes when someone befriends, blocks
 * or flips a privacy switch: rare, and itself eventually consistent here (D-129, D-173), so a
 * minute is within noise. **Cost of the choice:** after a block or a privacy change the pull can
 * keep showing the old answer for up to this long, per container; the push audience is built
 * fresh from the database and is not affected.
 *
 * Who is connected is one read of the whole connections table (`listOnlineUserIds`) shared by
 * every caller on the container, so it is cached for a short time to make the bill depend on
 * the number of containers, not on the number of people refreshing. 15 s is well under the
 * 60 s the client polls at and under the 2-minute window "online" already allows.
 */
export const FRIENDS_CACHE_TTL_MS = 60_000;
export const ONLINE_CACHE_TTL_MS = 15_000;

/** One entry per person who asked on this container in the last minute; bounded. */
const FRIENDS_CACHE_MAX_ENTRIES = 5000;

/**
 * What `readFriendsOnline` reads, behind the two caches. Built **once per container** (the
 * lambda entrypoint keeps it at module scope, AGENTS rule 8) — a source built per request has
 * caches that are always empty.
 */
export interface FriendsOnlineSource {
  /** The person's eligible friends (`FriendPresenceReader`), up to a minute old. */
  friendsOf(userId: string): Promise<Result<readonly string[], AppError>>;
  /** Everyone with a live connection, up to 15 s old, one read shared by all callers. */
  onlineUsers(): Promise<Result<ReadonlySet<string>, AppError>>;
}

export const createFriendsOnlineSource = (ports: {
  friends: FriendPresenceReader;
  connections: Pick<ConnectionRepository, 'listOnlineUserIds'>;
  clock: Clock;
  friendsTtlMs?: number;
  onlineTtlMs?: number;
}): FriendsOnlineSource => {
  const friendsCache = createTtlCache<string, readonly string[]>({
    clock: ports.clock,
    ttlMs: ports.friendsTtlMs ?? FRIENDS_CACHE_TTL_MS,
    maxEntries: FRIENDS_CACHE_MAX_ENTRIES,
  });
  const onlineCache = createTtlCache<'all', ReadonlySet<string>>({
    clock: ports.clock,
    ttlMs: ports.onlineTtlMs ?? ONLINE_CACHE_TTL_MS,
    maxEntries: 1,
  });

  return {
    friendsOf: (userId) => friendsCache.get(userId, () => ports.friends.eligibleFriendsOf(userId)),
    onlineUsers: () =>
      onlineCache.get('all', async () => {
        const since = new Date(ports.clock.now().getTime() - PRESENCE_ONLINE_WINDOW_MS);
        const online = await ports.connections.listOnlineUserIds(since);
        return online.ok ? { ok: true, value: new Set(online.value) } : online;
      }),
  };
};
