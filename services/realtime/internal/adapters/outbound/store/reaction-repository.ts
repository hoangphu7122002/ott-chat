import { eq } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { ReactionRepository, ReactionRow } from '@realtime/application/ports.js';
import { chatReactions } from './external-tables.js';

/**
 * A cross-schema read of `chat.reactions` (D-06) — raw rows, never
 * pre-aggregated: `announceReaction` needs `mine` computed **per recipient**,
 * which one query for one caller cannot serve to every connection at once
 * (see `application/ports.ts`'s `ReactionRepository` docstring).
 */
export const createReactionRepository = (db: Database): ReactionRepository => ({
  async listForMessage(messageId: string): Promise<Result<ReactionRow[], AppError>> {
    try {
      const rows = await db
        .select({ userId: chatReactions.userId, code: chatReactions.reaction })
        .from(chatReactions)
        .where(eq(chatReactions.messageId, messageId));
      return ok(rows);
    } catch (error) {
      return err(toAppError('listForMessage', error));
    }
  },
});
