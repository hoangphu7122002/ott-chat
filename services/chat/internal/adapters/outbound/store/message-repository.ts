import { and, desc, eq, gt, isNull, lt } from 'drizzle-orm';
import { err, ok, uuidv7, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { Message } from '@chat/domain/message.js';
import type { MessageKind } from '@chat/domain/message-kind.js';
import type { MessageRepository } from '@chat/application/ports.js';
import { messages } from './schema.js';
import { toMessage } from './rows.js';

/** Takes `db` as a constructor argument — never a module singleton. */
export const createMessageRepository = (db: Database): MessageRepository => ({
  /**
   * Idempotent on `(conversationId, clientMsgId)` (FR-3.8): the unique index
   * already in the schema is the mechanism. A resend conflicts, and the
   * `onConflictDoUpdate` set is a no-op — it exists only so Postgres's
   * `RETURNING` hands back the *existing* row (with its original `seq`)
   * instead of the insert being silently dropped.
   */
  async send(
    conversationId: string,
    senderId: string,
    kind: MessageKind,
    body: string,
    clientMsgId: string,
    now: Date,
  ): Promise<Result<Message, AppError>> {
    try {
      const [row] = await db
        .insert(messages)
        .values({
          id: uuidv7(now.getTime()),
          conversationId,
          senderId,
          kind: kind.value,
          body,
          clientMsgId,
          createdAt: now.toISOString(),
        })
        .onConflictDoUpdate({
          target: [messages.conversationId, messages.clientMsgId],
          set: { deletedAt: messages.deletedAt },
        })
        .returning();
      if (row === undefined) return err(toAppError('send', new Error('insert returned no row')));
      return ok(toMessage(row));
    } catch (error) {
      return err(toAppError('send', error));
    }
  },

  /**
   * Reads backwards from `beforeSeq` (or the newest page, when `null`),
   * newest first, at most `limit` items — never OFFSET (FR-3.2, NFR-2).
   * `seq` must be strictly greater than `joinedAtSeq`: that is the seq of
   * whatever was newest when the member joined, and it was sent before
   * they joined (FR-2.3).
   */
  async historyBefore(
    conversationId: string,
    beforeSeq: number | null,
    joinedAtSeq: number,
    limit: number,
  ): Promise<Result<Message[], AppError>> {
    try {
      const rows = await db
        .select()
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, conversationId),
            isNull(messages.deletedAt),
            gt(messages.seq, joinedAtSeq),
            beforeSeq === null ? undefined : lt(messages.seq, beforeSeq),
          ),
        )
        .orderBy(desc(messages.seq))
        .limit(limit);
      return ok(rows.map(toMessage));
    } catch (error) {
      return err(toAppError('historyBefore', error));
    }
  },

  /** Release #7 — a soft-deleted row reads back as `null`, same as one that never existed. */
  async findById(messageId: string): Promise<Result<Message | null, AppError>> {
    try {
      const rows = await db
        .select()
        .from(messages)
        .where(and(eq(messages.id, messageId), isNull(messages.deletedAt)))
        .limit(1);
      const row = rows[0];
      return ok(row === undefined ? null : toMessage(row));
    } catch (error) {
      return err(toAppError('findById', error));
    }
  },
});
