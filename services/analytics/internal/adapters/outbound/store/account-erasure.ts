import { sql } from 'drizzle-orm';
import { err, ok } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { AccountErasure } from '@analytics/application/ports.js';

/** What other people read where the account used to be (identity's `DELETED_USER_NAME`, same words). */
const DELETED_USER_NAME = 'Deleted user';

/**
 * `AccountErasure` over `analytics.users`, `analytics.daily_user_activity` (re-keyed),
 * and `analytics.daily_user_conversation_activity` / `analytics.conversation_members` (deleted, D-150)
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
        // D-150 — the two per-user tables added by statistics round 2 hold facts
        // that exist only to be shown back to the person (which conversations they
        // sent in, which they belonged to). Nothing aggregate depends on them —
        // conversation totals live in daily_conversation_activity — so they are
        // deleted, not pseudonymised. Idempotent: a second run matches nothing.
        await tx.execute(
          sql`delete from analytics.daily_user_conversation_activity where user_id = ${userId}`,
        );
        await tx.execute(sql`delete from analytics.conversation_members where user_id = ${userId}`);
      });
      return ok(undefined);
    } catch (error) {
      return err(toAppError('eraseAccount', error));
    }
  },
});
