import type { ListedBlock } from '@identity/application/list-blocks.js';
import type { ListedContact } from '@identity/application/list-contacts.js';
import type { ListedFriendRequest } from '@identity/application/list-friend-requests.js';
import type { SuggestedPerson } from '@identity/application/suggest-people.js';
import type { UserProfileView } from '@identity/application/get-user-profile.js';
import type { FriendRequest } from '@identity/domain/friend-request.js';
import type { Profile } from '@identity/domain/profile.js';
import type { ContactDto } from '@identity/contract/api/contact.js';
import type {
  BlockedUserDto,
  FriendRequestDto,
  PersonSuggestionDto,
  UserProfileDto,
} from '@identity/contract/api/people.js';
import type { ProfileDto } from '@identity/contract/api/profile.js';

import { blockedReason, stepStates, type AccountDeletion } from '@identity/domain/account-deletion.js';
import type { AccountDeletionDto } from '@identity/contract/api/account-deletion.js';

import type { AdminEntry } from '@identity/domain/admin-roster.js';
import type { AdminEntryDto } from '@identity/contract/api/admin.js';

export type { ContactDto, ProfileDto };

export const toAdminEntryDto = (entry: AdminEntry): AdminEntryDto => ({
  userId: entry.userId,
  email: entry.email,
  displayName: entry.displayName,
  roles: entry.roles.map((grant) => ({
    role: grant.role,
    since: grant.since.toISOString(),
    grantedByEmail: grant.grantedByEmail,
  })),
  since: entry.since.toISOString(),
  grantedByEmail: entry.grantedByEmail,
});

export const toAccountDeletionDto = (deletion: AccountDeletion): AccountDeletionDto => ({
  status: deletion.status,
  steps: stepStates(deletion),
  blockedReason: blockedReason(deletion),
  requestedAt: deletion.requestedAt.toISOString(),
  completedAt: deletion.completedAt === null ? null : deletion.completedAt.toISOString(),
  requestedBy: deletion.requestedBy === deletion.userId ? 'self' : 'admin',
});

export const toProfileDto = (profile: Profile): ProfileDto => ({
  id: profile.id,
  email: profile.email.value,
  displayName: profile.displayName.value,
  avatarUrl: profile.avatarUrl,
  coverUrl: profile.coverUrl,
  showReadReceipts: profile.showReadReceipts,
  showLastSeen: profile.showLastSeen,
});

export const toContactDto = ({ contactId, since, profile }: ListedContact): ContactDto => ({
  contactId,
  // Passed straight through, `null` and all. The decision about what to draw
  // for a contact identity has no name for belongs to the client, which knows
  // how much room it has; inventing a placeholder here would take that choice
  // away and make "unknown" indistinguishable from a real name.
  displayName: profile?.displayName.value ?? null,
  avatarUrl: profile?.avatarUrl ?? null,
  createdAt: since.toISOString(),
});

/** Built field by field, never spread from `Profile`: the email must not reach anyone else (FR-1.5). */
export const toUserProfileDto = ({ profile, friendship }: UserProfileView): UserProfileDto => ({
  id: profile.id,
  displayName: profile.displayName.value,
  avatarUrl: profile.avatarUrl,
  coverUrl: profile.coverUrl,
  friendship,
});

const toPerson = (id: string, profile: Profile | null): FriendRequestDto['other'] => ({
  id,
  displayName: profile?.displayName.value ?? '',
  avatarUrl: profile?.avatarUrl ?? null,
});

export const toFriendRequestDto = (
  request: FriendRequest,
  otherId: string,
  other: Profile | null,
): FriendRequestDto => ({
  id: request.id,
  fromUserId: request.fromUserId,
  toUserId: request.toUserId,
  status: request.status,
  createdAt: request.createdAt.toISOString(),
  other: toPerson(otherId, other),
});

export const toListedFriendRequestDto = ({
  request,
  otherId,
  other,
}: ListedFriendRequest): FriendRequestDto => toFriendRequestDto(request, otherId, other);

export const toBlockedUserDto = ({ block, profile }: ListedBlock): BlockedUserDto => ({
  userId: block.blockedId,
  displayName: profile?.displayName.value ?? '',
  blockedAt: block.createdAt.toISOString(),
});

/** Field by field, like `toUserProfileDto`: the email must not reach anyone else (FR-1.5). */
export const toPersonSuggestionDto = ({ profile, mutualCount }: SuggestedPerson): PersonSuggestionDto => ({
  id: profile.id,
  displayName: profile.displayName.value,
  avatarUrl: profile.avatarUrl,
  mutualCount,
});
