import { ok, type AppError, type Result } from '@ott/kernel';
import type { FriendRequest } from '@identity/domain/friend-request.js';
import type { Profile } from '@identity/domain/profile.js';
import type { FriendRequestRepository, ProfileRepository } from './ports.js';

export interface ListFriendRequestsInput {
  readonly userId: string;
  readonly direction: 'incoming' | 'outgoing';
}

/** A request with the other person resolved: the sender for incoming, the recipient for outgoing. */
export interface ListedFriendRequest {
  readonly request: FriendRequest;
  readonly otherId: string;
  /** `null` when their profile is gone (NFR-10). */
  readonly other: Profile | null;
}

/** D-120: the caller's pending requests, one direction, newest first. Profiles in one query. */
export const listFriendRequests = async (
  ports: { requests: FriendRequestRepository; profiles: ProfileRepository },
  input: ListFriendRequestsInput,
): Promise<Result<ListedFriendRequest[], AppError>> => {
  const pending = await ports.requests.listPending(input.userId, input.direction);
  if (!pending.ok) return pending;
  if (pending.value.length === 0) return ok([]);

  const otherOf = (request: FriendRequest): string =>
    input.direction === 'incoming' ? request.fromUserId : request.toUserId;

  const found = await ports.profiles.findByIds([...new Set(pending.value.map(otherOf))]);
  if (!found.ok) return found;
  const byId = new Map(found.value.map((profile) => [profile.id, profile]));

  return ok(
    pending.value.map((request) => ({
      request,
      otherId: otherOf(request),
      other: byId.get(otherOf(request)) ?? null,
    })),
  );
};
