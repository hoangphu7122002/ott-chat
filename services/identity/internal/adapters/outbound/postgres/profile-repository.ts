import type { Pool } from 'pg';
import { err, notFound, ok, type AppError, type Result } from '@ott/kernel';
import type { DisplayName } from '../../../domain/display-name.js';
import type { Profile } from '../../../domain/profile.js';
import type { ProfileRepository } from '../../../application/ports.js';
import { toAppError } from './errors.js';
import { toProfile, type ProfileRow } from './rows.js';

/**
 * `pg` implementation of `ProfileRepository`. Every query filters `deleted_at`
 * (NFR-10) — a soft-deleted profile reads back as not found.
 */
export class PostgresProfileRepository implements ProfileRepository {
  constructor(private readonly db: Pick<Pool, 'query'>) {}

  async findById(id: string): Promise<Result<Profile, AppError>> {
    try {
      const result = await this.db.query<ProfileRow>(
        `select id, email, display_name, avatar_url, deleted_at
         from identity.profiles
         where id = $1 and deleted_at is null`,
        [id],
      );
      const row = result.rows[0];
      return row === undefined ? err(notFound('profile')) : ok(toProfile(row));
    } catch (error) {
      return err(toAppError('findById', error));
    }
  }

  async findByEmailOrName(query: string, limit: number): Promise<Result<Profile[], AppError>> {
    try {
      const result = await this.db.query<ProfileRow>(
        `select id, email, display_name, avatar_url, deleted_at
         from identity.profiles
         where deleted_at is null
           and (lower(email) = lower($1) or lower(display_name) like lower($1) || '%')
         order by display_name
         limit $2`,
        [query, limit],
      );
      return ok(result.rows.map(toProfile));
    } catch (error) {
      return err(toAppError('findByEmailOrName', error));
    }
  }

  async updateDisplayName(id: string, name: DisplayName): Promise<Result<void, AppError>> {
    try {
      const result = await this.db.query(
        `update identity.profiles
         set display_name = $2
         where id = $1 and deleted_at is null`,
        [id, name.value],
      );
      return result.rowCount === 0 ? err(notFound('profile')) : ok(undefined);
    } catch (error) {
      return err(toAppError('updateDisplayName', error));
    }
  }
}
