import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError } from '@ott/platform/postgres';
import type { Executor } from './executor.js';
import type { MemberRole } from '@chat/domain/member-role.js';
import type { Membership } from '@chat/domain/membership.js';
import type { MembershipRepository, NamedMembership } from '@chat/application/ports.js';
import { conversationMembers as members, users } from './schema.js';
import { toMembership } from './rows.js';

/** Takes `db` as a constructor argument — never a module singleton. */
export const createMembershipRepository = (db: Executor): MembershipRepository => ({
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
   * T10. One statement, and **no `deleted_at` filter on either side**:
   *
   * - `chat.conversation_members.deleted_at` is not filtered, because the point
   *   is to return departed members too. The caller splits them out; doing it
   *   here would give back exactly what `listMembers` already gives.
   * - `chat.users` has no `deleted_at` at all (D-129). Nothing is hard-deleted in this system precisely
   *   so a reference still resolves (AGENTS rule 6, NFR-10) — a deleted account
   *   still sent the messages it sent, and they must not lose their name.
   *
   * `leftJoin`, not `innerJoin`: there is no foreign key to `chat.users` (chat's copy of the profiles, D-129)
   * (D-104), so an id with no profile row is possible, and it must read back as
   * a member with no name rather than vanish from a list a permission check has
   * nothing to do with.
   */
  async listMembersWithNames(conversationId: string): Promise<Result<NamedMembership[], AppError>> {
    try {
      const rows = await db
        .select({ member: members, displayName: users.displayName, avatarUrl: users.avatarUrl })
        .from(members)
        .leftJoin(users, eq(users.id, members.userId))
        .where(eq(members.conversationId, conversationId));
      return ok(
        rows.map((row) => ({
          membership: toMembership(row.member),
          displayName: row.displayName,
          avatarUrl: row.avatarUrl ?? null,
        })),
      );
    } catch (error) {
      return err(toAppError('listMembersWithNames', error));
    }
  },

  /**
   * Idempotent: re-adding a member who was previously removed revives the
   * row (clears `deleted_at`, takes the new role and `joinedAtSeq`) rather
   * than erroring or duplicating — the same `ON CONFLICT` shape identity's
   * `contact-repository.ts` uses for its own idempotent `add`.
   *
   * `joinedAtSeq === 0` is the sentinel "use the conversation's current
   * head", the same one `chat.set_joined_at_seq` (a `before insert` trigger,
   * see the migration) resolves for a fresh insert. That trigger never fires
   * for the row an `ON CONFLICT DO UPDATE` produces — Postgres discards the
   * candidate row once the conflict path is taken — so a revival that wrote
   * the sentinel straight through would silently reset `joinedAtSeq` to 0
   * and hand a rejoining member the whole prior history (FR-2.3, FR-4.3).
   * Resolving the sentinel here, identically on both the insert and the
   * conflict path, keeps the two writes from disagreeing about what it
   * means.
   */
  async add(
    conversationId: string,
    userId: string,
    role: MemberRole,
    joinedAtSeq: number,
    now: Date,
  ): Promise<Result<void, AppError>> {
    try {
      const joinedAtSeqValue =
        joinedAtSeq === 0
          ? sql`coalesce((select last_message_seq from chat.conversations where id = ${conversationId}), 0)`
          : sql`${joinedAtSeq}`;

      await db
        .insert(members)
        .values({
          conversationId,
          userId,
          role: role.value,
          joinedAtSeq: joinedAtSeqValue,
          joinedAt: now.toISOString(),
        })
        .onConflictDoUpdate({
          target: [members.conversationId, members.userId],
          set: {
            role: role.value,
            joinedAtSeq: joinedAtSeqValue,
            joinedAt: now.toISOString(),
            deletedAt: null,
            // A new stay starts with a clean view (BUG-010): the old clear is moot, the floor is the new join.
            hiddenAt: null,
            clearedBeforeSeq: 0,
          },
          // Only a removed member is revived. A live row is left alone, so a
          // repeated add can never move an existing member's history floor.
          setWhere: isNotNull(members.deletedAt),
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
