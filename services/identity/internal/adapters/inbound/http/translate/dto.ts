import type { ListedContact } from '@identity/application/list-contacts.js';
import type { Profile } from '@identity/domain/profile.js';
import type { ContactDto } from '@identity/contract/api/contact.js';
import type { ProfileDto } from '@identity/contract/api/profile.js';

export type { ContactDto, ProfileDto };

export const toProfileDto = (profile: Profile): ProfileDto => ({
  id: profile.id,
  email: profile.email.value,
  displayName: profile.displayName.value,
  avatarUrl: profile.avatarUrl,
});

export const toContactDto = ({ contact, profile }: ListedContact): ContactDto => ({
  contactId: contact.contactId,
  displayName: profile?.displayName.value ?? null,
  avatarUrl: profile?.avatarUrl ?? null,
  createdAt: contact.createdAt.toISOString(),
});
