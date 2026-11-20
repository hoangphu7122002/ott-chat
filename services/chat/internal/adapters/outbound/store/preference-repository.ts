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
    type Assignment = ReturnType<typeof sql> | null;
    const assignments: {
      pinnedAt?: Assignment;
      mutedAt?: Assignment;
      archivedAt?: Assignment;
      archivedAtSeq?: Assignment;
      markedUnreadAt?: Assignment;
    } = {};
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
    if (change.archivedAt !== undefined) {
      if (change.archivedAt === null) {
        assignments.archivedAt = null;
        assignments.archivedAtSeq = null;
      } else {
        // Idempotent like a pin: archiving what is still archived keeps its first
        // head. An archive a newer message already undid is a fresh one, so the
        // head is re-read in this same statement (never a head read earlier).
        const head = sql`coalesce((select c.last_message_seq from chat.conversations c where c.id = ${conversationId}), 0)`;
        const stillArchived = sql`${members.archivedAt} is not null and ${members.archivedAtSeq} >= ${head}`;
        assignments.archivedAt = sql`case when ${stillArchived} then ${members.archivedAt} else ${change.archivedAt.toISOString()}::timestamptz end`;
        assignments.archivedAtSeq = sql`case when ${stillArchived} then ${members.archivedAtSeq} else ${head} end`;
      }
    }
    if (change.markedUnreadAt !== undefined) {
      assignments.markedUnreadAt =
        change.markedUnreadAt === null
          ? null
          : sql`coalesce(${members.markedUnreadAt}, ${change.markedUnreadAt.toISOString()}::timestamptz)`;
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

  async hide(conversationId, userId, now): Promise<Result<void, AppError>> {
    try {
      // The head and the update are one statement: the history is cleared to the
      // head at the moment the row changes, not to one read a moment before.
      const head = sql`coalesce((select c.last_message_seq from chat.conversations c where c.id = ${conversationId}), 0)`;
      await db
        .update(members)
        .set({
          hiddenAt: now.toISOString(),
          clearedBeforeSeq: head,
          lastReadSeq: sql`greatest(${members.lastReadSeq}, ${head})`,
          pinnedAt: null,
          // FR-2.11 — a deleted thread is neither archived nor flagged.
          archivedAt: null,
          archivedAtSeq: null,
          markedUnreadAt: null,
        })
        // D-163: also a former member's row — they may tidy a read-only thread
        // away. The deleted-at filter is off on purpose; the use case decides who may.
        .where(and(eq(members.conversationId, conversationId), eq(members.userId, userId)));
      return ok(undefined);
    } catch (error) {
      return err(toAppError('hideConversation', error));
    }
  },

  async unhide(conversationId, userId): Promise<Result<void, AppError>> {
    try {
      await db
        .update(members)
        .set({ hiddenAt: null })
        .where(
          and(
            eq(members.conversationId, conversationId),
            eq(members.userId, userId),
            isNull(members.deletedAt),
          ),
        );
      return ok(undefined);
    } catch (error) {
      return err(toAppError('unhideConversation', error));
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
