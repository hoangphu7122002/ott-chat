import { and, eq, isNull } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { MemberRole } from '@chat/domain/member-role.js';
import type { Membership } from '@chat/domain/membership.js';
import type { MembershipRepository } from '@chat/application/ports.js';
import { conversationMembersInChat as members } from './schema.js';
import { toMembership } from './rows.js';

/** Takes `db` as a constructor argument — never a module singleton. */
export const createMembershipRepository = (db: Database): MembershipRepository => ({
  async find(conversationId: string, userId: string): Promise<Result<Membership | null, AppError>> {
    try {
      const [row] = await db
        .select()
        .from(members)
        .where(
          and(
            eq(members.conversationId, conversationId),
            eq(members.userId, userId),
            isNull(members.deletedAt),
          ),
        )
        .limit(1);
      return ok(row === undefined ? null : toMembership(row));
    } catch (error) {
      return err(toAppError('find', error));
    }
  },

  async listMembers(conversationId: string): Promise<Result<Membership[], AppError>> {
    try {
      const rows = await db
        .select()
        .from(members)
        .where(and(eq(members.conversationId, conversationId), isNull(members.deletedAt)));
      return ok(rows.map(toMembership));
    } catch (error) {
      return err(toAppError('listMembers', error));
    }
  },

  /**
   * Idempotent: re-adding a member who was previously removed revives the
   * row (clears `deleted_at`, takes the new role and `joinedAtSeq`) rather
   * than erroring or duplicating — the same `ON CONFLICT` shape identity's
   * `contact-repository.ts` uses for its own idempotent `add`.
   */
  async add(
    conversationId: string,
    userId: string,
    role: MemberRole,
    joinedAtSeq: number,
    now: Date,
  ): Promise<Result<void, AppError>> {
    try {
      await db
        .insert(members)
        .values({
          conversationId,
          userId,
          role: role.value,
          joinedAtSeq,
          joinedAt: now.toISOString(),
        })
        .onConflictDoUpdate({
          target: [members.conversationId, members.userId],
          set: { role: role.value, joinedAtSeq, joinedAt: now.toISOString(), deletedAt: null },
        });
      return ok(undefined);
    } catch (error) {
      return err(toAppError('add', error));
    }
  },

  /** A soft delete (FR-2.4, FR-2.5) — takes effect immediately, no replication lag. */
  async remove(conversationId: string, userId: string, now: Date): Promise<Result<void, AppError>> {
    try {
      await db
        .update(members)
        .set({ deletedAt: now.toISOString() })
        .where(
          and(
            eq(members.conversationId, conversationId),
            eq(members.userId, userId),
            isNull(members.deletedAt),
          ),
        );
      return ok(undefined);
    } catch (error) {
      return err(toAppError('remove', error));
    }
  },
});
