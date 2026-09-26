import { and, eq, isNull } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { Member, MembershipRepository } from '@realtime/application/ports.js';
import { chatConversationMembers } from './external-tables.js';

/**
 * A cross-schema read of `chat.conversation_members` (D-06) — `MessageSentEvent`
 * carries no recipient list, so this is how fan-out finds who to tell: every
 * active (`deleted_at is null`) member, **sender included** (FR-9.1 — see
 * `application/ports.ts`'s docstring for why this differs from
 * `notification`'s equivalent read of the same table).
 */
export const createMembershipRepository = (db: Database): MembershipRepository => ({
  async listMembers(conversationId: string): Promise<Result<Member[], AppError>> {
    try {
      const rows = await db
        .select({ userId: chatConversationMembers.userId })
        .from(chatConversationMembers)
        .where(
          and(
            eq(chatConversationMembers.conversationId, conversationId),
            isNull(chatConversationMembers.deletedAt),
          ),
        );
      return ok(rows.map((row) => ({ userId: row.userId })));
    } catch (error) {
      return err(toAppError('listMembers', error));
    }
  },
});
