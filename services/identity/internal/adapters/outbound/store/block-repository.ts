import { and, desc, eq, isNotNull, isNull, or } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { Block } from '@identity/domain/block.js';
import type { BlockRepository } from '@identity/application/ports.js';
import { blocks } from './schema.js';
import { toBlock } from './rows.js';

/** D-120. Every read filters `deleted_at` (NFR-10): an unblocked row is no block. */
export const createBlockRepository = (db: Database): BlockRepository => ({
  /** Idempotent through the primary key: a second block keeps one row, a re-block revives it. */
  async block(blockerId: string, blockedId: string, now: Date): Promise<Result<void, AppError>> {
    try {
      await db
        .insert(blocks)
        .values({ blockerId, blockedId, createdAt: now.toISOString() })
        .onConflictDoUpdate({
          target: [blocks.blockerId, blocks.blockedId],
          // A revived block is a new block: `blockedAt` is when it last began.
          // A block that still stands is left alone, keeping its first date.
          set: { deletedAt: null, createdAt: now.toISOString() },
          setWhere: isNotNull(blocks.deletedAt),
        });
      return ok(undefined);
    } catch (error) {
      return err(toAppError('block', error));
    }
  },

  async unblock(blockerId: string, blockedId: string, now: Date): Promise<Result<void, AppError>> {
    try {
      await db
        .update(blocks)
        .set({ deletedAt: now.toISOString() })
        .where(
          and(eq(blocks.blockerId, blockerId), eq(blocks.blockedId, blockedId), isNull(blocks.deletedAt)),
        );
      return ok(undefined);
    } catch (error) {
      return err(toAppError('unblock', error));
    }
  },

  async has(blockerId: string, blockedId: string): Promise<Result<boolean, AppError>> {
    try {
      const rows = await db
        .select({ blockerId: blocks.blockerId })
        .from(blocks)
        .where(
          and(eq(blocks.blockerId, blockerId), eq(blocks.blockedId, blockedId), isNull(blocks.deletedAt)),
        )
        .limit(1);
      return ok(rows.length > 0);
    } catch (error) {
      return err(toAppError('has', error));
    }
  },

  async existsBetween(a: string, b: string): Promise<Result<boolean, AppError>> {
    try {
      const rows = await db
        .select({ blockerId: blocks.blockerId })
        .from(blocks)
        .where(
          and(
            or(
              and(eq(blocks.blockerId, a), eq(blocks.blockedId, b)),
              and(eq(blocks.blockerId, b), eq(blocks.blockedId, a)),
            ),
            isNull(blocks.deletedAt),
          ),
        )
        .limit(1);
      return ok(rows.length > 0);
    } catch (error) {
      return err(toAppError('existsBetween', error));
    }
  },

  async list(blockerId: string): Promise<Result<Block[], AppError>> {
    try {
      const rows = await db
        .select()
        .from(blocks)
        .where(and(eq(blocks.blockerId, blockerId), isNull(blocks.deletedAt)))
        .orderBy(desc(blocks.createdAt));
      return ok(rows.map(toBlock));
    } catch (error) {
      return err(toAppError('list', error));
    }
  },
});
