import { createHash } from 'node:crypto';
import { and, eq, gt, isNull, lt, or, sql } from 'drizzle-orm';
import { appError, err, ErrorCode, ok } from '@ott/kernel';
import { toAppErrorRedacted } from '@ott/platform/postgres';
import type { GroupInviteRepository } from '@chat/application/ports.js';
import type { GroupInvite } from '@chat/domain/group-invite.js';
import type { Executor } from './executor.js';
import { groupInvites as invites } from './schema.js';

type InviteRow = typeof invites.$inferSelect;

/** The only form a token takes in the database. SHA-256 of a 128-bit-or-more random value needs no salt. */
export const hashInviteToken = (token: string): string => createHash('sha256').update(token).digest('hex');

const toInvite = (row: InviteRow): GroupInvite => ({
  id: row.id,
  conversationId: row.conversationId,
  createdBy: row.createdBy,
  createdAt: new Date(row.createdAt),
  expiresAt: row.expiresAt === null ? null : new Date(row.expiresAt),
  maxUses: row.maxUses,
  useCount: row.useCount,
  revokedAt: row.revokedAt === null ? null : new Date(row.revokedAt),
});

const UNIQUE_VIOLATION = '23505';
const isUniqueViolation = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  ((error as { code?: string }).code === UNIQUE_VIOLATION ||
    (error as { cause?: { code?: string } }).cause?.code === UNIQUE_VIOLATION);

/**
 * D-176 (FR-2.12). Takes the executor as an argument — the transaction's, so a
 * join's lock, count and membership are one commit.
 *
 * **No token reaches a query, a log or an error**: only its hash is a parameter,
 * and every failure goes through `toAppErrorRedacted` with both the token and its
 * hash as secrets (the driver's message quotes the parameters). Every read filters
 * `deleted_at`.
 */
export const createGroupInviteRepository = (db: Executor): GroupInviteRepository => ({
  async replaceActive(invite, token, now) {
    const tokenHash = hashInviteToken(token);
    const secrets = [token, tokenHash];
    try {
      await db
        .update(invites)
        .set({ revokedAt: now.toISOString() })
        .where(
          and(
            eq(invites.conversationId, invite.conversationId),
            isNull(invites.revokedAt),
            isNull(invites.deletedAt),
          ),
        );
      const [row] = await db
        .insert(invites)
        .values({
          id: invite.id,
          conversationId: invite.conversationId,
          tokenHash,
          createdBy: invite.createdBy,
          createdAt: invite.createdAt.toISOString(),
          expiresAt: invite.expiresAt === null ? null : invite.expiresAt.toISOString(),
          maxUses: invite.maxUses,
        })
        .returning();
      return row === undefined
        ? err(toAppErrorRedacted('replaceActive', new Error('no row inserted'), secrets))
        : ok(toInvite(row));
    } catch (error) {
      if (isUniqueViolation(error)) {
        return err(appError(ErrorCode.Conflict, 'the invite link changed at the same time; try again'));
      }
      return err(toAppErrorRedacted('replaceActive', error, secrets));
    }
  },

  async findLiveForGroup(conversationId) {
    try {
      const [row] = await db
        .select()
        .from(invites)
        .where(
          and(
            eq(invites.conversationId, conversationId),
            isNull(invites.revokedAt),
            isNull(invites.deletedAt),
          ),
        )
        .limit(1);
      return ok(row === undefined ? null : toInvite(row));
    } catch (error) {
      return err(toAppErrorRedacted('findLiveForGroup', error, []));
    }
  },

  async revokeForGroup(conversationId, now) {
    try {
      const revoked = await db
        .update(invites)
        .set({ revokedAt: now.toISOString() })
        .where(
          and(
            eq(invites.conversationId, conversationId),
            isNull(invites.revokedAt),
            isNull(invites.deletedAt),
          ),
        )
        .returning({ id: invites.id });
      return ok(revoked.length > 0);
    } catch (error) {
      return err(toAppErrorRedacted('revokeForGroup', error, []));
    }
  },

  async lockByToken(token) {
    const tokenHash = hashInviteToken(token);
    try {
      const [row] = await db
        .select()
        .from(invites)
        .where(and(eq(invites.tokenHash, tokenHash), isNull(invites.deletedAt)))
        .limit(1)
        .for('update');
      return ok(row === undefined ? null : toInvite(row));
    } catch (error) {
      return err(toAppErrorRedacted('lockByToken', error, [token, tokenHash]));
    }
  },

  async consume(inviteId, now) {
    try {
      const counted = await db
        .update(invites)
        .set({ useCount: sql`${invites.useCount} + 1` })
        .where(
          and(
            eq(invites.id, inviteId),
            isNull(invites.revokedAt),
            isNull(invites.deletedAt),
            or(isNull(invites.expiresAt), gt(invites.expiresAt, now.toISOString())),
            or(isNull(invites.maxUses), lt(invites.useCount, invites.maxUses)),
          ),
        )
        .returning({ id: invites.id });
      return ok(counted.length > 0);
    } catch (error) {
      return err(toAppErrorRedacted('consume', error, []));
    }
  },
});
