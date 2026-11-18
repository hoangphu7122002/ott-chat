import { sql } from 'drizzle-orm';
import { err, ok } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { AccountErasure } from '@analytics/application/ports.js';

/** What other people read where the account used to be (identity's `DELETED_USER_NAME`, same words). */
const DELETED_USER_NAME = 'Deleted user';

/**
 * `AccountErasure` over `analytics.users` and `analytics.daily_user_activity`
 * (D-147, FR-1.12). One transaction; idempotent — a second run finds no
 * activity rows under the id and an already-deleted user row.
 *
 * `profile_at` is left alone: the anonymising ProfileChanged identity emits is
 * newer than any snapshot held and carries the same words, so whichever
 * arrives first, the copy ends the same.
 *
 * The pseudonym is **one** random uuid per erasure (a CTE evaluated once), not
 * one per row: the same person stays one distinct "user" across days, so the
 * distinct-users counts keep their meaning. Nothing stores the mapping.
 */
export const createAccountErasure = (db: Database): AccountErasure => ({
  async erase(userId, now) {
    try {
      await db.transaction(async (tx) => {
        await tx.execute(
          sql`update analytics.users
                 set display_name = ${DELETED_USER_NAME},
                     email = null,
                     deleted_at = coalesce(deleted_at, ${now.toISOString()}::timestamptz)
               where id = ${userId}`,
        );
        await tx.execute(
          sql`with pseudonym as materialized (select gen_random_uuid() as id)
              update analytics.daily_user_activity
                 set user_id = (select id from pseudonym)
               where user_id = ${userId}`,
        );
      });
      return ok(undefined);
    } catch (error) {
      return err(toAppError('eraseAccount', error));
    }
  },
});
