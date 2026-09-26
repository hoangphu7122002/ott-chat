import { and, eq, isNull } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { MessageDto } from '@chat/contract/api/message.js';
import type { MessageRepository } from '@realtime/application/ports.js';
import { chatMessages } from './external-tables.js';

/**
 * A cross-schema read of `chat.messages` (D-06) — the authoritative row,
 * because `MessageSentEvent` carries only a truncated `preview` (see
 * `application/ports.ts`'s `MessageRepository` docstring). A retracted or
 * deleted row (`deleted_at is not null`) reads back as `null`, the same as
 * one that never existed — nothing left to announce (chat's own
 * `domain/message.ts`'s `isDeleted`, mirrored here for the one column this
 * service reads it from).
 */
export const createMessageRepository = (db: Database): MessageRepository => ({
  async findById(messageId: string): Promise<Result<MessageDto | null, AppError>> {
    try {
      const rows = await db
        .select()
        .from(chatMessages)
        .where(and(eq(chatMessages.id, messageId), isNull(chatMessages.deletedAt)))
        .limit(1);

      const row = rows[0];
      if (row === undefined) return ok(null);

      return ok({
        id: row.id,
        conversationId: row.conversationId,
        senderId: row.senderId,
        // Cast, not re-validated: chat's own `send-message.ts` is the only
        // writer, and it only ever writes one of the four kinds its own
        // `domain/message-kind.ts` parses — same trust boundary
        // `notification`'s reads of this event union already rely on.
        kind: row.kind as MessageDto['kind'],
        body: row.body ?? '',
        clientMsgId: row.clientMsgId,
        seq: row.seq ?? 0,
        createdAt: row.createdAt,
      });
    } catch (error) {
      return err(toAppError('findById', error));
    }
  },
});
