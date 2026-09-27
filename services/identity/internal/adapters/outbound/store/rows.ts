import type { Contact } from '@identity/domain/contact.js';
import type { Profile } from '@identity/domain/profile.js';
import type { contacts, profiles } from './schema.js';

/**
 * Row shapes are inferred from the schema, never declared by hand. A hand-written
 * interface drifts from the database the moment a migration renames a column, and
 * nothing notices until a query returns undefined at runtime.
 */
type ProfileRow = typeof profiles.$inferSelect;
type ContactRow = typeof contacts.$inferSelect;

/** Timestamps arrive as ISO strings; the domain speaks `Date`. */
const toDate = (value: string | null): Date | null => (value === null ? null : new Date(value));

export const toProfile = (row: ProfileRow): Profile => ({
  id: row.id,
  email: { value: row.email },
  displayName: { value: row.displayName },
  avatarUrl: row.avatarUrl,
  deletedAt: toDate(row.deletedAt),
});

/**
 * `displayName` is not a column on `identity.contacts` — it is `profiles.display_name`
 * for `contactId`, joined in the same statement (T10). It is passed in rather
 * than read off the row so that this function still describes exactly the
 * columns `schema.ts` declares, and so a caller that has no join to offer has
 * to say `null` out loud instead of silently producing a nameless contact.
 */
export const toContact = (row: ContactRow, displayName: string | null): Contact => ({
  ownerId: row.ownerId,
  contactId: row.contactId,
  createdAt: new Date(row.createdAt),
  deletedAt: toDate(row.deletedAt),
  displayName,
});
