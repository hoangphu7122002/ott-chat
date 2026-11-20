import { and, eq, isNull, sql } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppErrorRedacted, type Database } from '@ott/platform/postgres';
import type { FriendQrRepository } from '@identity/application/ports.js';
import { friendQrTokens as tokens } from './schema.js';

/**
 * D-175 (FR-1.17). The token is stored as issued (see the migration for why a
 * hash would defeat showing the QR again), so **nothing here may log or put a
 * token in an error**: the driver's message quotes a failed query's parameters,
 * so every failure goes through `toAppErrorRedacted`. Every read filters `deleted_at`.
 */
export const createFriendQrRepository = (db: Database): FriendQrRepository => ({
  async getOrCreate(userId: string, candidate: string, now: Date): Promise<Result<string, AppError>> {
    try {
      // On the primary key an existing live row is left alone, so two concurrent first
      // calls insert once and both read back the winner's token. A deleted row is
      // revived with the candidate.
      await db
        .insert(tokens)
        .values({ userId, token: candidate, createdAt: now.toISOString() })
        .onConflictDoUpdate({
          target: tokens.userId,
          set: { token: candidate, createdAt: now.toISOString(), rotatedAt: null, deletedAt: null },
          setWhere: sql`${tokens.deletedAt} is not null`,
        });
      const [row] = await db
        .select({ token: tokens.token })
        .from(tokens)
        .where(and(eq(tokens.userId, userId), isNull(tokens.deletedAt)))
        .limit(1);
      return row === undefined
        ? err(toAppErrorRedacted('getOrCreate', new Error('no token row'), [candidate]))
        : ok(row.token);
    } catch (error) {
      return err(toAppErrorRedacted('getOrCreate', error, [candidate]));
    }
  },

  async rotate(userId: string, token: string, now: Date): Promise<Result<void, AppError>> {
    try {
      await db
        .insert(tokens)
        .values({ userId, token, createdAt: now.toISOString(), rotatedAt: now.toISOString() })
        .onConflictDoUpdate({
          target: tokens.userId,
          set: { token, rotatedAt: now.toISOString(), deletedAt: null },
        });
      return ok(undefined);
    } catch (error) {
      return err(toAppErrorRedacted('rotate', error, [token]));
    }
  },

  async findUserId(token: string): Promise<Result<string | null, AppError>> {
    try {
      const [row] = await db
        .select({ userId: tokens.userId })
        .from(tokens)
        .where(and(eq(tokens.token, token), isNull(tokens.deletedAt)))
        .limit(1);
      return ok(row?.userId ?? null);
    } catch (error) {
      return err(toAppErrorRedacted('findUserId', error, [token]));
    }
  },
});
