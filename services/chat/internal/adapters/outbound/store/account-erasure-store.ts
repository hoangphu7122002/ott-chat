import { and, eq, isNotNull, isNull, ne, or } from 'drizzle-orm';
import { err, ok } from '@ott/kernel';
import { toAppError } from '@ott/platform/postgres';
import type { AccountErasureStore } from '@chat/application/ports.js';
import type { Executor } from './executor.js';
import {
  blocks,
  conversationMembers as members,
  conversations,
  messages,
  pollVotes,
  reactions,
  users,
} from './schema.js';

/** What other people read where the account used to be (identity's `DELETED_USER_NAME`, same words). */
const DELETED_USER_NAME = 'Deleted user';

/** Why a message was retracted when its sender's account was deleted (`retracted_reason`). */
export const ACCOUNT_DELETED_REASON = 'account_deleted';

/**
 * `AccountErasureStore` over chat's own tables (D-147, FR-1.12). Each method is
 * one statement and **idempotent**: a second run matches nothing. Soft deletes
 * only, except `reactions`, which has no `deleted_at` and is the user's own data.
 *
 * Takes `db` as an argument — never a module singleton.
 */
export const createAccountErasureStore = (db: Executor): AccountErasureStore => ({
  async ownedGroups(userId) {
    try {
      const rows = await db
        .select({ id: conversations.id })
        .from(conversations)
        .innerJoin(
          members,
          and(
            eq(members.conversationId, conversations.id),
            eq(members.userId, userId),
            isNull(members.deletedAt),
          ),
        )
        .where(
          and(
            eq(conversations.kind, 'group'),
            eq(conversations.ownerId, userId),
            isNull(conversations.deletedAt),
          ),
        );
      return ok(rows.map((row) => row.id));
    } catch (error) {
      return err(toAppError('ownedGroups', error));
    }
  },

  async membersSince(conversationId, exceptUserId) {
    try {
      const rows = await db
        .select({ userId: members.userId, joinedAt: members.joinedAt })
        .from(members)
        .where(
          and(
            eq(members.conversationId, conversationId),
            ne(members.userId, exceptUserId),
            isNull(members.deletedAt),
          ),
        );
      return ok(rows.map((row) => ({ userId: row.userId, joinedAt: new Date(row.joinedAt) })));
    } catch (error) {
      return err(toAppError('membersSince', error));
    }
  },

  async closeGroup(conversationId, userId, now) {
    try {
      await db.transaction(async (tx) => {
        await tx
          .update(conversations)
          .set({ deletedAt: now.toISOString() })
          .where(and(eq(conversations.id, conversationId), isNull(conversations.deletedAt)));
        await tx
          .update(members)
          .set({ deletedAt: now.toISOString() })
          .where(
            and(
              eq(members.conversationId, conversationId),
              eq(members.userId, userId),
              isNull(members.deletedAt),
            ),
          );
      });
      return ok(undefined);
    } catch (error) {
      return err(toAppError('closeGroup', error));
    }
  },

  async liveGroups(userId) {
    try {
      const rows = await db
        .select({ id: conversations.id })
        .from(members)
        .innerJoin(conversations, eq(conversations.id, members.conversationId))
        .where(
          and(
            eq(members.userId, userId),
            isNull(members.deletedAt),
            eq(conversations.kind, 'group'),
            isNull(conversations.deletedAt),
          ),
        );
      return ok(rows.map((row) => row.id));
    } catch (error) {
      return err(toAppError('liveGroups', error));
    }
  },

  async removeMemberships(userId, now) {
    try {
      const rows = await db
        .update(members)
        .set({ deletedAt: now.toISOString() })
        .where(and(eq(members.userId, userId), isNull(members.deletedAt)))
        .returning({ id: members.conversationId });
      return ok(rows.length);
    } catch (error) {
      return err(toAppError('removeMemberships', error));
    }
  },

  async retractAttachments(userId, now) {
    try {
      const rows = await db
        .update(messages)
        .set({
          retractedAt: now.toISOString(),
          retractedBy: userId,
          retractedReason: ACCOUNT_DELETED_REASON,
        })
        .where(
          and(
            eq(messages.senderId, userId),
            isNotNull(messages.mediaKey),
            isNull(messages.retractedAt),
            isNull(messages.deletedAt),
          ),
        )
        .returning({ id: messages.id });
      return ok(rows.length);
    } catch (error) {
      return err(toAppError('retractAttachments', error));
    }
  },

  async removeReactions(userId) {
    try {
      const rows = await db
        .delete(reactions)
        .where(eq(reactions.userId, userId))
        .returning({ id: reactions.messageId });
      // FR-5.17 — their poll votes are the same kind of thing: the user's own data about someone
      // else's message. Withdrawn (soft, rule 7), so the tallies stop counting them.
      const votes = await db
        .update(pollVotes)
        .set({ deletedAt: new Date().toISOString() })
        .where(and(eq(pollVotes.voterId, userId), isNull(pollVotes.deletedAt)))
        .returning({ id: pollVotes.messageId });
      return ok(rows.length + votes.length);
    } catch (error) {
      return err(toAppError('removeReactions', error));
    }
  },

  async scrub(userId, now) {
    try {
      await db.transaction(async (tx) => {
        // Upsert: the row may not exist yet (an AdminChanged-less user whose ProfileChanged never arrived).
        // `profile_at` is left alone — the anonymising ProfileChanged is newer than any snapshot held, and
        // carries the same words.
        await tx
          .insert(users)
          .values({ id: userId, displayName: DELETED_USER_NAME, avatarUrl: null })
          .onConflictDoUpdate({
            target: users.id,
            set: { displayName: DELETED_USER_NAME, avatarUrl: null },
          });
        await tx
          .update(blocks)
          .set({ deletedAt: now.toISOString() })
          .where(
            and(or(eq(blocks.blockerId, userId), eq(blocks.blockedId, userId)), isNull(blocks.deletedAt)),
          );
      });
      return ok(undefined);
    } catch (error) {
      return err(toAppError('scrub', error));
    }
  },
});
