import { and, eq, isNull } from 'drizzle-orm';
import { err, ok } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { AccountErasure } from '@notification/application/ports.js';
import { devices, notifications, pushPreferences } from './schema.js';

/**
 * `AccountErasure` over `notification.notifications` (D-147, FR-1.12). A soft
 * delete (NFR-10) of what is addressed to the user, and (D-189) of the user's registered
 * devices, so a deleted account is never sent a phone notification, and (D-193) of their
 * notification preferences. Idempotent.
 */
export const createAccountErasure = (db: Database): AccountErasure => ({
  async eraseFor(recipientId, now) {
    try {
      await db
        .update(notifications)
        .set({ deletedAt: now.toISOString() })
        .where(and(eq(notifications.recipientId, recipientId), isNull(notifications.deletedAt)));
      await db
        .update(devices)
        .set({ deletedAt: now.toISOString() })
        .where(and(eq(devices.userId, recipientId), isNull(devices.deletedAt)));
      // D-193 — their notification settings go too; the next save starts again from the defaults.
      await db
        .update(pushPreferences)
        .set({ deletedAt: now.toISOString() })
        .where(and(eq(pushPreferences.userId, recipientId), isNull(pushPreferences.deletedAt)));
      return ok(undefined);
    } catch (error) {
      return err(toAppError('eraseFor', error));
    }
  },
});
