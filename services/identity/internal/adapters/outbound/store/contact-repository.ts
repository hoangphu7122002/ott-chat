import { and, eq, isNull } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { Contact } from '@identity/domain/contact.js';
import type { ContactRepository } from '@identity/application/ports.js';
import { contactsInIdentity as contacts } from './schema.js';
import { toContact } from './rows.js';

export const createContactRepository = (db: Database): ContactRepository => ({
  /**
   * Idempotent, as the port's contract says: adding the same pair twice succeeds
   * without a duplicate, and re-adding a removed contact revives it rather than
   * failing. That is what the ON CONFLICT clause is for.
   */
  async add(ownerId: string, contactId: string, now: Date): Promise<Result<void, AppError>> {
    try {
      await db
        .insert(contacts)
        .values({ ownerId, contactId, createdAt: now.toISOString() })
        .onConflictDoUpdate({
          target: [contacts.ownerId, contacts.contactId],
          set: { deletedAt: null },
        });
      return ok(undefined);
    } catch (error) {
      return err(toAppError('add', error));
    }
  },

  /** A soft delete (NFR-10) — the row stays. */
  async remove(ownerId: string, contactId: string): Promise<Result<void, AppError>> {
    try {
      await db
        .update(contacts)
        .set({ deletedAt: new Date().toISOString() })
        .where(
          and(eq(contacts.ownerId, ownerId), eq(contacts.contactId, contactId), isNull(contacts.deletedAt)),
        );
      return ok(undefined);
    } catch (error) {
      return err(toAppError('remove', error));
    }
  },

  async list(ownerId: string): Promise<Result<Contact[], AppError>> {
    try {
      const rows = await db
        .select()
        .from(contacts)
        .where(and(eq(contacts.ownerId, ownerId), isNull(contacts.deletedAt)));
      return ok(rows.map(toContact));
    } catch (error) {
      return err(toAppError('list', error));
    }
  },
});
