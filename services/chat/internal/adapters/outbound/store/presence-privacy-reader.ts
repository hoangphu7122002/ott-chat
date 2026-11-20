import { and, eq, inArray } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError } from '@ott/platform/postgres';
import type { Executor } from './executor.js';
import type { PresencePrivacyReader } from '@chat/application/ports.js';
import { users } from './schema.js';

/**
 * FR-3.9, D-173 — over chat's copy of `identity.profiles` (`chat.users`, D-129):
 * one primary-key query for the people among `userIds` who turned last seen / online
 * off. A person with no row is not in the answer, i.e. they share.
 */
export const createPresencePrivacyReader = (db: Executor): PresencePrivacyReader => ({
  async hidingPresence(userIds: readonly string[]): Promise<Result<ReadonlySet<string>, AppError>> {
    if (userIds.length === 0) return ok(new Set<string>());
    try {
      const rows = await db
        .select({ id: users.id })
        .from(users)
        .where(and(inArray(users.id, [...userIds]), eq(users.showLastSeen, false)));
      return ok(new Set(rows.map((row) => row.id)));
    } catch (error) {
      return err(toAppError('hidingPresence', error));
    }
  },
});
