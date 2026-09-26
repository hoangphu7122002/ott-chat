import { and, eq, inArray, sql } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { ReactionRepository } from '@chat/application/ports.js';
import { reactions } from './schema.js';

/**
 * Takes `db` as a constructor argument — never a module singleton, same as
 * every other repository in this folder (`message-repository.ts`).
 */
export const createReactionRepository = (db: Database): ReactionRepository => ({
  /**
   * **One upsert.** `(message_id, user_id)` is the table's primary key
   * (`schema.ts`), so `onConflictDoUpdate` is the mechanism that makes a
   * second tap replace the first (D-105) — never a `select` to check for an
   * existing row followed by an `insert` or `update`, which would both be
   * redundant against a key that already enforces this, and racy between the
   * two statements.
   */
  async set(messageId: string, userId: string, code: string, now: Date): Promise<Result<void, AppError>> {
    try {
      await db
        .insert(reactions)
        .values({
          messageId,
          userId,
          reaction: code,
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
        })
        .onConflictDoUpdate({
          target: [reactions.messageId, reactions.userId],
          set: { reaction: code, updatedAt: now.toISOString() },
        });
      return ok(undefined);
    } catch (error) {
      return err(toAppError('set', error));
    }
  },

  /** Idempotent: deleting a row that is not there affects zero rows, never an error. */
  async remove(messageId: string, userId: string): Promise<Result<void, AppError>> {
    try {
      await db.delete(reactions).where(and(eq(reactions.messageId, messageId), eq(reactions.userId, userId)));
      return ok(undefined);
    } catch (error) {
      return err(toAppError('remove', error));
    }
  },

  /**
   * One `GROUP BY (message_id, reaction)` for every message asked about —
   * never one query per message. `mine` is `bool_or(user_id = callerId)`:
   * cheaper than fetching every reactor's id back to the application layer
   * just to check membership of a set of size one.
   */
  async summarise(
    messageIds: readonly string[],
    callerId: string,
  ): Promise<Result<Map<string, { code: string; count: number; mine: boolean }[]>, AppError>> {
    if (messageIds.length === 0) return ok(new Map());

    try {
      const rows = await db
        .select({
          messageId: reactions.messageId,
          code: reactions.reaction,
          count: sql<number>`count(*)::int`,
          mine: sql<boolean>`bool_or(${reactions.userId} = ${callerId})`,
        })
        .from(reactions)
        .where(inArray(reactions.messageId, [...messageIds]))
        .groupBy(reactions.messageId, reactions.reaction);

      const result = new Map<string, { code: string; count: number; mine: boolean }[]>();
      for (const row of rows) {
        const forMessage = result.get(row.messageId) ?? [];
        forMessage.push({ code: row.code, count: row.count, mine: row.mine });
        result.set(row.messageId, forMessage);
      }
      return ok(result);
    } catch (error) {
      return err(toAppError('summarise', error));
    }
  },
});
