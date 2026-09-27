import { and, asc, eq, gt, isNull } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { Message } from '@chat/domain/message.js';
import type { SyncReader } from '@chat/application/ports.js';
import { conversationMembers as members, messages } from './schema.js';
import { toMessage } from './rows.js';

/**
 * FR-9.3. One query: the caller's live memberships joined to the messages
 * above both `since` and that membership's `joinedAtSeq`. The join *is* the
 * authorisation — a removed member (`deleted_at` set) matches nothing — so
 * there is no second read to race.
 */
export const createSyncReader = (db: Database): SyncReader => ({
  async messagesSince(userId: string, since: number, limit: number): Promise<Result<Message[], AppError>> {
    try {
      const rows = await db
        .select({ message: messages })
        .from(messages)
        .innerJoin(
          members,
          and(
            eq(members.conversationId, messages.conversationId),
            eq(members.userId, userId),
            isNull(members.deletedAt),
          ),
        )
        .where(
          and(isNull(messages.deletedAt), gt(messages.seq, since), gt(messages.seq, members.joinedAtSeq)),
        )
        .orderBy(asc(messages.seq))
        .limit(limit);
      return ok(rows.map((row) => toMessage(row.message)));
    } catch (error) {
      return err(toAppError('messagesSince', error));
    }
  },
});
