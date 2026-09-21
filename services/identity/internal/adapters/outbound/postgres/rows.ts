import type { Contact } from '../../../domain/contact.js';
import type { Profile } from '../../../domain/profile.js';

/** The columns every `identity.profiles` select in this adapter reads. */
export interface ProfileRow {
  readonly id: string;
  readonly email: string;
  readonly display_name: string;
  readonly avatar_url: string | null;
  readonly deleted_at: Date | null;
}

export const toProfile = (row: ProfileRow): Profile => ({
  id: row.id,
  email: { value: row.email },
  displayName: { value: row.display_name },
  avatarUrl: row.avatar_url,
  deletedAt: row.deleted_at,
});

/** The columns every `identity.contacts` select in this adapter reads. */
export interface ContactRow {
  readonly owner_id: string;
  readonly contact_id: string;
  readonly created_at: Date;
  readonly deleted_at: Date | null;
}

export const toContact = (row: ContactRow): Contact => ({
  ownerId: row.owner_id,
  contactId: row.contact_id,
  createdAt: row.created_at,
  deletedAt: row.deleted_at,
});
