import type { Contact } from '@identity/domain/contact.js';
import type { Profile } from '@identity/domain/profile.js';
import type { contactsInIdentity, profilesInIdentity } from './schema.js';

/**
 * Row shapes are inferred from the schema, never declared by hand. A hand-written
 * interface drifts from the database the moment a migration renames a column, and
 * nothing notices until a query returns undefined at runtime.
 */
type ProfileRow = typeof profilesInIdentity.$inferSelect;
type ContactRow = typeof contactsInIdentity.$inferSelect;

/** Timestamps arrive as ISO strings; the domain speaks `Date`. */
const toDate = (value: string | null): Date | null => (value === null ? null : new Date(value));

export const toProfile = (row: ProfileRow): Profile => ({
  id: row.id,
  email: { value: row.email },
  displayName: { value: row.displayName },
  avatarUrl: row.avatarUrl,
  deletedAt: toDate(row.deletedAt),
});

export const toContact = (row: ContactRow): Contact => ({
  ownerId: row.ownerId,
  contactId: row.contactId,
  createdAt: new Date(row.createdAt),
  deletedAt: toDate(row.deletedAt),
});
