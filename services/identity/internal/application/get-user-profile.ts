import { err, notFound, ok, type AppError, type Result } from '@ott/kernel';
import { friendshipFor, type Friendship } from '@identity/domain/friend-request.js';
import { isDeleted, type Profile } from '@identity/domain/profile.js';
import type { BlockRepository, FriendRequestRepository, ProfileRepository } from './ports.js';

export interface GetUserProfileInput {
  readonly callerId: string;
  readonly userId: string;
}

export interface UserProfileView {
  readonly profile: Profile;
  readonly friendship: Friendship;
}

/**
 * FR-1.3, D-120: another person's profile, and how the caller stands with
 * them. The caller being blocked *by* them is never shown (D-120): a block
 * is not announced. A soft-deleted profile reads as not-found. The email is
 * the translator's to leave out (FR-1.5), not this use case's.
 */
export const getUserProfile = async (
  ports: { profiles: ProfileRepository; requests: FriendRequestRepository; blocks: BlockRepository },
  input: GetUserProfileInput,
): Promise<Result<UserProfileView, AppError>> => {
  const found = await ports.profiles.findById(input.userId);
  if (!found.ok) return found;
  if (isDeleted(found.value)) return err(notFound('profile'));

  if (input.callerId === input.userId) return ok({ profile: found.value, friendship: 'none' });

  const [live, blockedByMe] = await Promise.all([
    ports.requests.findLiveBetween(input.callerId, input.userId),
    ports.blocks.has(input.callerId, input.userId),
  ]);
  if (!live.ok) return live;
  if (!blockedByMe.ok) return blockedByMe;

  return ok({
    profile: found.value,
    friendship: friendshipFor(input.callerId, live.value, blockedByMe.value),
  });
};
