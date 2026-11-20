import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { err, notFound, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { AvatarUrl } from '@identity/domain/avatar-url.js';
import type { CoverUrl } from '@identity/domain/cover-url.js';
import type { DisplayName } from '@identity/domain/display-name.js';
import type { Profile } from '@identity/domain/profile.js';
import type { ProfileRepository } from '@identity/application/ports.js';
import { profiles } from './schema.js';
import { toProfile } from './rows.js';

/**
 * A factory, not a class: there is no name left to prefix with a vendor, and it
 * matches the rest of the codebase, where a use case is a function too.
 *
 * Every query filters `deleted_at` (NFR-10). A soft-deleted profile is not found.
 */
export const createProfileRepository = (db: Database): ProfileRepository => ({
  async findById(id: string): Promise<Result<Profile, AppError>> {
    try {
      const [row] = await db
        .select()
        .from(profiles)
        .where(and(eq(profiles.id, id), isNull(profiles.deletedAt)))
        .limit(1);
      return row === undefined ? err(notFound('profile')) : ok(toProfile(row));
    } catch (error) {
      return err(toAppError('findById', error));
    }
  },

  async findByEmailOrName(query: string, limit: number): Promise<Result<Profile[], AppError>> {
    try {
      const prefix = `${query.toLowerCase()}%`;
      const rows = await db
        .select()
        .from(profiles)
        .where(
          and(
            isNull(profiles.deletedAt),
            or(
              sql`lower(${profiles.email}) like ${prefix}`,
              sql`lower(${profiles.displayName}) like ${prefix}`,
            ),
          ),
        )
        .limit(limit);
      return ok(rows.map(toProfile));
    } catch (error) {
      return err(toAppError('findByEmailOrName', error));
    }
  },

  async findByIds(ids: readonly string[]): Promise<Result<Profile[], AppError>> {
    if (ids.length === 0) return ok([]);
    try {
      const rows = await db
        .select()
        .from(profiles)
        .where(and(inArray(profiles.id, [...ids]), isNull(profiles.deletedAt)));
      return ok(rows.map(toProfile));
    } catch (error) {
      return err(toAppError('findByIds', error));
    }
  },

  async updateDisplayName(id: string, name: DisplayName): Promise<Result<void, AppError>> {
    try {
      const updated = await db
        .update(profiles)
        .set({ displayName: name.value })
        .where(and(eq(profiles.id, id), isNull(profiles.deletedAt)))
        .returning({ id: profiles.id });
      return updated.length === 0 ? err(notFound('profile')) : ok(undefined);
    } catch (error) {
      return err(toAppError('updateDisplayName', error));
    }
  },

  async updateAvatar(id: string, avatar: AvatarUrl): Promise<Result<void, AppError>> {
    try {
      const updated = await db
        .update(profiles)
        .set({ avatarUrl: avatar.url })
        .where(and(eq(profiles.id, id), isNull(profiles.deletedAt)))
        .returning({ id: profiles.id });
      return updated.length === 0 ? err(notFound('profile')) : ok(undefined);
    } catch (error) {
      return err(toAppError('updateAvatar', error));
    }
  },

  async updateCover(id: string, cover: CoverUrl): Promise<Result<void, AppError>> {
    try {
      const updated = await db
        .update(profiles)
        .set({ coverUrl: cover.url })
        .where(and(eq(profiles.id, id), isNull(profiles.deletedAt)))
        .returning({ id: profiles.id });
      return updated.length === 0 ? err(notFound('profile')) : ok(undefined);
    } catch (error) {
      return err(toAppError('updateCover', error));
    }
  },

  async updatePrivacy(
    id: string,
    privacy: { readonly showReadReceipts?: boolean; readonly showLastSeen?: boolean },
  ): Promise<Result<void, AppError>> {
    try {
      const updated = await db
        .update(profiles)
        .set({
          ...(privacy.showReadReceipts !== undefined && { showReadReceipts: privacy.showReadReceipts }),
          ...(privacy.showLastSeen !== undefined && { showLastSeen: privacy.showLastSeen }),
        })
        .where(and(eq(profiles.id, id), isNull(profiles.deletedAt)))
        .returning({ id: profiles.id });
      return updated.length === 0 ? err(notFound('profile')) : ok(undefined);
    } catch (error) {
      return err(toAppError('updatePrivacy', error));
    }
  },
});
