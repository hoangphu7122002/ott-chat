import type { Contact } from '@identity/domain/contact.js';
import type { Profile } from '@identity/domain/profile.js';

/** What crosses the wire — never the domain shape itself (rule: hand-written client types). */
export interface ProfileDto {
  readonly id: string;
  readonly email: string;
  readonly displayName: string;
  readonly avatarUrl: string | null;
}

export const toProfileDto = (profile: Profile): ProfileDto => ({
  id: profile.id,
  email: profile.email.value,
  displayName: profile.displayName.value,
  avatarUrl: profile.avatarUrl,
});

export interface ContactDto {
  readonly contactId: string;
  readonly createdAt: string;
}

export const toContactDto = (contact: Contact): ContactDto => ({
  contactId: contact.contactId,
  createdAt: contact.createdAt.toISOString(),
});
