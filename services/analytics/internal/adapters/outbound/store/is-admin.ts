import { and, eq } from 'drizzle-orm';
import { err, ok } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { IsAdmin } from '@ott/platform/http';
import { users } from './schema.js';

/**
 * `IsAdmin` (D-125) over analytics' copy of the admin flag (`analytics.users`,
 * fed by AdminChanged — D-129, D-130): false for a user never granted, or
 * revoked. A grant reaches here within one outbox relay run (about a minute).
 */
export const createIsAdmin =
  (db: Database): IsAdmin =>
  async (userId) => {
    try {
      const rows = await db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.id, userId), eq(users.isAdmin, true)))
        .limit(1);
      return ok(rows.length > 0);
    } catch (error) {
      return err(toAppError('isAdmin', error));
    }
  };
