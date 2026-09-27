import { and, inArray, isNull } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { UserDirectory } from '@chat/application/ports.js';
import { identityProfiles } from './external-tables.js';

/** One query for the whole id list — never one per member. A soft-deleted profile (NFR-10) has no name. */
export const createUserDirectory = (db: Database): UserDirectory => ({
  async displayNames(userIds: readonly string[]): Promise<Result<ReadonlyMap<string, string>, AppError>> {
    if (userIds.length === 0) return ok(new Map());
    try {
      const rows = await db
        .select({ id: identityProfiles.id, displayName: identityProfiles.displayName })
        .from(identityProfiles)
        .where(and(inArray(identityProfiles.id, [...userIds]), isNull(identityProfiles.deletedAt)));
      return ok(new Map(rows.map((row) => [row.id, row.displayName])));
    } catch (error) {
      return err(toAppError('displayNames', error));
    }
  },
});
