import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { PreferenceRepository } from '@notification/application/ports.js';
import {
  DEFAULT_PUSH_PREFERENCES,
  mergePushPreferences,
  type PushPreferences,
} from '@notification/domain/push-preferences.js';
import { pushPreferences } from './schema.js';

type Row = typeof pushPreferences.$inferSelect;

const toPreferences = (row: Row): PushPreferences => ({
  message: row.messageEnabled,
  mention: row.mentionEnabled,
  social: row.socialEnabled,
  reaction: row.reactionEnabled,
  hideContent: row.hideContent,
});

/**
 * `notification.push_preferences` (D-193, FR-8.7). Takes the database as an argument, returns
 * `Result`, filters `deleted_at` in every read. A person with no row — or whose row an account
 * erasure retired — has `DEFAULT_PUSH_PREFERENCES`; the defaults are the domain's, never SQL's.
 *
 * `update` is one `INSERT … ON CONFLICT (user_id) DO UPDATE` that sets **only the columns the patch
 * names**, so two concurrent saves of different switches both stick (a read-merge-write would let
 * the second erase the first). The insert half is the defaults merged with the patch, which is what
 * a first save needs. It revives a soft-deleted row (`deleted_at = null`) — in that case the other
 * columns are stale, so they are reset to the defaults by the same statement.
 */
export const createPreferenceRepository = (db: Database): PreferenceRepository => ({
  async get(userId): Promise<Result<PushPreferences, AppError>> {
    try {
      const [row] = await db
        .select()
        .from(pushPreferences)
        .where(and(eq(pushPreferences.userId, userId), isNull(pushPreferences.deletedAt)))
        .limit(1);
      return ok(row === undefined ? DEFAULT_PUSH_PREFERENCES : toPreferences(row));
    } catch (error) {
      return err(toAppError('getPushPreferences', error));
    }
  },

  async forUsers(userIds): Promise<Result<ReadonlyMap<string, PushPreferences>, AppError>> {
    const result = new Map<string, PushPreferences>(
      userIds.map((id) => [id, DEFAULT_PUSH_PREFERENCES] as const),
    );
    if (userIds.length === 0) return ok(result);
    try {
      const rows = await db
        .select()
        .from(pushPreferences)
        .where(and(inArray(pushPreferences.userId, [...userIds]), isNull(pushPreferences.deletedAt)));
      for (const row of rows) result.set(row.userId, toPreferences(row));
      return ok(result);
    } catch (error) {
      return err(toAppError('pushPreferencesForUsers', error));
    }
  },

  async update(userId, patch, now): Promise<Result<PushPreferences, AppError>> {
    try {
      const at = now.toISOString();
      const initial = mergePushPreferences(DEFAULT_PUSH_PREFERENCES, patch);
      // On conflict: a live row keeps what the patch does not name; a retired row starts over from
      // the defaults (its old values are from before the erasure).
      const keep = (column: AnyPgColumn, value: boolean | undefined, dflt: boolean) =>
        value === undefined
          ? sql`case when ${pushPreferences.deletedAt} is null then ${column} else ${dflt} end`
          : sql`${value}`;
      const [row] = await db
        .insert(pushPreferences)
        .values({
          userId,
          messageEnabled: initial.message,
          mentionEnabled: initial.mention,
          socialEnabled: initial.social,
          reactionEnabled: initial.reaction,
          hideContent: initial.hideContent,
          createdAt: at,
          updatedAt: at,
        })
        .onConflictDoUpdate({
          target: pushPreferences.userId,
          set: {
            messageEnabled: keep(
              pushPreferences.messageEnabled,
              patch.message,
              DEFAULT_PUSH_PREFERENCES.message,
            ),
            mentionEnabled: keep(
              pushPreferences.mentionEnabled,
              patch.mention,
              DEFAULT_PUSH_PREFERENCES.mention,
            ),
            socialEnabled: keep(pushPreferences.socialEnabled, patch.social, DEFAULT_PUSH_PREFERENCES.social),
            reactionEnabled: keep(
              pushPreferences.reactionEnabled,
              patch.reaction,
              DEFAULT_PUSH_PREFERENCES.reaction,
            ),
            hideContent: keep(
              pushPreferences.hideContent,
              patch.hideContent,
              DEFAULT_PUSH_PREFERENCES.hideContent,
            ),
            updatedAt: at,
            deletedAt: null,
          },
        })
        .returning();
      if (row === undefined)
        return err(toAppError('updatePushPreferences', new Error('upsert returned no row')));
      return ok(toPreferences(row));
    } catch (error) {
      return err(toAppError('updatePushPreferences', error));
    }
  },
});
