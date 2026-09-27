import { and, eq, isNull, or, sql } from 'drizzle-orm';
import { err, notFound, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { Conversation } from '@chat/domain/conversation.js';
import type { GroupAvatar } from '@chat/domain/group-avatar.js';
import type { GroupName } from '@chat/domain/group-name.js';
import type { ConversationRepository } from '@chat/application/ports.js';
import { conversationMembers as members, conversations } from './schema.js';
import { toConversation } from './rows.js';

/**
 * A factory, not a class — takes `db` as a constructor argument rather than
 * reaching for a module-level singleton (this is the seam that broke T5/T6
 * before). Every query filters `deleted_at` (NFR-10).
 */
export const createConversationRepository = (db: Database): ConversationRepository => ({
  async findById(id: string): Promise<Result<Conversation, AppError>> {
    try {
      const [row] = await db
        .select()
        .from(conversations)
        .where(and(eq(conversations.id, id), isNull(conversations.deletedAt)))
        .limit(1);
      return row === undefined ? err(notFound('conversation')) : ok(toConversation(row));
    } catch (error) {
      return err(toAppError('findById', error));
    }
  },

  async findDirectByKey(directKey: string): Promise<Result<Conversation | null, AppError>> {
    try {
      const [row] = await db
        .select()
        .from(conversations)
        .where(and(eq(conversations.directKey, directKey), isNull(conversations.deletedAt)))
        .limit(1);
      return ok(row === undefined ? null : toConversation(row));
    } catch (error) {
      return err(toAppError('findDirectByKey', error));
    }
  },

  async createDirect(id: string, directKey: string, now: Date): Promise<Result<Conversation, AppError>> {
    try {
      const [row] = await db
        .insert(conversations)
        .values({ id, kind: 'direct', directKey, createdAt: now.toISOString(), updatedAt: now.toISOString() })
        .returning();
      if (row === undefined) return err(toAppError('createDirect', new Error('insert returned no row')));
      return ok(toConversation(row));
    } catch (error) {
      return err(toAppError('createDirect', error));
    }
  },

  async createGroup(
    id: string,
    name: GroupName,
    ownerId: string,
    now: Date,
  ): Promise<Result<Conversation, AppError>> {
    try {
      const [row] = await db
        .insert(conversations)
        .values({
          id,
          kind: 'group',
          name: name.value,
          ownerId,
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
        })
        .returning();
      if (row === undefined) return err(toAppError('createGroup', new Error('insert returned no row')));
      return ok(toConversation(row));
    } catch (error) {
      return err(toAppError('createGroup', error));
    }
  },

  async renameGroup(id: string, name: GroupName): Promise<Result<void, AppError>> {
    try {
      const updated = await db
        .update(conversations)
        .set({ name: name.value })
        .where(and(eq(conversations.id, id), isNull(conversations.deletedAt)))
        .returning({ id: conversations.id });
      return updated.length === 0 ? err(notFound('conversation')) : ok(undefined);
    } catch (error) {
      return err(toAppError('renameGroup', error));
    }
  },

  async changeGroupAvatar(id: string, avatar: GroupAvatar): Promise<Result<void, AppError>> {
    try {
      const updated = await db
        .update(conversations)
        .set({ avatarUrl: avatar.url })
        .where(and(eq(conversations.id, id), isNull(conversations.deletedAt)))
        .returning({ id: conversations.id });
      return updated.length === 0 ? err(notFound('conversation')) : ok(undefined);
    } catch (error) {
      return err(toAppError('changeGroupAvatar', error));
    }
  },

  /**
   * FR-2.5, FR-2.7. `owner_id` is what authorises; `role` on the membership
   * row is what `GET …/members` reports. Both move in one transaction, or the
   * group reports one owner while obeying another.
   */
  async transferOwnership(id: string, newOwnerId: string): Promise<Result<void, AppError>> {
    try {
      return await db.transaction(async (tx) => {
        const updated = await tx
          .update(conversations)
          .set({ ownerId: newOwnerId })
          .where(and(eq(conversations.id, id), isNull(conversations.deletedAt)))
          .returning({ id: conversations.id });
        if (updated.length === 0) return err(notFound('conversation'));

        await tx
          .update(members)
          .set({ role: sql`case when ${members.userId} = ${newOwnerId} then 'owner' else 'member' end` })
          .where(
            and(
              eq(members.conversationId, id),
              or(eq(members.userId, newOwnerId), eq(members.role, 'owner')),
            ),
          );
        return ok(undefined);
      });
    } catch (error) {
      return err(toAppError('transferOwnership', error));
    }
  },

  async listForUser(userId: string): Promise<Result<Conversation[], AppError>> {
    try {
      const rows = await db
        .select({ conversation: conversations })
        .from(conversations)
        .innerJoin(members, eq(members.conversationId, conversations.id))
        .where(and(isNull(conversations.deletedAt), isNull(members.deletedAt), eq(members.userId, userId)));
      return ok(rows.map((r) => toConversation(r.conversation)));
    } catch (error) {
      return err(toAppError('listForUser', error));
    }
  },
});
