import { and, count, eq, gt, isNull, ne, sql } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { UnreadCounter } from '@chat/application/ports.js';
import { conversationMembers as members, messages } from './schema.js';

/**
 * FR-8.1, D-41. One grouped query over data already written in the same
 * transaction as each message — `messages.seq` and the member's
 * `last_read_seq` — so the badge is right immediately, with no read model and
 * no consumer. The floor is `greatest(last_read_seq, joined_at_seq)`: history
 * from before a member joined is not theirs to have unread (FR-4.3).
 */
export const createUnreadCounter = (db: Database): UnreadCounter => ({
  async unreadCounts(userId: string): Promise<Result<ReadonlyMap<string, number>, AppError>> {
    try {
      const rows = await db
        .select({ conversationId: members.conversationId, unread: count(messages.id) })
        .from(members)
        .innerJoin(
          messages,
          and(
            eq(messages.conversationId, members.conversationId),
            gt(messages.seq, sql`greatest(${members.lastReadSeq}, ${members.joinedAtSeq})`),
            ne(messages.senderId, members.userId),
            isNull(messages.deletedAt),
            isNull(messages.retractedAt),
          ),
        )
        .where(and(eq(members.userId, userId), isNull(members.deletedAt)))
        .groupBy(members.conversationId);
      return ok(new Map(rows.map((row) => [row.conversationId, Number(row.unread)])));
    } catch (error) {
      return err(toAppError('unreadCounts', error));
    }
  },
});
