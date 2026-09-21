import type { Pool } from 'pg';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import type { Contact } from '../../../domain/contact.js';
import type { ContactRepository } from '../../../application/ports.js';
import { toAppError } from './errors.js';
import { toContact, type ContactRow } from './rows.js';

/**
 * `pg` implementation of `ContactRepository`. `add` is idempotent (see the
 * port's comment): re-adding an existing pair — soft-deleted or not — is a
 * conflict on the `(owner_id, contact_id)` primary key, never an error.
 */
export class PostgresContactRepository implements ContactRepository {
  constructor(private readonly db: Pick<Pool, 'query'>) {}

  async add(ownerId: string, contactId: string, now: Date): Promise<Result<void, AppError>> {
    try {
      await this.db.query(
        `insert into identity.contacts (owner_id, contact_id, created_at)
         values ($1, $2, $3)
         on conflict (owner_id, contact_id) do update set deleted_at = null`,
        [ownerId, contactId, now],
      );
      return ok(undefined);
    } catch (error) {
      return err(toAppError('add', error));
    }
  }

  async remove(ownerId: string, contactId: string): Promise<Result<void, AppError>> {
    try {
      await this.db.query(
        `update identity.contacts
         set deleted_at = now()
         where owner_id = $1 and contact_id = $2 and deleted_at is null`,
        [ownerId, contactId],
      );
      return ok(undefined);
    } catch (error) {
      return err(toAppError('remove', error));
    }
  }

  async list(ownerId: string): Promise<Result<Contact[], AppError>> {
    try {
      const result = await this.db.query<ContactRow>(
        `select owner_id, contact_id, created_at, deleted_at
         from identity.contacts
         where owner_id = $1 and deleted_at is null
         order by created_at`,
        [ownerId],
      );
      return ok(result.rows.map(toContact));
    } catch (error) {
      return err(toAppError('list', error));
    }
  }
}
