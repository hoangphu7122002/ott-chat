import { and, eq, lt, sql } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { ReadStateRepository } from '@chat/application/ports.js';
import { conversationMembers as members } from './schema.js';

/**
 * FR-3.7, FR-9.2, D-165 — delivery and read position.
 *
 * **The monotonic compare runs inside SQL (a `last_<mark>_seq < seq` guard for
 * both, `greatest()` for the delivery lift a read performs), never
 * read-compare-write in TypeScript.**
 * That is the port's own contract (`ports.ts`): a replayed or out-of-order
 * request is expected, not an error, and enforcing "never move it back"
 * with a read followed by a conditional write would reopen exactly the race
 * doing it in one statement closes. Both columns already exist
 * (`conversation_members.last_read_seq` / `last_delivered_seq`) and default
 * to `0`, so `greatest(column, seq)` is correct even for a member's very
 * first call.
 *
 * Scoped to `(conversationId, userId)` — the table's primary key — so a
 * caller's own membership row is the only one this can ever touch; another
 * member's mark in the same conversation is a different row entirely.
 */
export const createReadStateRepository = (db: Database): ReadStateRepository => ({
  async markRead(
    conversationId: string,
    userId: string,
    seq: number,
  ): Promise<Result<{ readonly advanced: boolean }, AppError>> {
    try {
      // `last_read_seq < seq` in the WHERE is the same one-statement monotonic
      // guarantee `greatest()` gave, and the rows it touches ARE the answer to
      // "did it move": no row, no advance, nothing to announce.
      const moved = await db
        .update(members)
        // D-165: read implies delivered — lifted in the same statement, so
        // `last_delivered_seq >= last_read_seq` never needs a second call.
        .set({ lastReadSeq: seq, lastDeliveredSeq: sql`greatest(${members.lastDeliveredSeq}, ${seq})` })
        .where(
          and(
            eq(members.conversationId, conversationId),
            eq(members.userId, userId),
            lt(members.lastReadSeq, seq),
          ),
        )
        .returning({ userId: members.userId });
      // FR-2.11 — opening the thread clears a manual "unread" flag even when the
      // read mark did not move (it was already at the head).
      await db
        .update(members)
        .set({ markedUnreadAt: null })
        .where(
          and(
            eq(members.conversationId, conversationId),
            eq(members.userId, userId),
            sql`${members.markedUnreadAt} is not null`,
          ),
        );
      return ok({ advanced: moved.length > 0 });
    } catch (error) {
      return err(toAppError('markRead', error));
    }
  },

  async markDelivered(
    conversationId: string,
    userId: string,
    seq: number,
  ): Promise<Result<{ readonly advanced: boolean }, AppError>> {
    try {
      // Same one-statement guard as `markRead`: the rows it touches ARE the
      // answer to "did it move" (D-165, `DeliveredAdvanced`). The read mark is
      // never touched here.
      const moved = await db
        .update(members)
        .set({ lastDeliveredSeq: seq })
        .where(
          and(
            eq(members.conversationId, conversationId),
            eq(members.userId, userId),
            lt(members.lastDeliveredSeq, seq),
          ),
        )
        .returning({ userId: members.userId });
      return ok({ advanced: moved.length > 0 });
    } catch (error) {
      return err(toAppError('markDelivered', error));
    }
  },
});
