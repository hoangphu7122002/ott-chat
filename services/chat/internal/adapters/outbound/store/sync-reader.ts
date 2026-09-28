import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { SyncEntry, SyncReader } from '@chat/application/ports.js';
import { profiles } from './external-tables.js';
import { conversationMembers as members, messages } from './schema.js';
import { toMessage } from './rows.js';
import { messageSystemPeopleSql } from './system-people.js';

/**
 * FR-9.3. One query: the caller's live memberships joined to the messages
 * that are new or changed after `since` and above that membership's
 * `joinedAtSeq`. The join *is* the authorisation — a removed member
 * (`deleted_at` set) matches nothing — so there is no second read to race.
 *
 * The cursor is `greatest(seq, changed_seq)`: `changed_seq` comes from the
 * same sequence as `seq` and is bumped by triggers on a retraction or a
 * reaction (migration 20260928130000), so one number covers both.
 *
 * The sender's name rides along on the same `left join identity.profiles` that
 * `message-repository.ts` uses (T13, AGENTS rule 6 / D-06) — still one
 * statement. Without it a message that arrived through `/sync` would be the one
 * message in the thread with no name on it, which is precisely the disagreement
 * between delivery paths T13 exists to prevent. `left`, never `inner`: an id
 * with no profile row must read back as a message with no name, never as no
 * message.
 */
export const createSyncReader = (db: Database): SyncReader => ({
  async messagesSince(userId: string, since: number, limit: number): Promise<Result<SyncEntry[], AppError>> {
    const syncSeq = sql<number>`greatest(${messages.seq}, coalesce(${messages.changedSeq}, 0))`.mapWith(
      Number,
    );
    try {
      const rows = await db
        .select({
          message: messages,
          syncSeq,
          senderDisplayName: profiles.displayName,
          systemPeople: messageSystemPeopleSql,
        })
        .from(messages)
        .innerJoin(
          members,
          and(
            eq(members.conversationId, messages.conversationId),
            eq(members.userId, userId),
            isNull(members.deletedAt),
          ),
        )
        .leftJoin(profiles, eq(profiles.id, messages.senderId))
        .where(and(isNull(messages.deletedAt), gt(syncSeq, since), gt(messages.seq, members.joinedAtSeq)))
        .orderBy(syncSeq)
        .limit(limit);
      return ok(
        rows.map((row) => ({
          message: toMessage(row.message, row.senderDisplayName, row.systemPeople),
          syncSeq: row.syncSeq,
        })),
      );
    } catch (error) {
      return err(toAppError('messagesSince', error));
    }
  },
});
