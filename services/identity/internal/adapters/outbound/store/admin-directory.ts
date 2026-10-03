import { and, eq, isNull } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { AdminDirectory } from '@identity/application/ports.js';
import { admins } from './schema.js';

/** D-125. A live row in `identity.admins` makes an admin; revoking sets `deleted_at` (NFR-10). */
export const createAdminDirectory = (db: Database): AdminDirectory => ({
  async isAdmin(userId: string): Promise<Result<boolean, AppError>> {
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
  },
});
