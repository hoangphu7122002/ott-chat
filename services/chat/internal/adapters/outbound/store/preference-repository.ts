import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { ConversationPreferenceRepository } from '@chat/application/ports.js';
import { conversationMembers as members, conversations } from './schema.js';

/**
 * The caller's own pin and mute — columns on their membership row, written
 * nowhere else and by nothing else, so they cannot race with read state or
 * with a membership change beyond a last-writer-wins on two different columns.
 *
 * A date **sets only where none is set** (`coalesce(column, date)`): the same
 * request twice keeps the first timestamp, which is what makes a retry or a
 * second device harmless. `null` clears. `undefined` leaves the column out of
 * the statement entirely.
 *
 * Scoped to the primary key and to a live membership, so a member who has left
 * cannot pin a conversation they are no longer in.
 */
export const createConversationPreferenceRepository = (db: Database): ConversationPreferenceRepository => ({
  async set(conversationId, userId, change): Promise<Result<void, AppError>> {
    const assignments: { pinnedAt?: ReturnType<typeof sql> | null; mutedAt?: ReturnType<typeof sql> | null } =
      {};
    if (change.pinnedAt !== undefined) {
      assignments.pinnedAt =
        change.pinnedAt === null
          ? null
          : sql`coalesce(${members.pinnedAt}, ${change.pinnedAt.toISOString()}::timestamptz)`;
    }
    if (change.mutedAt !== undefined) {
      assignments.mutedAt =
        change.mutedAt === null
          ? null
          : sql`coalesce(${members.mutedAt}, ${change.mutedAt.toISOString()}::timestamptz)`;
    }
    if (Object.keys(assignments).length === 0) return ok(undefined);

    try {
      await db
        .update(members)
        .set(assignments)
        .where(
          and(
            eq(members.conversationId, conversationId),
            eq(members.userId, userId),
            isNull(members.deletedAt),
          ),
        );
      return ok(undefined);
    } catch (error) {
      return err(toAppError('setPreferences', error));
    }
  },

  async countPinned(userId: string, exceptConversationId: string): Promise<Result<number, AppError>> {
    try {
      const [row] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(members)
        .innerJoin(conversations, eq(conversations.id, members.conversationId))
        .where(
          and(
            eq(members.userId, userId),
            isNull(members.deletedAt),
            isNull(conversations.deletedAt),
            sql`${members.pinnedAt} is not null`,
            ne(members.conversationId, exceptConversationId),
          ),
        );
      return ok(Number(row?.count ?? 0));
    } catch (error) {
      return err(toAppError('countPinned', error));
    }
  },
});
