import { and, eq, isNull } from 'drizzle-orm';
import { err, ok } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { IsAdmin } from '@ott/platform/http';
import { admins } from './external-tables.js';

/**
 * `IsAdmin` (D-125) over `identity.admins`: true for a live row (`deleted_at
 * is null`), false for a missing or revoked one. A cross-schema read (D-06).
 */
export const createIsAdmin =
  (db: Database): IsAdmin =>
  async (userId) => {
    try {
      const rows = await db
        .select({ userId: admins.userId })
        .from(admins)
        .where(and(eq(admins.userId, userId), isNull(admins.deletedAt)))
        .limit(1);
      return ok(rows.length > 0);
    } catch (error) {
      return err(toAppError('isAdmin', error));
    }
  };
