import type { Contact } from '@identity/domain/contact.js';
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

export const toContactDto = (contact: Contact): ContactDto => ({
  contactId: contact.contactId,
  createdAt: contact.createdAt.toISOString(),
});
