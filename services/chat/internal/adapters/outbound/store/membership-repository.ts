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

  /** D-163 — no `deleted_at` filter: the point is to return someone who left, with where their reading stops. */
  async findIncludingFormer(
    conversationId: string,
    userId: string,
  ): Promise<Result<Membership | null, AppError>> {
    try {
      const [row] = await db
        .select()
        .from(members)
        .where(and(eq(members.conversationId, conversationId), eq(members.userId, userId)))
        .limit(1);
      return ok(row === undefined ? null : toMembership(row));
    } catch (error) {
      return err(toAppError('findIncludingFormer', error));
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
        .select({
          member: members,
          displayName: users.displayName,
          avatarUrl: users.avatarUrl,
          showReadReceipts: users.showReadReceipts,
        })
        .from(members)
        .leftJoin(users, eq(users.id, members.userId))
        .where(eq(members.conversationId, conversationId));
      return ok(
        rows.map((row) => ({
          membership: toMembership(row.member),
          displayName: row.displayName,
          avatarUrl: row.avatarUrl ?? null,
          // No `chat.users` row (left join) shares: the default (D-173).
          showReadReceipts: row.showReadReceipts ?? true,
        })),
      );
    } catch (error) {
      return err(toAppError('listMembersWithNames', error));
    }
  },

  /**
   * Idempotent. A person **never in the group** gets `joinedAtSeq` as their
   * floor, where `0` is the sentinel "use the conversation's current head" —
   * the same one `chat.set_joined_at_seq` (a `before insert` trigger) resolves
   * for a fresh insert, resolved here too so the two writes agree.
   *
   * A **former member is revived with their original floor** (D-163, BUG-015):
   * `joined_at_seq` and `joined_at` are not touched, so they see everything they
   * could while in, and what was said while they were away. (Before D-163 the
   * revival moved the floor to the head and the gap was lost.) `deleted_at` and
   * `left_at_seq` are cleared; `last_read_seq` / `last_delivered_seq` move up to
   * the head so the gap is history, not an unread badge; `cleared_before_seq`
   * stays — deleting a thread is the person's own choice (D-158) — and
   * `hidden_at` is cleared so it is in their list again.
   */
  async add(
    conversationId: string,
    userId: string,
    role: MemberRole,
    joinedAtSeq: number,
    now: Date,
  ): Promise<Result<void, AppError>> {
    try {
      const head = sql`coalesce((select last_message_seq from chat.conversations where id = ${conversationId}), 0)`;
      const joinedAtSeqValue = joinedAtSeq === 0 ? head : sql`${joinedAtSeq}`;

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
            deletedAt: null,
            leftAtSeq: null,
            removedBy: null,
            lastReadSeq: sql`greatest(${members.lastReadSeq}, ${head})`,
            lastDeliveredSeq: sql`greatest(${members.lastDeliveredSeq}, ${head})`,
            hiddenAt: null,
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

  /**
   * A soft delete (FR-2.4, FR-2.5) — takes effect immediately, no replication
   * lag. D-163: `left_at_seq` is the head **as the database sees it in this same
   * statement**, so a message in flight cannot land between "the head I read"
   * and "the moment I left". The thread is unpinned: a pin is for a live chat.
   */
  async remove(
    conversationId: string,
    userId: string,
    now: Date,
    removedBy?: string,
  ): Promise<Result<void, AppError>> {
    try {
      await db
        .update(members)
        .set({
          deletedAt: now.toISOString(),
          leftAtSeq: sql`coalesce((select last_message_seq from chat.conversations where id = ${conversationId}), 0)`,
          pinnedAt: null,
          removedBy: removedBy ?? null,
        })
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
