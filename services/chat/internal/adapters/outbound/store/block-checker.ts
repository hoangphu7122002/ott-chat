import { and, eq, isNull, or } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError } from '@ott/platform/postgres';
import type { Executor } from './executor.js';
import type { BlockChecker } from '@chat/application/ports.js';
import { blocks } from './schema.js';

/**
 * D-120, over chat's copy of `identity.blocks` (`chat.blocks`, D-129): one query, both directions, live
 * rows only. Served by identity's primary key one way and its
 * `blocks_blocked_idx` the other.
 */
export const createBlockChecker = (db: Executor): BlockChecker => ({
  async blockedBetween(a: string, b: string): Promise<Result<boolean, AppError>> {
    try {
      const rows = await db
        .select({ blockerId: blocks.blockerId })
        .from(blocks)
        .where(
          and(
            or(
              and(eq(blocks.blockerId, a), eq(blocks.blockedId, b)),
              and(eq(blocks.blockerId, b), eq(blocks.blockedId, a)),
            ),
            isNull(blocks.deletedAt),
          ),
        )
        .limit(1);
      return ok(rows.length > 0);
    } catch (error) {
      return err(toAppError('blockedBetween', error));
    }
  },
});
