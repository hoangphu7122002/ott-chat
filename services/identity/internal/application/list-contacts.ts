import { ok, type AppError, type Result } from '@ott/kernel';
import { otherParty } from '@identity/domain/friend-request.js';
import type { Profile } from '@identity/domain/profile.js';
import type { FriendRequestRepository, ProfileRepository } from './ports.js';

export interface ListContactsInput {
  readonly ownerId: string;
}

/**
 * One friend, with the person it names. `profile` is `null` when that
 * person's profile is gone (soft-deleted, NFR-10): the friendship is still
 * the owner's to see and end, it just has no name to show.
 */
export interface ListedContact {
  readonly contactId: string;
  /** When the friendship began: the acceptance, else the request. */
  readonly since: Date;
  readonly profile: Profile | null;
}

/**
 * FR-1.6 under D-120: the contact list is the friend list — people whose
 * request was accepted, either way round. Profiles are read in one query
 * rather than one per friend.
 */
export const listContacts = async (
  ports: { requests: FriendRequestRepository; profiles: ProfileRepository },
  input: ListContactsInput,
): Promise<Result<ListedContact[], AppError>> => {
  const friends = await ports.requests.listFriends(input.ownerId);
  if (!friends.ok) return friends;

  const rows = friends.value.flatMap((request) => {
    const contactId = otherParty(request, input.ownerId);
    return contactId === null ? [] : [{ contactId, since: request.respondedAt ?? request.createdAt }];
  });
  if (rows.length === 0) return ok([]);

  const found = await ports.profiles.findByIds(rows.map((row) => row.contactId));
  if (!found.ok) return found;
  const byId = new Map(found.value.map((profile) => [profile.id, profile]));

  return ok(rows.map((row) => ({ ...row, profile: byId.get(row.contactId) ?? null })));
};
