import { and, eq, isNull, or } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError } from '@ott/platform/postgres';
import type { Executor } from './executor.js';
import type { FriendshipChecker } from '@chat/application/ports.js';
import { friendships } from './schema.js';

/**
 * D-157, over chat's copy of `identity.friend_requests` (`chat.friendships`,
 * D-129): one query, both directions, live `accepted` rows only. Same shape as
 * `createBlockChecker`.
 */
export const createFriendshipChecker = (db: Executor): FriendshipChecker => ({
  async friendsBetween(a: string, b: string): Promise<Result<boolean, AppError>> {
    try {
      const rows = await db
        .select({ requestId: friendships.requestId })
        .from(friendships)
        .where(
          and(
            or(
              and(eq(friendships.fromUserId, a), eq(friendships.toUserId, b)),
              and(eq(friendships.fromUserId, b), eq(friendships.toUserId, a)),
            ),
            eq(friendships.status, 'accepted'),
            isNull(friendships.deletedAt),
          ),
        )
        .limit(1);
      return ok(rows.length > 0);
    } catch (error) {
      return err(toAppError('friendsBetween', error));
    }
  },
});
