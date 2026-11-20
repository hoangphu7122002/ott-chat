import { and, eq, inArray, isNull, or } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError } from '@ott/platform/postgres';
import type { Executor } from './executor.js';
import type { FriendPresenceReader } from '@chat/application/ports.js';
import { eligiblePresenceFriends } from '@chat/domain/friend-presence.js';
import { blocks, friendships, users } from './schema.js';

/**
 * Rows read from `chat.friendships` for one person. A safety net, not a feature: it keeps a
 * pathological account from turning one request into an unbounded read. The domain caps what is
 * returned (`MAX_PRESENCE_FRIENDS`) well below this.
 */
const FRIEND_ROWS_LIMIT = 5000;

/**
 * FR-3.10, D-181 — three small reads over chat's own copies (D-129), then the pure rule in
 * `domain/friend-presence.ts`:
 *
 * 1. accepted, live friendships on either side of the request — the two partial indexes
 *    `friendships_from_idx` / `friendships_to_idx` (migration `20261119100000`);
 * 2. live blocks between the person and those friends, either direction — both branches are
 *    lookups on `chat.blocks`' primary key (blocker, blocked): one fixes the blocker, the other
 *    fixes the blocked id and lists the blockers, so no new index and no migration;
 * 3. who among the person and the friends turned last seen / online off — `users_pkey`.
 *
 * Nothing here is cached: the 60-second cache is a decorator in the application layer, and the
 * push path (the event enricher) calls this directly so a block is honoured at the moment a
 * change is announced. A person with no friends costs one query.
 */
export const createFriendPresenceReader = (db: Executor): FriendPresenceReader => ({
  async eligibleFriendsOf(userId: string): Promise<Result<string[], AppError>> {
    try {
      const rows = await db
        .select({ fromUserId: friendships.fromUserId, toUserId: friendships.toUserId })
        .from(friendships)
        .where(
          and(
            or(eq(friendships.fromUserId, userId), eq(friendships.toUserId, userId)),
            eq(friendships.status, 'accepted'),
            isNull(friendships.deletedAt),
          ),
        )
        .limit(FRIEND_ROWS_LIMIT);
      const friendIds = rows.map((row) => (row.fromUserId === userId ? row.toUserId : row.fromUserId));
      if (friendIds.length === 0) return ok([]);

      const blockRows = await db
        .select({ blockerId: blocks.blockerId, blockedId: blocks.blockedId })
        .from(blocks)
        .where(
          and(
            isNull(blocks.deletedAt),
            or(
              and(eq(blocks.blockerId, userId), inArray(blocks.blockedId, friendIds)),
              and(eq(blocks.blockedId, userId), inArray(blocks.blockerId, friendIds)),
            ),
          ),
        );
      const blockedIds = new Set(
        blockRows.map((row) => (row.blockerId === userId ? row.blockedId : row.blockerId)),
      );

      const hidingRows = await db
        .select({ id: users.id })
        .from(users)
        .where(and(inArray(users.id, [userId, ...friendIds]), eq(users.showLastSeen, false)));
      const hidingIds = new Set(hidingRows.map((row) => row.id));

      return ok(eligiblePresenceFriends({ userId, friendIds, blockedIds, hidingIds }));
    } catch (error) {
      return err(toAppError('eligibleFriendsOf', error));
    }
  },
});
