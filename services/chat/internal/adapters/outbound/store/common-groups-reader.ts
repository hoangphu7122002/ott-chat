import { and, eq, inArray, isNull } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { CommonGroupsReader } from '@chat/application/ports.js';
import { conversationMembers as members, conversations } from './schema.js';

/**
 * Release #11 B3: ids of groups both users are **current** members of — one
 * query over chat's own membership table (AGENTS rule 12: authorisation reads
 * chat's tables, never a copy). A member who left or was removed
 * (`deleted_at` set) is not a member; a deleted conversation is not listed.
 */
export const createCommonGroupsReader = (db: Database): CommonGroupsReader => ({
  async groupIdsInCommon(
    userId: string,
    otherUserId: string,
  ): Promise<Result<ReadonlySet<string>, AppError>> {
    try {
      const theirs = db
        .select({ conversationId: members.conversationId })
        .from(members)
        .where(and(eq(members.userId, otherUserId), isNull(members.deletedAt)));

      const rows = await db
        .select({ id: conversations.id })
        .from(conversations)
        .innerJoin(members, eq(members.conversationId, conversations.id))
        .where(
          and(
            eq(members.userId, userId),
            isNull(members.deletedAt),
            eq(conversations.kind, 'group'),
            isNull(conversations.deletedAt),
            inArray(conversations.id, theirs),
          ),
        );
      return ok(new Set(rows.map((row) => row.id)));
    } catch (error) {
      return err(toAppError('groupIdsInCommon', error));
    }
  },
});
