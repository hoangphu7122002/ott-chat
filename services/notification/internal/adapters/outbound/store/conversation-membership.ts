import { and, eq, isNull, ne } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { ConversationMembership } from '@notification/application/ports.js';
import { chatConversationMembers } from './external-tables.js';

/**
 * A cross-schema read of `chat.conversation_members` (D-06) — `MessageSentEvent`
 * carries no recipient list, so this is how FR-8.1's fan-out finds who to
 * notify: every active (`deleted_at is null`) member except the sender.
 */
export const createConversationMembership = (db: Database): ConversationMembership => ({
  async listActiveRecipients(
    conversationId: string,
    excludingUserId: string,
  ): Promise<Result<string[], AppError>> {
    try {
      const rows = await db
        .select({ userId: chatConversationMembers.userId })
        .from(chatConversationMembers)
        .where(
          and(
            eq(chatConversationMembers.conversationId, conversationId),
            isNull(chatConversationMembers.deletedAt),
            ne(chatConversationMembers.userId, excludingUserId),
          ),
        );
      return ok(rows.map((row) => row.userId));
    } catch (error) {
      return err(toAppError('listActiveRecipients', error));
    }
  },
});
