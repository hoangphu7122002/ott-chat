import { and, eq, isNull } from 'drizzle-orm';
import { err, ok } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { AccountErasure } from '@notification/application/ports.js';
import { notifications } from './schema.js';

/**
 * `AccountErasure` over `notification.notifications` (D-147, FR-1.12). A soft
 * delete (NFR-10) of what is addressed to the user; one statement, idempotent.
 */
export const createAccountErasure = (db: Database): AccountErasure => ({
  async eraseFor(recipientId, now) {
    try {
      await db
        .update(notifications)
        .set({ deletedAt: now.toISOString() })
        .where(and(eq(notifications.recipientId, recipientId), isNull(notifications.deletedAt)));
      return ok(undefined);
    } catch (error) {
      return err(toAppError('eraseFor', error));
    }
  },
});
