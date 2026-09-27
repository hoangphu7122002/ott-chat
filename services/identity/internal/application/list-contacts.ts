import { ok, type AppError, type Result } from '@ott/kernel';
import { isDeleted, type Contact } from '@identity/domain/contact.js';
import type { Profile } from '@identity/domain/profile.js';
import type { ContactRepository, ProfileRepository } from './ports.js';

export interface ListContactsInput {
  readonly ownerId: string;
}

/**
 * A contact edge together with the person it points at. `profile` is `null`
 * when that person's profile is gone (soft-deleted, NFR-10): the edge is still
 * the owner's to see and remove, it just has no name to show.
 */
export interface ListedContact {
  readonly contact: Contact;
  readonly profile: Profile | null;
}

/**
 * FR-1.6: "after adding, the person appears in the contact list" — a person,
 * so each edge carries the profile it names, read in one query rather than one
 * per contact. Soft-deleted edges (NFR-10) are filtered out here.
 */
export const listContacts = async (
  ports: { contacts: ContactRepository; profiles: ProfileRepository },
  input: ListContactsInput,
): Promise<Result<ListedContact[], AppError>> => {
  const listed = await ports.contacts.list(input.ownerId);
  if (!listed.ok) return listed;
  const active = listed.value.filter((contact: Contact) => !isDeleted(contact));
  if (active.length === 0) return ok([]);

  const found = await ports.profiles.findByIds(active.map((contact) => contact.contactId));
  if (!found.ok) return found;
  const byId = new Map(found.value.map((profile) => [profile.id, profile]));

  return ok(active.map((contact) => ({ contact, profile: byId.get(contact.contactId) ?? null })));
};
