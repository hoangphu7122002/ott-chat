import { and, eq, isNull } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { Contact } from '@identity/domain/contact.js';
import type { ContactRepository } from '@identity/application/ports.js';
import { contacts, profiles } from './schema.js';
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

  /**
   * FR-1.6, T10. One statement, not one per contact: the name each row needs is
   * `identity.profiles.display_name`, and identity owns that table, so this is
   * an ordinary join rather than a second read.
   *
   * `leftJoin`, and **no `deleted_at` filter on `profiles`**. The edge's own
   * `deleted_at` is filtered — a removed contact is not in the list (NFR-10) —
   * but the profile's is not: nothing here is ever hard-deleted precisely so a
   * reference still resolves afterwards (AGENTS rule 6). A deleted account a
   * user still has saved keeps its name; only an id identity never knew reads
   * back as `null`, and that is a different thing a client should be able to
   * tell apart.
   */
  async list(ownerId: string): Promise<Result<Contact[], AppError>> {
    try {
      const rows = await db
        .select({ contact: contacts, displayName: profiles.displayName })
        .from(contacts)
        .leftJoin(profiles, eq(profiles.id, contacts.contactId))
        .where(and(eq(contacts.ownerId, ownerId), isNull(contacts.deletedAt)));
      return ok(rows.map((row) => toContact(row.contact, row.displayName)));
    } catch (error) {
      return err(toAppError('list', error));
    }
  },
});
