import { and, eq, lt, sql } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { ReadStateRepository } from '@chat/application/ports.js';
import { conversationMembers as members } from './schema.js';

/**
 * FR-3.7, FR-9.2 — delivery and read position.
 *
 * **The monotonic compare runs inside SQL (`greatest()` for delivered, a
 * `last_read_seq < seq` guard for read), never read-compare-write in TypeScript.**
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
        .set({ lastReadSeq: seq })
        .where(
          and(
            eq(members.conversationId, conversationId),
            eq(members.userId, userId),
            lt(members.lastReadSeq, seq),
          ),
        )
        .returning({ userId: members.userId });
      return ok({ advanced: moved.length > 0 });
    } catch (error) {
      return err(toAppError('markRead', error));
    }
  },

  async markDelivered(conversationId: string, userId: string, seq: number): Promise<Result<void, AppError>> {
    try {
      await db
        .update(members)
        .set({ lastDeliveredSeq: sql`greatest(${members.lastDeliveredSeq}, ${seq})` })
        .where(and(eq(members.conversationId, conversationId), eq(members.userId, userId)));
      return ok(undefined);
    } catch (error) {
      return err(toAppError('markDelivered', error));
    }
  },
});
