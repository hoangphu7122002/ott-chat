import { and, desc, eq, gt, isNull, lt } from 'drizzle-orm';
import { err, notFound, ok, uuidv7, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { Message } from '@chat/domain/message.js';
import type { MessageKind } from '@chat/domain/message-kind.js';
import type { MessageRepository } from '@chat/application/ports.js';
import { messages } from './schema.js';
import { toMessage } from './rows.js';

/** Takes `db` as a constructor argument — never a module singleton. */
export const createMessageRepository = (db: Database): MessageRepository => {
  // A local binding rather than `this.findById`: `retract` needs it, and these
  // are object-literal methods, so `this` is whatever the caller invoked them
  // on. Ports get destructured (`const { retract } = repo`) and handed around
  // as bare functions all over this codebase, and the day one of them is,
  // `this` would be `undefined` at runtime with nothing at compile time saying
  // so.
  const findById = async (messageId: string): Promise<Result<Message, AppError>> => {
    try {
      const rows = await db.select().from(messages).where(eq(messages.id, messageId)).limit(1);
      const row = rows[0];
      // `deleted_at` is not filtered here. The use case checks it and answers
      // NotFound itself, so that "gone" and "you may not touch it" stay one
      // decision made in one place rather than two that can disagree.
      if (row === undefined) return err(notFound('message'));
      return ok(toMessage(row));
    } catch (error) {
      return err(toAppError('findById', error));
    }
  };

  return {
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

    findById,

    /**
     * FR-5.6 / FR-7.2 — a soft retraction: `retracted_at` is set, the row stays,
     * the `seq` is untouched.
     *
     * `isNull(messages.retractedAt)` in the WHERE is what makes a second
     * retraction leave the first one's reason alone. The use case already
     * returns early for an already-retracted message, so this guard should never
     * fire — it is here because the use case's check and this write are not one
     * transaction, and two moderation deliveries of the same event can interleave
     * between them. Postgres decides, not the ordering of two reads.
     *
     * A no-op update returns no row, which is why the miss re-reads rather than
     * erroring: "someone else retracted it a millisecond ago" is success.
     */
    async retract(
      messageId: string,
      retractedBy: string | null,
      reason: string | null,
      now: Date,
    ): Promise<Result<Message, AppError>> {
      try {
        const rows = await db
          .update(messages)
          .set({
            retractedAt: now.toISOString(),
            retractedBy,
            retractedReason: reason,
          })
          .where(and(eq(messages.id, messageId), isNull(messages.retractedAt)))
          .returning();

        const row = rows[0];
        if (row !== undefined) return ok(toMessage(row));
        return findById(messageId);
      } catch (error) {
        return err(toAppError('retract', error));
      }
    },
  };
};
