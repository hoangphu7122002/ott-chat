import { ok, type AppError, type Result } from '@ott/kernel';
import { otherParty, type FriendRequest } from '@identity/domain/friend-request.js';
import type { ListedFriendRequest } from './list-friend-requests.js';
import type { ProfileRepository } from './ports.js';

/**
 * A request as `viewerId` sees it: with the *other* person resolved for
 * display. A missing profile (NFR-10) leaves `other` null rather than failing.
 */
export const viewFriendRequest = async (
  profiles: ProfileRepository,
  request: FriendRequest,
  viewerId: string,
): Promise<Result<ListedFriendRequest, AppError>> => {
  const otherId = otherParty(request, viewerId) ?? request.toUserId;
  const found = await profiles.findByIds([otherId]);
  if (!found.ok) return found;
  return ok({ request, otherId, other: found.value[0] ?? null });
};
